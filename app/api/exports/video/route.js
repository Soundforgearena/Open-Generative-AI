import { createHash } from 'node:crypto';
import { canWrite } from '../../../../lib/studio/access';
import { resolveMedia, storageOn, PROVIDER_TTL_SECONDS } from '../../../../lib/storage/media.js';
import { cutFingerprint, saveFinalCut, shouldReplaceFinal } from '../../../../lib/storage/final-cut.js';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { isAtCostUser } from '../../../../lib/billing/at-cost.js';
import {
  guard,
  callRpc,
  selectOne,
  selectRows,
  createSignedDownloadUrl,
  insertRows,
  updateRows,
  safeError,
} from '../../../../lib/cinexvideo-server';
import { RenderBusyError, RenderDiskError, renderFinishedVideo, renderQueueState, safeFileName } from '../../../../lib/exports/render-video.js';
import { lyricSignature, lyricVideoReady } from '../../../../lib/exports/lyric-overlay.js';
import { projectLyrics } from '../../../../lib/music/lyric-video.js';
import { rateLimit } from '../../../../lib/rate-limit';
import { chooseTakes } from '../../../../lib/exports/choose-takes.js';
import { parseShotDirection } from '../../../../lib/studio/studio-model.js';
import { episodeKeyPrefix, episodePaid, sceneCleanCredits, sceneKeyPrefix, spentOnScenes } from '../../../../lib/exports/scene-pricing.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 900;

const BUCKET = 'cinexvideo-references';
const CLEAN_POLICY = 'clean_export_v1';
const REDOWNLOAD_DAYS = 7;

async function cleanPrice(lane, atCost) {
  if (atCost) return 0;
  const quote = await callRpc('customer_export_quote', {
    p_export_type: `${lane === 'episode' ? 'episode' : 'music_video'}_clean_export`,
    p_resolution: '1080p',
    p_format: 'mp4',
  });
  const row = Array.isArray(quote.data) ? quote.data[0] : quote.data;
  if (!quote.ok || !row?.approved) return null;
  return Number(row.credits) || 0;
}

/**
 * The finished video, downloaded straight to the user's device.
 *
 * Body: { project_id, scene_id?, clean?: boolean, quote_only?: boolean }
 * - scene_id (episodes only): just that scene, exactly as made (its own
 *   sound, no soundtrack, no colour pass), so scenes posted one by one join
 *   seamlessly (each starts on the last frame of the one before).
 * - Watermarked (default) is free: logo top-right, CINEXVIDEO bottom-right.
 * - Clean (no watermark) costs purchased credits, charged only after the
 *   render succeeds. Downloading the same cut again within 7 days is free.
 */
