// Step 1 of every scene: a still (the scene's first frame) the user approves
// before any video is paid for. Stills are cheap, so looks are fixed here
// instead of by re-rolling expensive video.
//   - Scenes with a real face: identity-preserving edit of the person's photo,
//     checked against the photo (retried once, refunded if it can't match).
//   - Other scenes: a photoreal text-to-image still, or, once the project has
//     an approved picture, an edit of that picture so made-up characters keep
//     the same look from scene to scene (character continuity, on by default).
// The job runs inside the request (stills take seconds) and settles at once.

import { isAnimated } from './render-style.js';
import {
  callRpc,
  createSignedDownloadUrl,
  insertRows,
  requireSecret,
  safeError,
  selectOne,
  selectRows,
  updateRows,
} from '../cinexvideo-server.js';
import { archiveSoon } from '../storage/archive.js';
import { blockedMessage, moderate } from '../moderation/moderate.js';
import { handleModeration } from '../moderation/cases.js';
import { blockedPayload, suggestSafeAlternative } from '../moderation/alternative.js';
import { AT_COST_POLICY, atCostCredits } from '../billing/at-cost.js';
import { PLAN_PRICING_POLICY, planCodeFor, planCredits } from '../billing/plan-pricing.js';
import { CREDIT_USD_VALUE_CENTS } from '../billing/credit-catalog.js';
import { usableProviderCapacity } from '../billing/provider-exposure-guard.js';
import { loadRuntimeSafetySignals } from '../billing/runtime-safety-signals.js';
import { swapNotice, swapRealPeople } from '../moderation/likeness-swap.js';
import { withBibleLooks } from '../director/series.js';
import {
  FaceMismatchError,
  StillQualityError,
  KEYFRAME_MODEL,
  LIKENESS_BUCKET,
  STILL_MODEL,
  keyframeCents,
  makeCastStill,
  makeKeyframe,
  makeStill,
  resolveCastReference,
  resolveSceneLikeness,
} from '../music/likeness.js';
import { sceneBusy, sceneBusyResponse, STILL_HEARTBEAT_MS } from './scene-busy.js';
import { resolveMedia, storageOn, PROVIDER_TTL_SECONDS } from '../storage/media.js';
import { projectVideoTier } from './video-tiers.js';
import { findHandoff, makeHandoff } from '../continuity/handoff.js';
import { fixCredits } from './lettering-fix.js';

const RULE_FIELDS = 'provider,model,provider_cost_cents,fixed_overhead_cents,variable_overhead_percent,payment_fee_fixed_cents,payment_fee_percent,minimum_customer_price_cents';
const RESOLUTIONS = new Set(['720p', '1080p']);

async function sceneProject(sceneId) {
  if (!sceneId) return null;
  const scene = await selectOne('scenes', { id: `eq.${sceneId}` }, 'project_id').catch(() => null);
  if (!scene?.project_id) return null;
  return selectOne('projects', { id: `eq.${scene.project_id}` }, 'visual_identity').catch(() => null);
}

/** Price a still for this scene. Returns { model, rule, cost, credits, listCredits, planCode, likeness } or { error }. */
export async function quoteStill({ sceneId, resolution, userId, atCost }) {
  const likeness = await resolveSceneLikeness(sceneId);
  // No real face: match the characters of the project's first approved picture.
  const ref = likeness ? null : await resolveCastReference(sceneId);
  // The provider reads the reference through a signed link; without one, fall
  // back to a plain still at the plain price.
  const refUrl = ref ? resolveMedia(ref.url, { expiresIn: PROVIDER_TTL_SECONDS }) : null;
  const cast = ref && refUrl ? { ...ref, signedUrl: refUrl } : null;
  const edit = Boolean(likeness || cast);
  const model = edit ? KEYFRAME_MODEL : STILL_MODEL;
  const rule = await selectOne('model_cost_rules', { model: `eq.${model}`, operation: 'eq.image', active: 'eq.true' }, RULE_FIELDS);
  if (!rule) return { error: safeError('Scene stills are temporarily unavailable.', 409) };
  // Best video quality: the still is the first frame of a 1080p take, so it
  // is always made at full size too (a 720p still would look soft upscaled).
  const project = await sceneProject(sceneId);
  const best = projectVideoTier(project) === 'best';
  // Maestro shows are animated: animation prompts and checks.
  const animated = isAnimated(project?.visual_identity);
  const res = best ? '1080p' : RESOLUTIONS.has(resolution) ? resolution : '720p';
  const cost = edit ? keyframeCents(res) : Math.max(0, Number(rule.provider_cost_cents) || 0);
  const quote = await callRpc('quote_generation', {
    p_provider: rule.provider,
    p_model: model,
    p_operation: 'image',
    p_provider_cost_cents: cost,
    p_duration_seconds: 1,
    p_resolution: null,
    p_reference_count: 0,
  });
  const row = Array.isArray(quote.data) ? quote.data[0] : quote.data;
  if (!quote.ok || !row?.approved) return { error: safeError('Scene stills are temporarily unavailable.', 409) };
  const listCredits = Number(row.credits);
  const planCode = atCost ? null : await planCodeFor(userId);
  const credits = atCost
    ? atCostCredits(cost)
    : (planCode ? planCredits({ rule, providerCostCents: cost, listCredits, planCode }) : listCredits);
  return { model, rule, cost, credits, listCredits, planCode, likeness, cast, resolution: res, animated };
}

