import { callRpc, guard, requireSecret, safeError, selectOne } from '../../../../lib/cinexvideo-server';
import { AT_COST_POLICY, atCostCredits, isAtCostUser } from '../../../../lib/billing/at-cost';
import { KEYFRAME_MODEL, STILL_MODEL, keyframeCents, makeCastStill, makeStill } from '../../../../lib/music/likeness.js';
import { MEDIA_REF, resolveMedia, storageOn, PROVIDER_TTL_SECONDS } from '../../../../lib/storage/media.js';
import { presignUrl } from '../../../../lib/storage/provider.js';
import { designPrompt } from '../../../../lib/maestro/design-prompt.js';

// "AI character design" for Make my cartoon: one anime model-sheet picture
// of a character, from a description or redrawn from the creator's own
// picture. Priced first (quote), charged once on success (make), returned as
// a picture the creator adds to the character's references.
// Off unless CINEX_MAESTRO_STUDIO=on.
const enabled = () => process.env.CINEX_MAESTRO_STUDIO === 'on';
const POLICY = 'maestro-design-2026-12-20-v1';
const RULE_FIELDS = 'provider,model,provider_cost_cents';
const DATA_URL = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/;
const errorText = (r) => String(r?.data?.message || r?.data?.error || '');

async function priceFor(fromPicture, atCost) {
  const model = fromPicture ? KEYFRAME_MODEL : STILL_MODEL;
  const rule = await selectOne('model_cost_rules', { model: `eq.${model}`, operation: 'eq.image', active: 'eq.true' }, RULE_FIELDS);
  if (!rule) return null;
  const cost = fromPicture ? keyframeCents('720p') : Math.max(0, Number(rule.provider_cost_cents) || 0);
  if (atCost) return { model, cost, credits: atCostCredits(cost) };
  const q = await callRpc('quote_generation', { p_provider: rule.provider, p_model: model, p_operation: 'image', p_provider_cost_cents: cost, p_duration_seconds: 1, p_resolution: null, p_reference_count: 0 });
  const row = Array.isArray(q.data) ? q.data[0] : q.data;
  return q.ok && row?.approved ? { model, cost, credits: Number(row.credits) } : null;
}

export async function POST(request) {
  if (!enabled()) return safeError('Character design is not open yet.', 503);
  const { user, superAdmin, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  const atCost = isAtCostUser({ superAdmin });
  try {
    const body = await request.json();
    const picture = body.reference && body.rights === true ? DATA_URL.exec(String(body.reference)) : null;
    if (body.reference && body.rights !== true) return safeError('Confirm you can use this picture first.');
    const price = await priceFor(Boolean(picture), atCost);
    if (!price) return safeError('Character design is not available right now.', 503);
    if (body.action === 'quote') return Response.json({ credits: price.credits, at_cost: atCost, from_picture: Boolean(picture) });
    if (body.action !== 'make') return safeError('Unknown action.');
    const key = String(body.idempotency_key || '').slice(0, 120);
    if (!key) return safeError('Missing request key.');

    const reservation = await callRpc('reserve_paid_credits_v1', {
      p_user_id: user.id, p_operation: 'maestro_character_design', p_estimated_credits: price.credits, p_max_reservation_credits: price.credits,
      p_pricing_policy_version: atCost ? AT_COST_POLICY : POLICY, p_idempotency_key: `maestro-design:${key}`,
    });
    const row = Array.isArray(reservation.data) ? reservation.data[0] : reservation.data;
    if (!reservation.ok || !row?.id) {
      const message = errorText(reservation);
      if (message.includes('INSUFFICIENT')) return Response.json({ error: `A character design costs ${price.credits} purchased credits.`, code: 'insufficient_paid_credits', credits_required: price.credits }, { status: 402 });
      if (message.includes('IDEMPOTENCY_KEY_CONFLICT')) return safeError('This design was already made.', 409);
      return safeError('Could not reserve credits for the design. Please try again.', 409);
    }
    const release = async () => {
      const r = await callRpc('release_reservation_v2', { p_reservation_id: row.id, p_reason: 'maestro_design_failed' });
      if (!r.ok) console.error('maestro design release failed', row.id, errorText(r));
    };
    try {
      const apiKey = requireSecret('MUAPI_API_KEY');
      const base = process.env.MUAPI_BASE_URL || 'https://api.muapi.ai';
      const scenePrompt = designPrompt({ name: body.name, role: body.role, gender: body.gender, looks: body.looks, fromPicture: Boolean(picture) });
      let url;
      if (picture) {
        if (!storageOn()) throw new Error('storage off');
        const objectKey = `stills/${user.id}/maestro-design/${key.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 60)}.png`;
        const put = await fetch(presignUrl('PUT', objectKey, { expiresIn: 900 }), { method: 'PUT', body: Buffer.from(picture[2], 'base64'), headers: { 'content-type': `image/${picture[1] === 'jpg' ? 'jpeg' : picture[1]}` }, signal: AbortSignal.timeout(60_000) });
        if (!put.ok) throw new Error('reference upload failed');
        const referenceUrl = resolveMedia(`${MEDIA_REF}${objectKey}`, { expiresIn: PROVIDER_TTL_SECONDS });
        url = await makeCastStill({ base, apiKey, referenceUrl, scenePrompt, aspectRatio: '1:1', resolution: '720p', animated: true });
      } else {
        url = await makeStill({ base, apiKey, scenePrompt, aspectRatio: '1:1', animated: true });
      }
      const img = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!img.ok) throw new Error('design download failed');
      const buf = Buffer.from(await img.arrayBuffer());
      const settled = await callRpc('settle_reservation_v2', { p_reservation_id: row.id, p_settled_credits: price.credits, p_generation_job_id: null });
      if (!settled.ok) console.error('maestro design settle failed', row.id, errorText(settled));
      return Response.json({ image: `data:${img.headers.get('content-type') || 'image/png'};base64,${buf.toString('base64')}`, credits_charged: settled.ok ? price.credits : null, at_cost: atCost });
    } catch (err) {
      console.warn('maestro design failed', String(err?.message || err).slice(0, 200));
      await release();
      return safeError('The design could not be made right now. You were not charged.', 502);
    }
  } catch (err) {
    console.error('maestro design', err);
    return safeError('Character design is not available right now.', 500);
  }
}