export async function POST(request) {
  const { user, admin, superAdmin, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  const body = await request.json().catch(() => ({}));
  const quoteOnly = Boolean(body.quote_only);
  const limited = rateLimit(`${quoteOnly ? 'export-quote' : 'export-render'}:${user.id}`, quoteOnly ? { limit: 60, windowMs: 60_000 } : { limit: 4, windowMs: 60_000 });
  if (limited) return limited;

  const project = body.project_id ? await selectOne('projects', { id: `eq.${body.project_id}` }, 'id,owner_id,title,lane,final_cut,visual_identity,director_plan') : null;
  if (!canWrite(project, { user })) return safeError('Project not found.', 404);

  const scenes = await selectRows('scenes', { project_id: `eq.${project.id}`, order: 'position.asc' }, 'id,position,title,status,duration_seconds,start_ms,end_ms,lip_sync,shot_direction');
  if (!scenes.length) return safeError('Add and generate scenes before downloading your video.', 409);
  const versions = await selectRows(
    'scene_versions',
    { scene_id: `in.(${scenes.map((s) => s.id).join(',')})`, status: 'eq.completed' },
    'id,scene_id,version,output_url,approved,kind'
  );
  const chosen = chooseTakes(scenes, versions);
  // One scene of an episode, to post on its own.
  const sceneId = typeof body.scene_id === 'string' && body.scene_id ? body.scene_id : null;
  const single = sceneId ? scenes.find((s) => s.id === sceneId) : null;
  if (sceneId && !single) return safeError('Scene not found.', 404);
  if (single && project.lane === 'music_video') return safeError('Single-scene downloads are for episodes. Download the whole music video instead.', 409);
  const sceneLabel = single ? `Scene ${single.position}${single.title ? ` (${single.title})` : ''}` : '';
  const takes = single ? chosen.takes.filter((t) => t.scene_id === single.id) : chosen.takes;
  const missing = single ? (takes.length ? [] : [sceneLabel]) : chosen.missing;
  const unsynced = single ? [] : chosen.unsynced;

  const clean = Boolean(body.clean);
  const atCost = isAtCostUser({ superAdmin });
  const episodePrice = clean ? await cleanPrice(project.lane, atCost) : 0;
  if (episodePrice === null) return safeError('Watermark removal is temporarily unavailable.', 409);
  let price = episodePrice;
  if (clean && single && episodePrice > 0) {
    // One scene: 20 credits, never more than the whole episode in total, and
    // free once the episode itself was bought without the watermark.
    const purchases = (prefix) => selectRows('credit_reservations', { user_id: `eq.${user.id}`, idempotency_key: `like.${prefix}*` }, 'status,credits,settled_credits');
    const [sceneRows, episodeRows] = await Promise.all([purchases(sceneKeyPrefix(project.id)), purchases(episodeKeyPrefix(project.id))]);
    price = sceneCleanCredits({ episodePrice, spent: spentOnScenes(sceneRows), paidEpisode: episodePaid(episodeRows, project.final_cut) });
  }

  const cutKey = createHash('sha256')
    .update([user.id, project.id, 'clean', ...(single ? ['scene', single.id] : []), ...takes.map((t) => t.version_id)].join('|'))
    .digest('hex')
    .slice(0, 40);
  // A failed render releases its hold; the retry then needs a fresh key, or
  // the ledger would refuse it as a duplicate forever. A hold still in
  // progress keeps its key so the same cut can't be rendered twice at once.
  // Keys carry the project id so scene pricing can find the episode's purchases.
  const baseKey = single ? `${sceneKeyPrefix(project.id)}${cutKey}` : `${episodeKeyPrefix(project.id)}${cutKey}`;
  const legacyKey = single ? null : `clean-export:${cutKey}`;
  let idempotencyKey = baseKey;
  let alreadyPaid = false;
  if (clean && price > 0) {
    const since = new Date(Date.now() - REDOWNLOAD_DAYS * 86400_000).toISOString();
    const prior = await selectRows(
      'credit_reservations',
      { user_id: `eq.${user.id}`, idempotency_key: `like.${baseKey}*`, order: 'created_at.desc' },
      'idempotency_key,status,created_at'
    );
    const rows = Array.isArray(prior) ? prior : [];
    // Cuts paid before keys carried the project id still re-download free.
    const legacy = legacyKey ? await selectRows('credit_reservations', { user_id: `eq.${user.id}`, idempotency_key: `like.${legacyKey}*` }, 'status,created_at').catch(() => []) : [];
    alreadyPaid = [...rows, ...(Array.isArray(legacy) ? legacy : [])].some((r) => ['settled', 'consumed'].includes(r.status) && r.created_at >= since);
    const open = rows.find((r) => r.status === 'reserved');
    if (open) idempotencyKey = open.idempotency_key;
    else if (rows.length) idempotencyKey = `${baseKey}:retry-${rows.length}`;
  }
  const credits = alreadyPaid ? 0 : price;

  if (quoteOnly) {
    let paidAvailable = null;
    if (clean && credits > 0) {
      const paid = await callRpc('paid_credits_available', { p_user_id: user.id });
      paidAvailable = paid.ok ? Number(paid.data) || 0 : null;
    }
    return Response.json({
      ready: missing.length === 0,
      missing,
      unsynced,
      scenes: scenes.length,
      seconds: takes.reduce((sum, t) => sum + t.duration, 0),
      clean,
      credits_required: credits,
      clean_price: price,
      already_paid: alreadyPaid,
      paid_credits_available: paidAvailable,
      at_cost: atCost,
      queue: renderQueueState(),
    });
  }

  if (missing.length) {
    if (single) return Response.json({ error: `Make ${sceneLabel} move first, then download it.`, missing }, { status: 409 });
    return Response.json({ error: `Finish every scene first. Still needs a take: ${missing.join(', ')}.`, missing }, { status: 409 });
  }
  const queue = renderQueueState();
  if (queue.queued >= queue.queueLimit) {
    return Response.json({ error: 'Lots of people are rendering right now. Please try again in a minute.' }, { status: 503, headers: { 'Retry-After': '60' } });
  }

  // Reserve purchased credits up front so nobody renders a clean cut they
  // can't pay for; nothing is charged unless the render succeeds.
  let reservation = null;
  if (clean && credits > 0) {
    const reserved = await callRpc('reserve_paid_credits_v1', {
      p_user_id: user.id,
      p_operation: 'export_clean',
      p_estimated_credits: credits,
      p_max_reservation_credits: credits,
      p_pricing_policy_version: CLEAN_POLICY,
      p_idempotency_key: idempotencyKey,
      p_ttl_seconds: 1800,
    });
    reservation = Array.isArray(reserved.data) ? reserved.data[0] : reserved.data;
    if (!reserved.ok || !reservation?.id) {
      const message = String(reserved?.data?.message || '');
      if (message.includes('INSUFFICIENT')) {
        return Response.json(
          { error: `Removing the watermark costs ${credits} purchased credits ($${(credits / 100).toFixed(2)}). Buy credits to continue, or download the free watermarked version.`, code: 'insufficient_paid_credits', credits_required: credits },
          { status: 402 }
        );
      }
      if (message.includes('IDEMPOTENCY_KEY_CONFLICT')) return safeError('This export is already being prepared. Please wait for it to finish.', 409);
      return safeError('Could not reserve credits for watermark removal. Please try again.', 409);
    }
  }

  const audio = await selectRows('project_assets', { project_id: `eq.${project.id}`, kind: 'eq.audio', order: 'created_at.desc', limit: '1' }, 'id,storage_path');
  const soundtrackUrl = !single && audio[0]?.storage_path ? await createSignedDownloadUrl(BUCKET, audio[0].storage_path, 3600) : null;

  // Lyrics on screen (music videos): free, drawn on this server.
  const lyrics = !single && lyricVideoReady() ? projectLyrics(project, audio[0]?.id) : null;

  let rendered;
  try {
    // Takes kept in our storage are read through short-lived signed links.
    const readable = takes.map((t) => ({ ...t, url: resolveMedia(t.url, { expiresIn: PROVIDER_TTL_SECONDS }) }));
    // Episodes keep each scene's own sound (dialogue) and duck the music under
    // it; music videos use the song as the whole soundtrack.
    rendered = await renderFinishedVideo({ takes: readable, soundtrackUrl, watermark: !clean, audioMix: project.lane === 'music_video' ? 'replace' : 'duck', intensities: takes.map((t) => parseShotDirection(scenes.find((sc) => sc.id === t.scene_id)?.shot_direction).intensity), editorPass: !single, dissolve: project.lane !== 'music_video', lyrics });
  } catch (err) {
    if (reservation) {
      const released = await callRpc('release_reservation_v2', { p_reservation_id: reservation.id, p_reason: 'export_failed' });
      if (!released.ok) console.error('export release failed', reservation.id);
    }
    if (err instanceof RenderBusyError || err instanceof RenderDiskError) {
      return Response.json({ error: 'Lots of people are rendering right now. Please try again in a minute.' }, { status: 503, headers: { 'Retry-After': '60' } });
    }
    console.error('export render failed', err.message);
    return safeError(
      /expired|fetch failed|no playable/.test(err.message)
        ? 'One of your takes could not be read. Regenerate that scene and try again. You were not charged.'
        : 'Your video could not be rendered. You were not charged. Please try again.',
      502
    );
  }

  if (reservation) {
    const settled = await callRpc('settle_reservation_v2', { p_reservation_id: reservation.id, p_settled_credits: credits, p_generation_job_id: null });
    if (!settled.ok) console.error('export settle failed', reservation.id);
  }
  if (!single) await updateRows('projects', { id: `eq.${project.id}` }, { status: 'delivered' });

  // Keep this video as the project's Final cut (one file per project, replaced
  // by the next download) while it streams to the user.
  const cut = cutFingerprint(takes, rendered.lyricsDrawn ? lyricSignature(project, audio[0]?.id) : null);
  const saving = !single && storageOn() && shouldReplaceFinal(project.final_cut, { clean, cut })
    ? saveFinalCut({ file: rendered.file, size: rendered.size, ownerId: project.owner_id, projectId: project.id, clean, cut, seconds: rendered.duration, width: rendered.width, height: rendered.height })
      .then(async (saved) => {
        if (!saved.ok) { console.warn('final cut not saved', project.id, saved.reason, saved.status || ''); return; }
        await updateRows('projects', { id: `eq.${project.id}` }, { final_cut: saved.record });
        await insertRows('media_objects', {
          object_key: saved.key, owner_id: project.owner_id, project_id: project.id, kind: 'final',
          size_bytes: saved.record.bytes, content_type: 'video/mp4', sha256: saved.sha256,
        }, { upsert: true });
      })
      .catch((err) => console.error('final cut save failed', project.id, err?.message))
    : Promise.resolve();

  // Delete the rendered file once the download has ended (finished, failed or
  // cancelled) and the Final cut copy is done.
  const stream = createReadStream(rendered.file);
  let streamDone = false;
  const streamEnded = new Promise((resolve) => {
    const end = () => { if (!streamDone) { streamDone = true; resolve(); } };
    stream.on('close', end);
    stream.on('error', end);
  });
  Promise.all([streamEnded, saving]).finally(() => rendered.cleanup());
  const name = safeFileName(`${project.title || 'CineXVideo'}${single ? ` - Scene ${single.position}` : ''}${clean ? '' : ' - CineXVideo'}`);
  return new Response(Readable.toWeb(stream), {
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(rendered.size),
      'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
      'X-Credits-Charged': String(credits),
      ...(lyrics ? { 'X-Lyrics': rendered.lyricsDrawn ? lyrics.style : 'failed' } : {}),
      'X-Watermarked': clean ? 'false' : 'true',
    },
  });
}