/** Make (and pay for) a still. Returns a Response. */
export async function runStillJob({ request, body, user, atCost, sceneId, projectId }) {
  if (!sceneId) return safeError('Choose a scene first.', 400);
  const scene = await selectOne('scenes', { id: `eq.${sceneId}` }, 'id,project_id,prompt,purpose,title,lip_sync,shot_direction');
  if (!scene) return safeError('Scene not found.', 404);
  const input = body.input && typeof body.input === 'object' ? body.input : {};
  let scenePrompt = String(input.prompt || scene.prompt || scene.purpose || scene.title || '').slice(0, 2400);
  if (!scenePrompt.trim()) return safeError('Describe this shot first.', 400);

  // Episodes: a scene that continues from the one before it starts on that
  // scene's exact last frame. No AI picture is made, so it is free.
  const link = storageOn() ? await findHandoff(sceneId, { selectOne, selectRows }).catch(() => null) : null;
  if (link && body.quote_only) {
    return Response.json({
      credits_required: 0, list_credits: 0, plan_code: null, operation: 'keyframe', real_face: false,
      lettering_fix_credits: 0, max_credits: 0, matches_characters: true, continues_from: link.label, at_cost: atCost,
    });
  }
  if (link) {
    const ref = await makeHandoff(link);
    if (ref) {
      const saved = await updateRows('scenes', { id: `eq.${sceneId}` }, { keyframe_url: ref, keyframe_approved: false, keyframe_at: new Date().toISOString() });
      if (saved.ok) {
        return Response.json({
          status: 'completed', keyframe_url: resolveMedia(ref), credits_charged: 0, continues_from: link.label,
          notices: [`This scene starts on the exact last frame of ${link.label}, so they play as one. No charge for this picture.`],
        });
      }
    }
    // Couldn't make it (rare): fall back to a normal still below.
  }

  const q = await quoteStill({ sceneId, resolution: input.resolution ?? body.resolution, userId: user.id, atCost });
  if (q.error) return q.error;
  if (body.quote_only) {
    return Response.json({
      credits_required: q.credits,
      list_credits: q.listCredits,
      plan_code: q.planCode,
      operation: 'keyframe',
      real_face: Boolean(q.likeness),
      // Charged only if the still's sign lettering has to be corrected.
      lettering_fix_credits: fixCredits(atCost),
      max_credits: q.credits + fixCredits(atCost),
      matches_characters: Boolean(q.cast),
      at_cost: atCost,
    });
  }
  // The creator confirms the most this still can cost: the still plus the
  // possible lettering fix. Only what is actually used is settled.
  const maxCredits = q.credits + fixCredits(atCost);
  if (!Number.isInteger(Number(body.confirmed_max_credits)) || Number(body.confirmed_max_credits) < maxCredits) {
    return safeError('The price changed. Review the updated credit total before continuing.', 409);
  }
  const idempotencyKey = request.headers.get('idempotency-key');
  if (!idempotencyKey) return safeError('An idempotency key is required.', 400);

  // Real actors or public figures in the description are swapped for
  // original characters (saved to the scene, so its video matches) instead
  // of blocking. Consented face photos are separate and untouched.
  const notices = [];
  const stored = String(scene.prompt || '');
  const swap = await swapRealPeople(stored || scenePrompt);
  if (swap.swapped.length) {
    if (stored) {
      await updateRows('scenes', { id: `eq.${sceneId}` }, { prompt: swap.text.slice(0, 5000) });
      scenePrompt = scenePrompt.includes(stored) ? scenePrompt.replace(stored, swap.text).slice(0, 2400) : (await swapRealPeople(scenePrompt)).text;
    } else {
      scenePrompt = swap.text;
    }
    notices.push(swapNotice(swap.swapped));
  }

  // Series episodes: a scene added or edited in the Studio after planning
  // still gets each named character's locked look from the series bible.
  scenePrompt = await withSeriesLooks(scenePrompt, scene.project_id);

  // Content check before anything is charged: the description and, for real
  // faces, the person's photo.
  const modDeps = { insertRows, updateRows };
  const caseInfo = { userId: user.id, projectId: projectId || scene.project_id, sceneId, prompt: scenePrompt };
  const photoUrl = q.likeness?.asset?.storage_path ? await createSignedDownloadUrl(LIKENESS_BUCKET, q.likeness.asset.storage_path, 600) : null;
  const pre = await moderate({ text: scenePrompt, imageUrls: photoUrl ? [photoUrl] : [] });
  await handleModeration(pre, { ...caseInfo, kind: photoUrl ? 'photo' : 'prompt', where: 'still_request', mediaUrl: null }, modDeps);
  if (!pre.allowed) {
    // Was it the photo or the words? (Text-only checks are free.)
    const photoOnly = photoUrl && (await moderate({ text: scenePrompt })).allowed;
    if (photoOnly) {
      return Response.json(blockedPayload({
        message: "This person's face photo can't be used because it looks like " + pre.labels.join(', ') + '. Nothing was charged. Choose a different photo of them (head and shoulders, fully clothed) in Faces, then make the still again.',
        decision: pre, target: 'photo', sceneId,
      }), { status: 422 });
    }
    const description = String(scene.prompt || scenePrompt);
    const alternative = await suggestSafeAlternative({ text: description, decision: pre, userId: user.id }, { insertRows });
    return Response.json(blockedPayload({ message: blockedMessage(pre), decision: pre, alternative, sceneId }), { status: 422 });
  }

  // One picture at a time per scene, across devices. A retry of this same
  // request (same key) still goes through to the reservation's own dedupe.
  const active = await sceneBusy(selectRows, sceneId, ['image'], Date.now(), { updateRows, callRpc });
  if (active && active.idempotency_key !== `still:${idempotencyKey}`) return sceneBusyResponse();

  // Stills are provider spend too: they share the same atomic exposure cap.
  const signals = await loadRuntimeSafetySignals({
    userId: user.id,
    requestedCredits: maxCredits,
    selectOneFn: selectOne,
    selectRowsFn: selectRows,
  });
  const { capCents } = usableProviderCapacity(signals.exposure);
  const reserved = await callRpc('reserve_provider_credits_v1', {
    p_paid_only: Boolean(atCost),
    p_exposure_cap_cents: capCents,
    p_credit_usd_cents: CREDIT_USD_VALUE_CENTS,
    p_user_id: user.id,
    p_operation: 'keyframe',
    p_estimated_credits: q.credits,
    p_max_reservation_credits: maxCredits,
    p_pricing_policy_version: atCost ? AT_COST_POLICY : q.planCode ? PLAN_PRICING_POLICY : '2026-09-06-v1',
    p_idempotency_key: `still:${idempotencyKey}`,
  });
  const reservation = Array.isArray(reserved.data) ? reserved.data[0] : reserved.data;
  if (!reserved.ok || !reservation?.id) {
    const message = String(reserved.data?.message || '');
    if (message.includes('INSUFFICIENT')) return safeError('You need more credits to continue.', 402);
    if (message.includes('PROVIDER_EXPOSURE_LIMIT')) return safeError('This creative option is temporarily at capacity.', 503);
    return safeError('Could not reserve credits. Please try again.', 409);
  }
  if (reservation.status && reservation.status !== 'reserved') {
    return safeError('This still was already made. Refresh to see it.', 409);
  }

  const job = await insertRows('generation_requests', {
    user_id: user.id,
    project_id: projectId || scene.project_id,
    scene_id: sceneId,
    provider: q.rule.provider,
    model: q.model,
    operation: 'image',
    reservation_reference: reservation.id,
    // Revenue is recognized from this figure, so it holds what is charged.
    credits_reserved: q.credits,
    provider_cost_cents: Math.ceil(q.cost),
    funding_source: 'credits',
    idempotency_key: `still:${idempotencyKey}`,
    status: 'running',
  });
  const jobId = job.data?.[0]?.id || null;
  const release = async (reason) => {
    await callRpc('release_reservation_v2', { p_reservation_id: reservation.id, p_reason: reason });
    if (jobId) await updateRows('generation_requests', { id: `eq.${jobId}` }, { status: 'released', error_note: reason });
  };
  if (!jobId) { await release('job_record_failed'); return safeError('The still could not be started. You were not charged.', 500); }

  let url;
  let failure = null;
  let letteringFixed = false;
  const onLetteringFix = () => { letteringFixed = true; };
  // Keep the job row fresh while the picture is made, so a restart mid-way
  // never leaves the scene locked (see scene-busy.js).
  const heartbeat = setInterval(() => {
    Promise.resolve(updateRows('generation_requests', { id: `eq.${jobId}` }, { updated_at: new Date().toISOString() })).catch(() => {});
  }, STILL_HEARTBEAT_MS);
  heartbeat.unref?.();
  try {
    const apiKey = requireSecret('MUAPI_API_KEY');
    const base = process.env.MUAPI_BASE_URL || 'https://api.muapi.ai';
    url = q.likeness
      ? await makeKeyframe({ base, apiKey, asset: q.likeness.asset, scenePrompt, aspectRatio: input.aspect_ratio, resolution: q.resolution, singing: Boolean(scene.lip_sync), shotDirection: scene.shot_direction, onLetteringFix })
      : q.cast
        ? await makeCastStill({ base, apiKey, referenceUrl: q.cast.signedUrl, scenePrompt, aspectRatio: input.aspect_ratio, resolution: q.resolution, onLetteringFix, animated: q.animated })
        : await makeStill({ base, apiKey, scenePrompt, aspectRatio: input.aspect_ratio, onLetteringFix, animated: q.animated });
  } catch (error) {
    // Only background lettering was off after every try (faces and hands
    // fine): keep the last frame and say so, rather than stopping the creator.
    if (error instanceof StillQualityError && error.url) {
      console.warn('still kept with imperfect background writing', error.message);
      url = error.url;
      notices.push('Some background lettering in this still may not be perfect. Approve it to keep going, or make it again for a new take.');
    } else {
      failure = error;
    }
  } finally {
    clearInterval(heartbeat);
  }
  if (failure) {
    console.error('still job failed', failure?.message);
    await release(failure instanceof FaceMismatchError ? 'face_mismatch' : failure instanceof StillQualityError ? 'text_quality' : 'provider_failed');
    if (failure instanceof StillQualityError) {
      return safeError('This still kept coming out with distorted faces or hands, so nothing was kept and your credits were returned. Try again, or simplify what the hands are doing in the description.', 422);
    }
    if (failure instanceof FaceMismatchError) {
      return safeError(`We couldn't keep ${q.likeness?.asset?.name || 'this person'}'s face accurate in this shot, so nothing was made and your credits were returned. Try a sharper, front-facing photo or a simpler scene description.`, 422);
    }
    return safeError('The still could not be made right now. You were not charged.', 502);
  }

  // The finished still is checked before the user ever sees it. If it is
  // blocked it is withheld (kept only in quarantine for review) and refunded.
  const post = await moderate({ imageUrls: [url] });
  await handleModeration(post, { ...caseInfo, kind: 'still', where: 'still_output', mediaUrl: url }, modDeps);
  if (!post.allowed) {
    await release('moderation_blocked');
    const alternative = await suggestSafeAlternative({ text: String(scene.prompt || scenePrompt), decision: post, stage: 'result', userId: user.id }, { insertRows });
    return Response.json(blockedPayload({
      message: `The still came out looking like ${post.labels.join(', ')}, so we withheld it and returned your credits. ${alternative ? 'Here is a safer version of the scene to try instead.' : 'Please change the description and try again.'}`,
      decision: post, alternative, stage: 'result', sceneId,
    }), { status: 422 });
  }

  const saved = await updateRows('scenes', { id: `eq.${sceneId}` }, {
    keyframe_url: url,
    keyframe_approved: false,
    keyframe_at: new Date().toISOString(),
  });
  if (!saved.ok) { await release('save_failed'); return safeError('The still could not be saved. You were not charged.', 500); }
  // Copy the still into our own storage before the provider's link expires.
  archiveSoon('still', { id: sceneId, keyframe_url: url }, { selectOne, selectRows, insertRows, updateRows });
  const charged = q.credits + (letteringFixed ? fixCredits(atCost) : 0);
  if (letteringFixed) notices.push(`The sign lettering in this still was corrected automatically (+${fixCredits(atCost)} credits).`);
  const settled = await callRpc('settle_reservation_v2', { p_reservation_id: reservation.id, p_settled_credits: charged, p_generation_job_id: jobId });
  if (!settled.ok) console.error('still settle failed', reservation.id);
  await updateRows('generation_requests', { id: `eq.${jobId}` }, { status: 'completed', output: { url, ...(letteringFixed ? { lettering_fixed: true } : {}) }, credits_reserved: charged });
  await callRpc('settle_generation_revenue', { p_generation_request_id: jobId });
  await insertRows('admin_metric_events', {
    event_type: 'generation_completed', operation: 'image', model: q.model, user_id: user.id, credits: charged, status: 'completed',
  });
  return Response.json({
    status: 'completed', keyframe_url: url, credits_charged: charged,
    ...(notices.length ? { notices } : {}),
    ...(swap.swapped.length && stored ? { prompt: swap.text.slice(0, 5000) } : {}),
  });
}

/** The scene text with the series bible's character cards for anyone it names (never blocks). */
async function withSeriesLooks(scenePrompt, projectId) {
  if (!projectId) return scenePrompt;
  try {
    const project = await selectOne('projects', { id: `eq.${projectId}` }, 'director_plan');
    return withBibleLooks(scenePrompt, project?.director_plan?.series?.bible);
  } catch {
    return scenePrompt;
  }
}
