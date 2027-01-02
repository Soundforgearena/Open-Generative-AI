// Server only: records acted voices on MUAPI and holds their credits.
import { callRpc, safeError } from '../cinexvideo-server.js';
import { AT_COST_POLICY } from '../billing/at-cost.js';
import { muapiOutput, firstOutputUrl } from '../providers/muapi-output.js';
import { ELEVEN_DIALOGUE_MODEL, settledVoiceCredits } from './cloud-voices.js';

export const VOICE_POLICY = 'maestro-voices-2026-12-20-v1';
const POLL_MS = 1500;
// MUAPI's Eleven v3 dialogue often takes 1-3 minutes for one scene.
const TIMEOUT_MS = 300_000;
const errorText = (r) => String(r?.data?.message || r?.data?.error || '');
// MUAPI puts a failed request's status and error under `detail`.
const statusOf = (d) => String(d?.status || d?.data?.status || d?.detail?.status || '').toLowerCase();
const failureOf = (d) => String(d?.detail?.error?.message || d?.detail?.error || d?.error || d?.data?.error || '').slice(0, 160);

function costCents(data) {
  const usd = Number(data?.cost?.amount_usd ?? data?.data?.cost?.amount_usd);
  return Number.isFinite(usd) && usd > 0 ? usd * 100 : null;
}

/** One MUAPI dialogue call: returns { audio (base64), mime, cents }. */
export async function recordScene(base, apiKey, body) {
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
    await new Promise((r) => setTimeout(r, Date.now() - started > 20_000 ? POLL_MS * 2 : POLL_MS));
    const res = await fetch(`${base}/api/v1/predictions/${encodeURIComponent(requestId)}/result`, { headers: { 'x-api-key': apiKey }, cache: 'no-store' });
    const data = await res.json().catch(() => null);
    const status = statusOf(data);
    cents = costCents(data) ?? cents;
    if (['completed', 'succeeded', 'success'].includes(status)) {
      url = firstOutputUrl(muapiOutput(data));
      if (!url) throw new Error('voice finished without audio');
    } else if (['failed', 'error', 'cancelled'].includes(status)) {
      throw new Error(`voice failed: ${failureOf(data)}`);
    }
  }
  const audio = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!audio.ok) throw new Error('voice download failed');
  const buf = Buffer.from(await audio.arrayBuffer());
  if (buf.length > 8_000_000) throw new Error('voice too large');
  return { audio: buf.toString('base64'), mime: audio.headers.get('content-type') || 'audio/mpeg', cents };
}

/**
 * Holds the voices' maximum price in purchased credits while work() runs.
 * work() resolves { ok, cents, share, body } (share: 0..1 of the voices that
 * were actually recorded, used when MUAPI reports no cost). ok -> settled at
 * MUAPI's cost plus margin (never above the max) and body returned with the
 * charge; not ok -> released, body returned with its status.
 */
export async function withVoiceReservation({ user, atCost, quote, idempotencyKey, operation, work }) {
  const reservation = await callRpc('reserve_paid_credits_v1', {
    p_user_id: user.id,
    p_operation: operation,
    p_estimated_credits: quote.typical_credits,
    p_max_reservation_credits: quote.max_credits,
    p_pricing_policy_version: atCost ? AT_COST_POLICY : VOICE_POLICY,
    p_idempotency_key: idempotencyKey,
  });
  const row = Array.isArray(reservation.data) ? reservation.data[0] : reservation.data;
  if (!reservation.ok || !row?.id) {
    const message = errorText(reservation);
    if (message.includes('INSUFFICIENT_PAID_CREDITS') || message.includes('INSUFFICIENT_CREDITS')) {
      return Response.json({ error: `The voices use purchased credits. They can cost up to ${quote.max_credits} credits ($${(quote.max_credits / 100).toFixed(2)}).`, code: 'insufficient_paid_credits', credits_required: quote.max_credits }, { status: 402 });
    }
    if (message.includes('IDEMPOTENCY_KEY_CONFLICT')) return safeError('This was already started. Refresh to see it.', 409);
    return safeError('Could not reserve credits for the voices. Please try again.', 409);
  }
  let outcome;
  try {
    outcome = await work();
  } catch (err) {
    console.error('maestro voices work failed', err);
    outcome = { ok: false, status: 502, body: { error: 'The voices could not be recorded right now. You were not charged.' } };
  }
  if (!outcome.ok) {
    const released = await callRpc('release_reservation_v2', { p_reservation_id: row.id, p_reason: 'maestro_voices_failed' });
    if (!released.ok) console.error('maestro voices release failed', row.id, errorText(released));
    return Response.json(outcome.body, { status: outcome.status || 502 });
  }
  const share = { ...quote, typical_cents: quote.typical_cents * Math.min(1, Math.max(0, outcome.share ?? 1)) };
  const credits = settledVoiceCredits(outcome.cents, share, { atCost });
  const settled = await callRpc('settle_reservation_v2', { p_reservation_id: row.id, p_settled_credits: credits, p_generation_job_id: null });
  if (!settled.ok) console.error('maestro voices settle failed', row.id, errorText(settled));
  return Response.json({ ...outcome.body, voice_credits_charged: settled.ok ? credits : null, credits_charged: settled.ok ? credits : null, credits_max: quote.max_credits, at_cost: atCost });
}

/** Records with a reservation; results without audio are left out of the charge. */
export async function charged(user, atCost, quote, idempotencyKey, operation, run) {
  return withVoiceReservation({
    user, atCost, quote, idempotencyKey, operation,
    work: async () => {
      const { results, cents } = await run();
      const done = results.filter((r) => r.audio).length;
      if (!done) return { ok: false, status: 502, body: { error: 'The voice service is not answering right now. You were not charged.' } };
      return { ok: true, cents, share: done / results.length, body: { scenes: results } };
    },
  });
}
