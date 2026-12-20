import { callRpc, guard, requireSecret, safeError } from '../../../../lib/cinexvideo-server';
import { AT_COST_POLICY, isAtCostUser } from '../../../../lib/billing/at-cost';
import { muapiOutput, firstOutputUrl } from '../../../../lib/providers/muapi-output.js';
import { ELEVEN_DIALOGUE_MODEL, ELEVEN_VOICES, episodeDialogue, settledVoiceCredits, voiceQuote } from '../../../../lib/maestro/cloud-voices.js';

// Studio voices for Maestro: ElevenLabs acted dialogue through MUAPI.
// quote    free: what recording an episode's voices costs (typical and max).
// record   paid: reserves the max in purchased credits, records each scene,
//          settles at MUAPI's reported cost plus margin (never above the max),
//          releases everything if nothing was recorded.
// audition paid (1 credit at most): one line in one voice, for casting.
// Off unless CINEX_MAESTRO_VOICES=on.
const enabled = () => process.env.CINEX_MAESTRO_VOICES === 'on';
const POLICY = 'maestro-voices-2026-12-20-v1';
const MAX_SCENES = 14;
const POLL_MS = 1500;
const TIMEOUT_MS = 120_000;
const VOICE_IDS = new Set(ELEVEN_VOICES.map((v) => v.id));

const errorText = (r) => String(r?.data?.message || r?.data?.error || '');

function readPlan(body) {
  const plan = body?.plan;
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.episodes) || !Array.isArray(plan.cast)) return null;
  if (JSON.stringify(plan).length > 900_000) return null;
  return plan;
}

function costCents(data) {
  const usd = Number(data?.cost?.amount_usd ?? data?.data?.cost?.amount_usd);
  return Number.isFinite(usd) && usd > 0 ? usd * 100 : null;
}

/** One MUAPI dialogue call: returns { audio (base64), mime, cents }. */
async function recordScene(base, apiKey, body) {
  const submit = await fetch(`${base}/api/v1/${ELEVEN_DIALOGUE_MODEL}`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const first = await submit.json().catch(() => null);
  if (!submit.ok) throw new Error(`voice submit ${submit.status}`);
  const requestId = first?.request_id || first?.data?.request_id || first?.id;
  let cents = costCents(first);
  let url = firstOutputUrl(muapiOutput(first));
  const started = Date.now();
  while (!url) {
    if (!requestId || Date.now() - started > TIMEOUT_MS) throw new Error('voice timed out');
    await new Promise((r) => setTimeout(r, POLL_MS));
    const res = await fetch(`${base}/api/v1/predictions/${encodeURIComponent(requestId)}/result`, { headers: { 'x-api-key': apiKey }, cache: 'no-store' });
    const data = await res.json().catch(() => null);
    const status = String(data?.status || data?.data?.status || '').toLowerCase();
    cents = costCents(data) ?? cents;
    if (['completed', 'succeeded', 'success'].includes(status)) {
      url = firstOutputUrl(muapiOutput(data));
      if (!url) throw new Error('voice finished without audio');
    } else if (['failed', 'error', 'cancelled'].includes(status)) {
      throw new Error('voice failed');
    }
  }
  const audio = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!audio.ok) throw new Error('voice download failed');
  const buf = Buffer.from(await audio.arrayBuffer());
  if (buf.length > 8_000_000) throw new Error('voice too large');
  return { audio: buf.toString('base64'), mime: audio.headers.get('content-type') || 'audio/mpeg', cents };
}

