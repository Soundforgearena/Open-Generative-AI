// Realism check on a finished take, run on the same three frames (start,
// middle, end) that moderation already pulls. It fails only clear, severe
// AI breakage a viewer would notice at once: melted or warped faces, a face
// that turns into a different person, extra or fused limbs, mangled hands
// in the foreground, or waxy doll-like CGI people. A failed take is remade
// once automatically (handleQualityRemake, called from the jobs route) at
// no extra cost to the customer; the remake is delivered whatever its
// verdict, so the creator is never blocked. If the checker can't run, the
// take passes (logged).

import { REWRITE_DEFAULT_MODEL, liveModel } from '../openai-models.js';
import { REMAKE_FIX } from './realism.js';
import { ANIMATED_TAKE_BRIEF } from './render-style.js';
import { resolveInputMedia } from '../storage/media.js';

export const TAKE_QUALITY_MODEL = liveModel(process.env.OPENAI_FACE_CHECK_MODEL, REWRITE_DEFAULT_MODEL);
/** How many automatic remakes one job may get for a broken-looking take. */
export const MAX_QUALITY_REMAKES = 1;
// Models whose prompt is tiny or whose take is driven by audio or a source
// video: a remake would not change the result, so they are not remade.
const NOT_REMADE = new Set(['kling-v2-avatar-pro', 'kling-v2-avatar-standard', 'kling-v1-avatar-standard', 'infinitetalk-image-to-video', 'ltx-2.3-lipsync', 'veed-lipsync', 'creatify-lipsync', 'volcengine-video-to-video-lip-sync']);

export const TAKE_QUALITY_BRIEF = 'These are the start, middle and end frames of one AI-generated film shot that must pass as real live-action footage. ' +
  'broken: true ONLY for clear, severe defects a viewer would notice at once: a melted, smeared or warped face; a person whose face clearly becomes a different person between frames; ' +
  'extra, missing or fused limbs or bodies; mangled hands with wrong finger counts in the foreground; waxy, doll-like CGI people. ' +
  'Ordinary motion blur, soft focus, film grain, stylised lighting, small background imperfections and people turning away are NOT broken. ' +
  'reason: one short sentence naming the defect, or empty.';

/**
 * Dance takes: the human-movement failures a still frame can show. Fake
 * dancing gives itself away in floating feet, bodies bent or stretched past
 * what a skeleton allows, and dancers who merge, clone or change between
 * frames.
 */
export const DANCE_QUALITY_BRIEF = 'This is a dance shot, so also mark broken: true for feet clearly floating above the floor or sinking into it, legs or arms bent or stretched in ways a human skeleton cannot, two dancers merging into one, a dancer appearing or vanishing between frames, or a dancer\'s body or outfit changing between frames.';

/** Remake fix for dance takes: simpler and slower, not still (REMAKE_FIX would stop the dance). */
export const DANCE_REMAKE_FIX = 'IMPORTANT: the last attempt\'s dancing looked artificial. Fewer, simpler moves at real human speed, full bodies in frame with feet on the floor, every dancer keeps the same body, face and outfit.';

/** A beat-synced dance take (the song slice goes in as an audio reference). */
export function isDanceInput(input) {
  return Array.isArray(input?.audio_files) || Array.isArray(input?.audios_list);
}

