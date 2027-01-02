import { callRpc, guard, insertRows, requireSecret, safeError, selectOne, selectRows, updateRows } from '../../../../lib/cinexvideo-server';
import { normalizeDirectorPlan } from '../../../../lib/director/plan-normalize.js';
import { estimateProduction, estimateVoicedProduction, liveQuote } from '../../../../lib/director/production-estimate.js';
import { cleanVideoTier } from '../../../../lib/generation/video-tiers.js';
import { createSeries, saveEpisodePlan } from '../../../../lib/series-store.js';
import { castSheetSvg } from '../../../../lib/maestro/character-package.js';
import { readReferences, referenceSheetPng } from '../../../../lib/maestro/reference-sheet.js';
import { partsPlan, STUDIO_STYLE, studioEpisodePlan, studioSeriesPlan, studioVoicedEpisodePlan } from '../../../../lib/maestro/studio-handoff.js';
import { episodeDialogue, voiceQuote } from '../../../../lib/maestro/cloud-voices.js';
import { recordScene, withVoiceReservation } from '../../../../lib/maestro/voice-service.js';
import { decodeAudio, dialogueTrackMp3, lineSecondsOf, linesFromScenes } from '../../../../lib/maestro/voice-track.js';
import { isAtCostUser } from '../../../../lib/billing/at-cost';
import { SONG_BUCKET } from '../../../../lib/music/audio.js';
import { uploadStorageObject } from '../../../../lib/cinexvideo-server';
import { MEDIA_REF, storageOn } from '../../../../lib/storage/media.js';
import { presignUrl } from '../../../../lib/storage/provider.js';

// Maestro -> Studio. Free bookkeeping: prices the episodes (estimate) and
// saves the show as a Studio series (create). Nothing is generated or
// charged here; every picture and take is made, priced and confirmed in the
// Studio exactly like any other episode. Off unless CINEX_MAESTRO_STUDIO=on.
const enabled = () => process.env.CINEX_MAESTRO_STUDIO === 'on';
// Voiced hand-off: acted voices recorded in the same step, every speaking
// scene lip-synced to them in the Studio. Needs CINEX_MAESTRO_VOICES=on.
const voiced = () => process.env.CINEX_MAESTRO_VOICES === 'on';
const RECORD_PARALLEL = 4;

/** Records every scene's voices for these episodes; null if any scene failed twice. */
async function recordEpisodes(plan, numbers) {
  const apiKey = requireSecret('MUAPI_API_KEY');
  const base = process.env.MUAPI_BASE_URL || 'https://api.muapi.ai';
  const jobs = numbers.flatMap((n) => episodeDialogue(plan, n).map((r) => ({ n, ...r })));
  const out = [];
  let cents = 0;
  let known = true;
  for (let i = 0; i < jobs.length; i += RECORD_PARALLEL) {
    const batch = await Promise.all(jobs.slice(i, i + RECORD_PARALLEL).map(async (job) => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const rec = await recordScene(base, apiKey, job.body);
          return { ...job, rec };
        } catch (err) {
          console.warn('maestro scene voice failed', job.sceneId, attempt, String(err?.message || err).slice(0, 200));
        }
      }
      return null;
    }));
    if (batch.some((b) => !b)) return null;
    for (const b of batch) {
      if (b.rec.cents == null) known = false; else cents += b.rec.cents;
      out.push({ n: b.n, lines: b.lines, pcm: await decodeAudio(Buffer.from(b.rec.audio, 'base64')) });
    }
  }
  return { scenes: out, cents: known ? cents : null };
}
const db = { selectRows, selectOne, insertRows, updateRows };
const MAX_EPISODES = 6;
// One make holds at most 12 Studio episodes (parts of about two minutes).
const MAX_PARTS = 12;
const ASPECTS = ['16:9', '9:16', '1:1', '4:3'];

function readPlan(body) {
  const plan = body?.plan;
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.episodes) || !Array.isArray(plan.cast) || !plan.cast.length) return null;
  if (JSON.stringify(plan).length > 900_000) return null;
  // Long episodes (a creator's own script) are made in parts of up to 12 scenes.
  return partsPlan({ ...plan, episodes: plan.episodes.slice(0, MAX_EPISODES), cast: plan.cast.slice(0, 10) });
}

