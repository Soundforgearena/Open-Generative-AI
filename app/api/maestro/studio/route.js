import { callRpc, guard, insertRows, safeError, selectOne, selectRows, updateRows } from '../../../../lib/cinexvideo-server';
import { normalizeDirectorPlan } from '../../../../lib/director/plan-normalize.js';
import { estimateProduction, liveQuote } from '../../../../lib/director/production-estimate.js';
import { cleanVideoTier } from '../../../../lib/generation/video-tiers.js';
import { createSeries, saveEpisodePlan } from '../../../../lib/series-store.js';
import { castSheetSvg } from '../../../../lib/maestro/character-package.js';
import { STUDIO_STYLE, studioEpisodePlan, studioSeriesPlan } from '../../../../lib/maestro/studio-handoff.js';
import { MEDIA_REF, storageOn } from '../../../../lib/storage/media.js';
import { presignUrl } from '../../../../lib/storage/provider.js';

// Maestro -> Studio. Free bookkeeping: prices the episodes (estimate) and
// saves the show as a Studio series (create). Nothing is generated or
// charged here; every picture and take is made, priced and confirmed in the
// Studio exactly like any other episode. Off unless CINEX_MAESTRO_STUDIO=on.
const enabled = () => process.env.CINEX_MAESTRO_STUDIO === 'on';
const db = { selectRows, selectOne, insertRows, updateRows };
const MAX_EPISODES = 6;
const ASPECTS = ['16:9', '9:16', '1:1', '4:3'];

function readPlan(body) {
  const plan = body?.plan;
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.episodes) || !Array.isArray(plan.cast) || !plan.cast.length) return null;
  if (JSON.stringify(plan).length > 900_000) return null;
  return { ...plan, episodes: plan.episodes.slice(0, MAX_EPISODES), cast: plan.cast.slice(0, 6) };
}

/** Renders the cast sheet and stores it; returns its media reference or null. */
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

export async function POST(request) {
  if (!enabled()) return safeError('Making Maestro episodes in the Studio is not open yet.', 503);
  const { user, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  try {
    const body = await request.json();
    const plan = readPlan(body);
    if (!plan) return safeError('Plan your show first.');
    const videoTier = cleanVideoTier(body.video_tier);
    const episodes = plan.episodes.map((e) => ({ number: e.number, plan: normalizeDirectorPlan(studioEpisodePlan(plan, e.number)) })).filter((e) => e.plan?.scenes?.length);
    if (!episodes.length) return safeError('This plan has no scenes to make.');

    if (body.action === 'estimate') {
      const quote = liveQuote({ selectOne, callRpc, videoTier });
      const per = [];
      for (const e of episodes) {
        const est = await estimateProduction(e.plan.scenes, quote).catch(() => null);
        if (!est) return safeError('Prices are not available right now. Try again in a minute.', 503);
        per.push({ number: e.number, scenes: est.scenes, seconds: est.total_seconds, credits: est.total_credits, usd: est.usd });
      }
      return Response.json({ video_tier: videoTier, episodes: per, total_credits: per.reduce((a, e) => a + e.credits, 0) });
    }

    if (body.action === 'create') {
      const settings = { style: STUDIO_STYLE, aspect_ratio: ASPECTS.includes(body.aspect_ratio) ? body.aspect_ratio : '16:9', duration: 120, video_tier: videoTier };
      const created = await createSeries(db, user.id, studioSeriesPlan(plan), settings);
      if (created.error) return safeError(created.error);
      const sheet = await storeCastSheet(plan, user.id, created.series_id);
      const results = [];
      for (const row of created.episodes) {
        const ep = episodes.find((e) => e.number === row.number);
        const project = await selectOne('projects', { id: `eq.${row.project_id}`, owner_id: `eq.${user.id}` }, 'id,visual_identity');
        // Animated show: animation prompts and checks; pictures drawn from the cast sheet.
        await updateRows('projects', { id: `eq.${row.project_id}`, owner_id: `eq.${user.id}` }, {
          visual_identity: { ...(project?.visual_identity || {}), render_style: 'animated', ...(sheet ? { cast_sheet: sheet } : {}), maestro_plan_id: String(plan.id || '').slice(0, 40) },
        });
        if (ep) {
          const saved = await saveEpisodePlan(db, user.id, row.project_id, ep.plan);
          if (saved.error) return safeError(saved.error, saved.status || 400);
        }
        results.push({ number: row.number, project_id: row.project_id });
      }
      return Response.json({ series_id: created.series_id, cast_sheet: Boolean(sheet), episodes: results }, { status: 201 });
    }
    return safeError('That action is not available.');
  } catch (err) {
    console.error('maestro studio', err);
    return safeError('Your show could not be sent to the Studio.', 500);
  }
}