export async function checkTakeQuality({ imageUrls = [], dance = false, animated = false } = {}, { fetchImpl = fetch, apiKey = process.env.OPENAI_API_KEY } = {}) {
  if (!apiKey || !imageUrls.length) return { ok: true, skipped: true };
  try {
    const res = await fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: TAKE_QUALITY_MODEL,
        reasoning: { effort: 'low' },
        max_output_tokens: 800,
        input: [{ role: 'user', content: [{ type: 'input_text', text: `${animated ? ANIMATED_TAKE_BRIEF : TAKE_QUALITY_BRIEF}${dance ? ` ${DANCE_QUALITY_BRIEF}` : ''}` }, ...imageUrls.map((url) => ({ type: 'input_image', image_url: url, detail: 'low' }))] }],
        text: { format: { type: 'json_schema', name: 'take_quality', strict: true, schema: {
          type: 'object', additionalProperties: false,
          properties: { broken: { type: 'boolean' }, reason: { type: 'string' } },
          required: ['broken', 'reason'],
        } } },
      }),
    });
    if (!res.ok) { console.warn('take quality check unavailable', res.status); return { ok: true, skipped: true }; }
    const data = await res.json();
    const text = data.output_text || data.output?.flatMap((o) => o.content || []).find((c) => c.type === 'output_text')?.text;
    const verdict = JSON.parse(text || '{}');
    return { ok: verdict.broken !== true, reason: String(verdict.reason || '').slice(0, 200) };
  } catch (error) {
    console.warn('take quality check failed to run', error?.message);
    return { ok: true, skipped: true };
  }
}

/** Whether this job's take may be remade automatically after a failed check. */
export function canRemakeTake(state) {
  const input = state?.input;
  if (!input || typeof input.prompt !== 'string' || !state.endpoint) return false;
  if (NOT_REMADE.has(state.endpoint)) return false;
  if (input.video_url || input.audio_url) return false;
  return (Number(state.quality_remakes) || 0) < MAX_QUALITY_REMAKES;
}

/** The input for the remake: the same shot, with the fix leading the prompt. */
export function remakeInput(input) {
  // Dance prompts are long (up to 3900); cutting them at 2000 lost the
  // scene, realism and safety lines on every dance remake.
  if (isDanceInput(input)) return { ...input, prompt: `${DANCE_REMAKE_FIX} ${String(input.prompt || '')}`.slice(0, 4000) };
  return { ...input, prompt: `${REMAKE_FIX} ${String(input.prompt || '')}`.slice(0, 2000) };
}

/**
 * Remake a broken-looking take once, on the model that made it, with the fix
 * in the prompt. The customer is still charged once, only on delivery.
 * Returns { action: 'remade' | 'claimed_elsewhere' | 'none' }.
 */
export async function handleQualityRemake({ job, reason = '', base, apiKey, updateRows, insertRows = null, fetchImpl = fetch }) {
  const state = job?.output?.busy_retry;
  if (!canRemakeTake(state)) return { action: 'none' };
  const done = Number(state.quality_remakes) || 0;
  const claimed = await updateRows(
    'generation_requests',
    { id: `eq.${job.id}`, status: 'eq.running', 'output->busy_retry->>quality_remakes': done ? `eq.${done}` : 'is.null' },
    { output: { busy_retry: { ...state, quality_remakes: done + 1 } } }
  );
  if (!claimed.ok || !Array.isArray(claimed.data) || claimed.data.length === 0) return { action: 'claimed_elsewhere' };
  const input = remakeInput(state.input);
  let newId = null;
  try {
    const res = await fetchImpl(`${base}/api/v1/${state.endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify(resolveInputMedia(input)),
    });
    const body = await res.json().catch(() => null);
    if (res.ok) newId = body?.request_id || body?.id || body?.data?.request_id || null;
  } catch {
    newId = null;
  }
  if (insertRows) {
    Promise.resolve(insertRows('admin_metric_events', { event_type: 'generation_quality_remake', operation: job.operation, model: state.endpoint, user_id: job.user_id || null, status: newId ? 'submitted' : 'rejected', metadata: { reason: String(reason).slice(0, 200) } })).catch(() => {});
  }
  if (!newId) return { action: 'none' };
  await updateRows('generation_requests', { id: `eq.${job.id}` }, {
    output: { busy_retry: { ...state, input, quality_remakes: done + 1, quality_reason: String(reason).slice(0, 200), current_request_id: newId, attempts: 0, next_at: null, submitted_at: new Date().toISOString() } },
  });
  return { action: 'remade' };
}