async function charged(user, atCost, quote, idempotencyKey, operation, run) {
  const reservation = await callRpc('reserve_paid_credits_v1', {
    p_user_id: user.id,
    p_operation: operation,
    p_estimated_credits: quote.typical_credits,
    p_max_reservation_credits: quote.max_credits,
    p_pricing_policy_version: atCost ? AT_COST_POLICY : POLICY,
    p_idempotency_key: idempotencyKey,
  });
  const row = Array.isArray(reservation.data) ? reservation.data[0] : reservation.data;
  if (!reservation.ok || !row?.id) {
    const message = errorText(reservation);
    if (message.includes('INSUFFICIENT_PAID_CREDITS') || message.includes('INSUFFICIENT_CREDITS')) {
      return Response.json({ error: `Studio voices use purchased credits. This can cost up to ${quote.max_credits} credits ($${(quote.max_credits / 100).toFixed(2)}).`, code: 'insufficient_paid_credits', credits_required: quote.max_credits }, { status: 402 });
    }
    if (message.includes('IDEMPOTENCY_KEY_CONFLICT')) return safeError('These voices were already recorded. Refresh to see them.', 409);
    return safeError('Could not reserve credits for the voices. Please try again.', 409);
  }
  const { results, cents } = await run();
  if (!results.some((r) => r.audio)) {
    const released = await callRpc('release_reservation_v2', { p_reservation_id: row.id, p_reason: 'maestro_voices_failed' });
    if (!released.ok) console.error('maestro voices release failed', row.id, errorText(released));
    return safeError('The voice service is not answering right now. You were not charged.', 502);
  }
  const done = results.filter((r) => r.audio).length;
  // Partly recorded: charge only the recorded share of the estimate when MUAPI reported no cost.
  const share = { ...quote, typical_cents: (quote.typical_cents * done) / results.length };
  const credits = settledVoiceCredits(cents, share, { atCost });
  const settled = await callRpc('settle_reservation_v2', { p_reservation_id: row.id, p_settled_credits: credits, p_generation_job_id: null });
  if (!settled.ok) console.error('maestro voices settle failed', row.id, errorText(settled));
  return Response.json({ scenes: results, credits_charged: settled.ok ? credits : null, credits_max: quote.max_credits, at_cost: atCost });
}

export async function POST(request) {
  if (!enabled()) return safeError('Studio voices are not open yet.', 503);
  const { user, superAdmin, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  const atCost = isAtCostUser({ superAdmin });
  try {
    const body = await request.json();
    const key = String(body.idempotency_key || '').slice(0, 120);

    if (body.action === 'audition') {
      const voiceId = String(body.voice_id || '');
      const text = String(body.text || '').replace(/[[\]]/g, '').trim().slice(0, 160);
      if (!VOICE_IDS.has(voiceId) || !text) return safeError('Pick a voice and a line to hear.');
      const req = { body: { dialogue: [{ text, voice_id: voiceId }], stability: 0.5 } };
      const quote = voiceQuote([req], { atCost });
      if (body.quote_only) return Response.json({ quote });
      if (!key) return safeError('Missing request key.');
      return charged(user, atCost, quote, `maestro-audition:${key}`, 'maestro_voice_audition', async () => {
        const apiKey = requireSecret('MUAPI_API_KEY');
        const base = process.env.MUAPI_BASE_URL || 'https://api.muapi.ai';
        try {
          const r = await recordScene(base, apiKey, req.body);
          return { results: [{ sceneId: 'audition', audio: r.audio, mime: r.mime }], cents: r.cents };
        } catch (err) {
          console.warn('maestro audition failed', String(err?.message || err).slice(0, 200));
          return { results: [{ sceneId: 'audition', audio: null }], cents: null };
        }
      });
    }

    const plan = readPlan(body);
    if (!plan) return safeError('Plan your show first.');
    const requests = episodeDialogue(plan, Number(body.episode)).slice(0, MAX_SCENES);
    if (!requests.length) return safeError('This episode has no lines to record.');
    const quote = voiceQuote(requests, { atCost });
    if (body.action === 'quote') return Response.json({ quote, voices: requests.map((r) => ({ sceneId: r.sceneId, lines: r.lines.length })) });
    if (body.action !== 'record') return safeError('Unknown action.');
    if (!key) return safeError('Missing request key.');

    return charged(user, atCost, quote, `maestro-voices:${key}`, 'maestro_voices', async () => {
      const apiKey = requireSecret('MUAPI_API_KEY');
      const base = process.env.MUAPI_BASE_URL || 'https://api.muapi.ai';
      const settled = await Promise.allSettled(requests.map((r) => recordScene(base, apiKey, r.body)));
      let cents = 0;
      let known = true;
      const results = settled.map((s, i) => {
        const r = requests[i];
        if (s.status !== 'fulfilled') {
          console.warn('maestro scene voice failed', r.sceneId, String(s.reason?.message || s.reason).slice(0, 200));
          return { sceneId: r.sceneId, lines: r.lines, audio: null };
        }
        if (s.value.cents == null) known = false; else cents += s.value.cents;
        return { sceneId: r.sceneId, lines: r.lines, audio: s.value.audio, mime: s.value.mime };
      });
      return { results, cents: known ? cents : null };
    });
  } catch (err) {
    console.error('maestro voices failed', err);
    return safeError('Studio voices are not available right now.', 502);
  }
}