/** Renders the cast sheet and stores it; returns its media reference or null. Unused while the look is anime. */
// eslint-disable-next-line no-unused-vars
async function storeCastSheet(plan, userId, seriesId) {
  if (!storageOn()) return null;
  try {
    const sharp = (await import('sharp')).default;
    const png = await sharp(Buffer.from(castSheetSvg(plan.cast, { title: plan.series?.title || '' }))).png().toBuffer();
    const key = `stills/${userId}/${seriesId}/maestro/cast-sheet.png`;
    const put = await fetch(presignUrl('PUT', key, { expiresIn: 900 }), { method: 'PUT', body: png, headers: { 'content-type': 'image/png' }, signal: AbortSignal.timeout(60_000) });
    return put.ok ? `${MEDIA_REF}${key}` : null;
  } catch (err) {
    console.warn('maestro cast sheet failed', String(err?.message || err).slice(0, 200));
    return null;
  }
}

/** The creator's reference pictures as one sheet in storage; its media reference or null. */
async function storeReferenceSheet(entries, userId, seriesId) {
  if (!entries.length || !storageOn()) return null;
  try {
    const png = await referenceSheetPng(entries);
    const key = `stills/${userId}/${seriesId}/maestro/reference-sheet.png`;
    const put = await fetch(presignUrl('PUT', key, { expiresIn: 900 }), { method: 'PUT', body: png, headers: { 'content-type': 'image/png' }, signal: AbortSignal.timeout(60_000) });
    return put.ok ? `${MEDIA_REF}${key}` : null;
  } catch (err) {
    console.warn('maestro reference sheet failed', String(err?.message || err).slice(0, 200));
    return null;
  }
}

export async function POST(request) {
  if (!enabled()) return safeError('Making Maestro episodes in the Studio is not open yet.', 503);
  const { user, superAdmin, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  const atCost = isAtCostUser({ superAdmin });
  try {
    const body = await request.json();
    const plan = readPlan(body);
    if (!plan) return safeError('Plan your show first.');
    if (plan.episodes.length > MAX_PARTS) return safeError(`This is about ${Math.round(plan.episodes.reduce((a, e) => a + (Number(e.estimated_seconds) || 0), 0) / 60)} minutes, more than one make can hold (about 20 minutes). Make fewer episodes at a time.`);
    const videoTier = cleanVideoTier(body.video_tier);
    const episodes = plan.episodes.map((e) => ({ number: e.number, plan: normalizeDirectorPlan(studioEpisodePlan(plan, e.number)) })).filter((e) => e.plan?.scenes?.length);
    if (!episodes.length) return safeError('This plan has no scenes to make.');

    if (body.action === 'estimate') {
      const quote = liveQuote({ selectOne, callRpc, videoTier });
      const per = [];
      const voiceRequests = [];
      for (const e of episodes) {
        let est;
        if (voiced()) {
          const v = studioVoicedEpisodePlan(plan, e.number);
          const scenes = normalizeDirectorPlan(v.plan).scenes;
          est = await estimateVoicedProduction(scenes, v.windows, quote).catch(() => null);
          voiceRequests.push(...episodeDialogue(plan, e.number));
        } else {
          est = await estimateProduction(e.plan.scenes, quote).catch(() => null);
        }
        if (!est) return safeError('Prices are not available right now. Try again in a minute.', 503);
        const src = plan.episodes.find((x) => x.number === e.number) || {};
        per.push({ number: e.number, title: src.title || '', part_of: src.part_of || e.number, scenes: est.scenes, seconds: est.total_seconds, credits: est.total_credits, usd: est.usd });
      }
      const voices = voiced() && voiceRequests.length ? voiceQuote(voiceRequests, { atCost }) : null;
      const videoTotal = per.reduce((a, e) => a + e.credits, 0);
      return Response.json({
        video_tier: videoTier,
        episodes: per,
        voices: voices ? { typical_credits: voices.typical_credits, max_credits: voices.max_credits, lines: voices.chars } : null,
        total_credits: videoTotal + (voices?.typical_credits || 0),
        total_seconds: per.reduce((a, e) => a + (Number(e.seconds) || 0), 0),
        parts: per.length,
      });
    }

    if (body.action === 'create') {
      const settings = { style: STUDIO_STYLE, aspect_ratio: ASPECTS.includes(body.aspect_ratio) ? body.aspect_ratio : '16:9', duration: 120, video_tier: videoTier };
      // Builds the series. voicesFor(n) -> { lines, cents } when the voices are recorded.
      const build = async (recorded) => {
        const created = await createSeries(db, user.id, studioSeriesPlan(plan), settings);
        if (created.error) return { ok: false, status: 400, body: { error: created.error } };
        // The creator's own reference pictures are the picture reference for
        // every shot. Without them, each character's first approved still
        // becomes the reference (the code-drawn sheet would pull the anime
        // look back to flat toon art, so it is not used).
        const sheet = await storeReferenceSheet(readReferences(body.references, plan.cast.map((c) => c.name)), user.id, created.series_id);
        const results = [];
        for (const row of created.episodes) {
          const ep = episodes.find((e) => e.number === row.number);
          const project = await selectOne('projects', { id: `eq.${row.project_id}`, owner_id: `eq.${user.id}` }, 'id,visual_identity');
          let episodePlan = ep?.plan || null;
          let windows = null;
          let track = null;
          if (ep && recorded) {
            const lines = linesFromScenes(recorded.scenes.filter((x) => x.n === row.number));
            const seconds = lineSecondsOf(lines);
            const v = studioVoicedEpisodePlan(plan, row.number, seconds);
            episodePlan = normalizeDirectorPlan(v.plan);
            windows = v.windows;
            const mp3 = await dialogueTrackMp3(v.windows, lines, v.total_ms);
            track = `${user.id}/${row.project_id}/maestro/dialogue.mp3`;
            if (!(await uploadStorageObject(SONG_BUCKET, track, mp3, 'audio/mpeg'))) return { ok: false, status: 502, body: { error: 'The voices could not be saved. You were not charged.' } };
          }
          // Animated show: animation prompts and checks; pictures drawn from the
          // cast sheet; speaking scenes lip-synced to the recorded dialogue track.
          await updateRows('projects', { id: `eq.${row.project_id}`, owner_id: `eq.${user.id}` }, {
            visual_identity: { ...(project?.visual_identity || {}), render_style: 'animated', ...(sheet ? { cast_sheet: sheet } : {}), ...(track ? { dialogue_track: track } : {}), maestro_plan_id: String(plan.id || '').slice(0, 40) },
          });
          if (episodePlan) {
            const saved = await saveEpisodePlan(db, user.id, row.project_id, episodePlan);
            if (saved.error) return { ok: false, status: saved.status || 400, body: { error: saved.error } };
            if (windows) {
              const rows = await selectRows('scenes', { project_id: `eq.${row.project_id}`, order: 'position.asc' }, 'id,position');
              for (const sc of rows) {
                const w = windows[sc.position - 1];
                if (!w) continue;
                await updateRows('scenes', { id: `eq.${sc.id}` }, { start_ms: w.startMs, end_ms: w.endMs, lip_sync: w.lipSync, duration_seconds: Math.round((w.endMs - w.startMs) / 1000) });
              }
            }
          }
          results.push({ number: row.number, project_id: row.project_id });
        }
        return { ok: true, body: { series_id: created.series_id, cast_sheet: Boolean(sheet), voiced: Boolean(recorded), episodes: results } };
      };

      if (!voiced()) {
        const out = await build(null);
        return Response.json(out.body, { status: out.ok ? 201 : out.status });
      }
      const key = String(body.idempotency_key || '').slice(0, 120);
      if (!key) return safeError('Missing request key.');
      const numbers = episodes.map((e) => e.number);
      const requests = numbers.flatMap((n) => episodeDialogue(plan, n));
      if (!requests.length) {
        const out = await build(null);
        return Response.json(out.body, { status: out.ok ? 201 : out.status });
      }
      const quote = voiceQuote(requests, { atCost });
      return withVoiceReservation({
        user, atCost, quote, idempotencyKey: `maestro-studio:${key}`, operation: 'maestro_voices',
        work: async () => {
          const recorded = await recordEpisodes(plan, numbers);
          if (!recorded) return { ok: false, status: 502, body: { error: 'The voice service is not answering right now. Nothing was charged; please try again.' } };
          const out = await build(recorded);
          return out.ok ? { ...out, cents: recorded.cents, share: 1 } : out;
        },
      });
    }
    return safeError('That action is not available.');
  } catch (err) {
    console.error('maestro studio', err);
    return safeError('Your show could not be sent to the Studio.', 500);
  }
}
