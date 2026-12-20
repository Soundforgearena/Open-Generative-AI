import {
  guard,
  callRpc,
  selectOne,
  selectRows,
  insertRows,
  updateRows,
  requireSecret,
  safeError,
} from '../../../lib/cinexvideo-server';
import { canWrite } from '../../../lib/studio/access.js';
import { resolveInputMedia } from '../../../lib/storage/media.js';
import { AT_COST_POLICY, atCostCredits, isAtCostUser } from '../../../lib/billing/at-cost.js';
import { providerCostCents, speaksDialogue } from '../../../lib/billing/provider-pricing.js';
import { evaluateProviderExposure } from '../../../lib/billing/provider-exposure-guard.js';
import { CREDIT_USD_VALUE_CENTS } from '../../../lib/billing/credit-catalog.js';
import { evaluateReservationRisk } from '../../../lib/billing/risk-policy.js';
import { loadRuntimeSafetySignals } from '../../../lib/billing/runtime-safety-signals.js';
import { buildPreflightReport } from '../../../lib/billing/generation-preflight.js';
import { normalizeMuapiCost } from '../../../lib/providers/muapi-cost-adapter.js';
import { rateLimit } from '../../../lib/rate-limit';
import { projectSong, sliceSongForScene } from '../../../lib/music/audio.js';
import { voiceForLipSync } from '../../../lib/music/vocals.js';
import { blockedMessage, moderate } from '../../../lib/moderation/moderate.js';
import { handleModeration } from '../../../lib/moderation/cases.js';
import { blockedPayload, suggestSafeAlternative } from '../../../lib/moderation/alternative.js';
import { FaceMismatchError, StillQualityError, LIP_SYNC_MODEL, LIP_SYNC_RETIRED, PERFORM_AUDIO_MIN_MS, PERFORM_MAX_MS, PERFORM_MIN_MS, PERFORM_MODEL, keyframeCents, likenessMotionPrompt, SAFETY_RULE, makeKeyframe, performPrompt, resolveSceneLikeness } from '../../../lib/music/likeness.js';
import { PLAN_PRICING_POLICY, planCodeFor, planCredits } from '../../../lib/billing/plan-pricing.js';
import { runStillJob } from '../../../lib/generation/still-job.js';
import { retryState } from '../../../lib/generation/busy-retry.js';
import { submitWithFailover } from '../../../lib/generation/failover.js';
import { sceneBusy, sceneBusyResponse } from '../../../lib/generation/scene-busy.js';
import { BEAT_DANCE_MODEL, beatAspect, beatDanceFor, beatDancePrompt } from '../../../lib/music/beat-dance.js';
import { sliceForBeatDance } from '../../../lib/music/beat-slice.js';
import { danceStyleFor } from '../../../lib/music/dance-style.js';
import { dialoguePrompt, parseShotDirection, sceneDialogue } from '../../../lib/studio/studio-model.js';
import { BEST_DANCE_MODEL, BEST_VIDEO_MODEL, clipSeconds, isTierVideoModel, projectVideoTier, resolutionFor, tierVideoPayload, videoModelForTake, videoModelForTier } from '../../../lib/generation/video-tiers.js';
import { ANIMATED_SPEAK_PROMPT, isAnimated } from '../../../lib/generation/render-style.js';
import { performWords } from '../../../lib/director/emotion.js';
import { MOTION_MAX_MS, MOTION_MIN_MS, MOTION_MODEL, motionPrompt, sceneMotion, trimMotionClip } from '../../../lib/music/motion.js';
import { swapNotice, swapRealPeople } from '../../../lib/moderation/likeness-swap.js';
import { CONTINUE_RULE, findHandoff, isHandoffFor, makeHandoff } from '../../../lib/continuity/handoff.js';

const SAFE_PROVIDER_FIELDS = new Set([
  'prompt',
  'negative_prompt',
  'aspect_ratio',
  'seed',
  'duration',
  'duration_seconds',
  'resolution',
  'images_list',
  'image_urls',
  'reference_images',
  'images',
  'references',
  'image_url',
  'start_image_url',
  'first_image_url',
  'last_image',
  'last_image_url',
  'end_image_url',
  'videos_list',
  'video_files',
  'video_urls',
  'reference_videos',
  'video_url',
  'audios_list',
  'audio_files',
  'audio_urls',
  'reference_audios',
  'audio_url',
]);

const REFERENCE_FIELDS = [
  'images_list',
  'image_urls',
  'reference_images',
  'images',
  'references',
  'image_url',
  'start_image_url',
  'first_image_url',
  'last_image',
  'last_image_url',
  'end_image_url',
  'videos_list',
  'video_files',
  'video_urls',
  'reference_videos',
  'video_url',
  'audios_list',
  'audio_files',
  'audio_urls',
  'reference_audios',
  'audio_url',
];

const PROVIDER_MODEL_ALIASES = Object.freeze({
  'pixverse-v6': 'pixverse-v6-t2v',
});

function providerEndpointFor(model) {
  return PROVIDER_MODEL_ALIASES[model] || model;
}

function referenceCountFor(input) {
  let count = 0;
  for (const field of REFERENCE_FIELDS) {
    const value = input[field];
    const values = Array.isArray(value) ? value : value ? [value] : [];
    for (const item of values) {
      if (typeof item !== 'string' || !item.trim()) {
        throw new Error('INVALID_REFERENCE');
      }
      count += 1;
    }
  }
  return count;
}

/**
 * Start a generation.
 *
 * Security note: the provider cost is looked up server-side from
 * model_cost_rules. It is never accepted from the request body — otherwise a
 * customer could post a cost of zero and drive the price below the internal
 * margin floor. The response exposes only the credit figure.
 */
export async function POST(request) {
  const { user, admin, superAdmin, error } = await guard(request, { blockOnMaintenance: true });
  // Super admins pay cost (provider + card fees, no margin) from purchased
  // credits; everyone else pays the marked-up quote.
  const atCost = isAtCostUser({ superAdmin });
  if (error) return error;
  const limited = rateLimit(`generate:${user.id}`, { limit: 120, windowMs: 60_000 });
  if (limited) return limited;

  try {
    const body = await request.json();
    let { model } = body;
    const {
      scene_id: sceneId = null,
      project_id: projectId = null,
      operation = 'video',
      duration_seconds: requestedDuration = 1,
      resolution: requestedResolution = null,
      quote_only: quoteOnly = false,
      preflight = false,
      confirmed_max_credits: confirmedMaxCredits = null,
      source_version_id: sourceVersionId = null,
    } = body;
    let { input } = body;

    if (!model || !input || typeof input !== 'object' || Array.isArray(input)) {
      return safeError('Generation settings are incomplete.');
    }
    const unsupportedFields = Object.keys(input).filter((field) => !SAFE_PROVIDER_FIELDS.has(field));
    if (unsupportedFields.length) {
      return safeError(`Unsupported generation setting: ${unsupportedFields[0]}.`, 400);
    }

    let ownedProject = null;
    if (projectId) {
      ownedProject = await selectOne('projects', { id: `eq.${projectId}` }, 'id,owner_id');
      if (!canWrite(ownedProject, { user })) {
        return safeError('Project not found.', 404);
      }
    }
    if (sceneId) {
      const ownedScene = await selectOne('scenes', { id: `eq.${sceneId}` }, 'id,project_id,active_version');
      if (!ownedScene) return safeError('Scene not found.', 404);
      const sceneProject = ownedProject?.id === ownedScene.project_id
        ? ownedProject
        : await selectOne('projects', { id: `eq.${ownedScene.project_id}` }, 'id,owner_id');
      if (!canWrite(sceneProject, { user })) {
        return safeError('Scene not found.', 404);
      }
      if (projectId && ownedScene.project_id !== projectId) {
        return safeError('Scene does not belong to this project.', 400);
      }
    }

    // Step 1: the scene's still, approved before any video is paid for.
    if (operation === 'keyframe') {
      return runStillJob({ request, body, user, atCost, sceneId, projectId });
    }

    // Lip sync: the server picks the take and cuts the exact song slice, so
    // the price always matches the audio length the provider bills for.
    let lipSync = null;
    // Retired 2026-12-14: repainting the mouth on a finished take left it soft
    // and hazy. Sung scenes are made in one go by the singing model instead.
    if (operation === 'lip_sync' && LIP_SYNC_RETIRED) {
      return Response.json({ error: 'Singing scenes now get their lip sync when the scene is made. Remake this scene to get a fully synced take.', code: 'lip_sync_retired' }, { status: 409 });
    }
    if (operation === 'lip_sync') {
      if (!sceneId) return safeError('Choose a scene to lip sync.', 400);
      const timed = await selectOne('scenes', { id: `eq.${sceneId}` }, 'id,project_id,start_ms,end_ms,lip_sync');
      const windowMs = Number(timed?.end_ms) - Number(timed?.start_ms);
      if (!timed || timed.start_ms === null || !(windowMs > 0)) {
        return safeError('This scene is not synced to the song yet. Sync your lyrics first.', 409);
      }
      // A price check may run before the scene has a take; starting may not.
      const pricingOnly = quoteOnly || preflight === true;
      let source = null;
      if (sourceVersionId || !pricingOnly) {
        if (!sourceVersionId || typeof sourceVersionId !== 'string') return safeError('Choose the take to lip sync.', 400);
        source = await selectOne(
          'scene_versions',
          { id: `eq.${sourceVersionId}`, scene_id: `eq.${sceneId}`, status: 'eq.completed' },
          'id,output_url,kind'
        );
        if (!source?.output_url || source.kind === 'lip_sync') return safeError('Generate this scene first, then lip sync its take.', 409);
      }
      const song = await projectSong(timed.project_id);
      if (!song) return safeError('Upload your song first.', 409);
      lipSync = { scene: timed, source, song, seconds: Math.max(1, Math.ceil(windowMs / 1000)) };
      // Most reliable lip-sync model (98.3% on MUAPI); failover in lib/generation/failover.js.
      model = LIP_SYNC_MODEL;
      input = { video_url: source?.output_url || 'pending-take' };
    }

    // Real faces: a scene linked to a consented character photo is generated
    // from a photoreal first frame of that person (image-to-video). The server
    // decides this, so the face can't be skipped and the price always
    // includes both steps.
    let likeness = null;
    // Declared before its first use: assigning it inside the likeness block
    // below while it was declared later threw "Cannot access 'episodeShot'
    // before initialization" for every scene with a real face.
    let episodeShot = false;
    // Maestro shows are animated: animation rules instead of live action.
    let animatedShot = false;
    if (operation === 'video' && sceneId) {
      likeness = await resolveSceneLikeness(sceneId);
      if (likeness) {
        const project = await projectFor(likeness.scene?.project_id);
        model = videoModelForTier(projectVideoTier(project));
        episodeShot = project?.lane !== 'music_video';
        animatedShot = isAnimated(project?.visual_identity);
      }
    }

    // Step 2: animate the approved still. Sung scenes of 5 s or more become
    // one-step performances (still + their slice of the song, lip sync built
    // in); everything else is image-to-video from the still.
    let fromStill = null;
    let perform = null;
    let motion = null;
    let beat = null;
    // A sung scene with its picture approved always sings, even if a client
    // forgot use_keyframe (that sent sung scenes to plain image-to-video).
    let useKeyframe = body.use_keyframe === true;
    if (!useKeyframe && operation === 'video' && sceneId && !body.image_url) {
      const peek = await selectOne('scenes', { id: `eq.${sceneId}` }, 'id,lip_sync,keyframe_url,keyframe_approved,start_ms');
      useKeyframe = Boolean(peek?.lip_sync && peek.start_ms !== null && peek.keyframe_url && peek.keyframe_approved === true);
    }
    if (operation === 'video' && sceneId && useKeyframe) {
      const sc = await selectOne('scenes', { id: `eq.${sceneId}` }, 'id,project_id,title,purpose,prompt,shot_direction,start_ms,end_ms,duration_seconds,lip_sync,lyric_text,keyframe_url,keyframe_approved,motion_asset_id,motion_start_ms');
      if (!sc) return safeError('Scene not found.', 404);
      // A price check may run before the picture exists, so "make everything"
      // can show the full total up front; starting still needs the approval.
      if (!quoteOnly && (!sc.keyframe_url || sc.keyframe_approved !== true)) {
        return safeError("Approve this scene's still first, then animate it.", 409);
      }
      fromStill = sc;
      // The project's chosen video quality (Budget / Standard / Premium).
      const project = await projectFor(sc.project_id);
      model = videoModelForTier(projectVideoTier(project));
      episodeShot = project?.lane !== 'music_video';
      animatedShot = isAnimated(project?.visual_identity);
      const windowMs = Number(sc.end_ms) - Number(sc.start_ms);
      // engine 'two_step' = the fallback when the singing model is busy:
      // clip from the still, then a separate lip sync (priced separately).
      // Sung scenes always use the singing model (no separate lip sync).
      const twoStep = body.engine === 'two_step' && !sc.lip_sync;
      // Dance shot: real moves copied from the scene's dance clip. Takes
      // precedence; a sung dance shot gets a separate lip sync afterwards.
      const clip = await sceneMotion(sc);
      if (clip) {
        const lengthMs = sc.start_ms !== null && windowMs > 0 ? windowMs : Math.round(Number(sc.duration_seconds || 0) * 1000);
        if (lengthMs < MOTION_MIN_MS) return safeError('Dance shots need a scene of at least 3 seconds.', 409);
        if (lengthMs > MOTION_MAX_MS) return safeError('Dance shots can be up to 30 seconds. Split this scene first.', 409);
        motion = { scene: sc, asset: clip, lengthMs, seconds: Math.ceil(lengthMs / 1000) };
        model = MOTION_MODEL;
      } else if (beatDanceFor(sc, parseShotDirection(sc.shot_direction).dance, episodeShot ? 'episode' : 'music_video')) {
        // Dance shot timed to the song: the still + its slice of the track.
        const song = await projectSong(sc.project_id);
        if (!song) return safeError('Upload your song first.', 409);
        const plan = beatDanceFor(sc, parseShotDirection(sc.shot_direction).dance, 'music_video');
        beat = { scene: sc, song, ...plan };
        // Best tier: the top Seedance reference model in Full HD.
        model = projectVideoTier(project) === 'best' ? BEST_DANCE_MODEL : BEAT_DANCE_MODEL;
      } else if (!twoStep && sc.lip_sync && sc.start_ms !== null && windowMs >= PERFORM_MIN_MS && windowMs <= PERFORM_MAX_MS) {
        // Maestro animated episodes speak their recorded dialogue track.
        const song = dialogueTrackOf(project) || await projectSong(sc.project_id);
        if (!song) return safeError('Upload your song first.', 409);
        // Priced on the padded audio actually sent (see sliceSongForScene).
        const audioMs = Math.max(windowMs, PERFORM_AUDIO_MIN_MS);
        perform = { scene: sc, song, audioMs, seconds: Math.ceil(audioMs / 1000) };
        model = PERFORM_MODEL;
      }
    }

    // Spoken dialogue: a still animated by image-to-video (not a sung,
    // dance or lip-synced scene) whose saved shot settings carry a line is
    // made with sound. Read from the stored scene, so price and payload match.
    const plainStillTake = (fromStill || likeness) && !perform && !motion && !beat && !lipSync;
    const speechScene = fromStill || likeness?.scene || null;
    // Best tier: a take with a spoken line goes to the Premium model, which
    // makes the voice in the same pass (the Best model has no sound switch).
    if (plainStillTake && model === BEST_VIDEO_MODEL && speechScene && !speechScene.lip_sync && spokenLinePrompt(speechScene)) {
      model = videoModelForTake('best', { speaks: true });
    }
    const spoken = plainStillTake && speaksDialogue(model) && speechScene && !speechScene.lip_sync
      ? spokenLinePrompt(speechScene)
      : '';

    // Server-side price rule. Only active, customer-visible models are allowed.
    const rule = await selectOne(
      'model_cost_rules',
      { model: `eq.${model}`, operation: `eq.${operation}`, active: 'eq.true' },
      'provider,provider_cost_cents,max_duration_seconds,max_references,fixed_overhead_cents,variable_overhead_percent,payment_fee_fixed_cents,payment_fee_percent,minimum_customer_price_cents'
    );
    if (!rule) return safeError('That creative option is not available.', 409);

    // Price exactly what is sent to the provider. Never trust duplicate
    // top-level values that can disagree with the provider payload.
    const requestedSeconds = Number(input.duration_seconds ?? input.duration ?? requestedDuration);
    const durationSeconds = lipSync ? lipSync.seconds : perform ? perform.seconds : motion ? motion.seconds : beat ? beat.seconds
      // Tier video models make 4-12 s clips here; price exactly what is sent.
      : isTierVideoModel(model) ? clipSeconds(requestedSeconds)
      : requestedSeconds;
    // Full-HD-only models are priced and made at 1080p whatever was asked.
    const resolution = resolutionFor(model, input.resolution ?? requestedResolution);
    let referenceCount;
    try {
      referenceCount = referenceCountFor(input);
    } catch {
      return safeError('References must be valid URLs or asset identifiers.', 400);
    }
    if (!Number.isInteger(durationSeconds) || durationSeconds <= 0) {
      return safeError('Duration must be a positive whole number.', 400);
    }
    if (rule.max_duration_seconds && durationSeconds > rule.max_duration_seconds) {
      return safeError(`This option supports up to ${rule.max_duration_seconds} seconds.`, 409);
    }
    if (rule.max_references !== null && referenceCount > rule.max_references) {
      return safeError('Too many references for this option.', 409);
    }

    const jobCostCents = providerCostCents({
      model,
      operation,
      durationSeconds,
      resolution,
      ruleCostCents: rule.provider_cost_cents,
      audio: Boolean(spoken),
    // The still is paid for in step 1, so animating it adds no keyframe cost.
    }) + (likeness && !fromStill ? keyframeCents(resolution) : 0);
    const quote = await callRpc('quote_generation', {
      p_provider: rule.provider,
      p_model: model,
      p_operation: operation,
      // Real per-second / per-resolution provider cost, not a flat per-job figure.
      p_provider_cost_cents: jobCostCents,
      p_duration_seconds: durationSeconds,
      p_resolution: resolution,
      p_reference_count: referenceCount,
    });
    const quoteRow = Array.isArray(quote.data) ? quote.data[0] : quote.data;
    if (!quote.ok || !quoteRow?.approved) {
      return safeError('This creative setup is temporarily unavailable.', 409);
    }

    const listCredits = Number(quoteRow.credits);
    // Subscribers pay a lower markup (still above the plan's margin floor).
    const planCode = atCost ? null : await planCodeFor(user.id);
    const credits = atCost
      ? atCostCredits(jobCostCents)
      : planCode ? planCredits({ rule, providerCostCents: jobCostCents, listCredits, planCode }) : listCredits;
    if (quoteOnly) {
      return Response.json({
        credits_required: credits,
        list_credits: listCredits,
        plan_code: planCode,
        engine: perform ? 'perform' : motion ? 'motion' : beat ? 'beat_dance' : fromStill ? 'still' : likeness ? 'real_face' : 'text',
        duration_seconds: durationSeconds,
        model,
        operation,
        at_cost: atCost,
        real_face: Boolean(likeness),
      });
    }
    const runtimeSignals = await loadRuntimeSafetySignals({
      userId: user.id,
      requestedCredits: credits,
      selectOneFn: selectOne,
      selectRowsFn: selectRows,
    });
    if (preflight === true) {
      const wallet = await selectOne('credit_wallets', { user_id: `eq.${user.id}` }, 'balance');
      if (atCost) {
        const paid = await callRpc('paid_credits_available', { p_user_id: user.id });
        const paidAvailable = paid.ok ? Number(Array.isArray(paid.data) ? paid.data[0] : paid.data) || 0 : 0;
        return Response.json(buildPreflightReport({
          credits,
          balance: paidAvailable,
          risk: evaluateReservationRisk(runtimeSignals.risk, credits),
          exposure: evaluateProviderExposure(runtimeSignals.exposure),
          providerKeyPresent: Boolean(process.env.MUAPI_API_KEY),
          atCost: true,
        }));
      }
      return Response.json(buildPreflightReport({
        credits,
        balance: wallet?.balance ?? 0,
        risk: evaluateReservationRisk(runtimeSignals.risk, credits),
        exposure: evaluateProviderExposure(runtimeSignals.exposure),
        providerKeyPresent: Boolean(process.env.MUAPI_API_KEY),
      }));
    }
    const risk = evaluateReservationRisk(runtimeSignals.risk, credits);
    if (risk.decision === 'blocked') {
      return safeError('This request could not be started right now.', 403);
    }
    if (!Number.isInteger(Number(confirmedMaxCredits)) || Number(confirmedMaxCredits) < credits) {
      return safeError('The generation price changed. Review the updated credit total before continuing.', 409);
    }
    if (!request.headers.get('idempotency-key')) {
      return safeError('An idempotency key is required.', 400);
    }
    const idempotencyKey = request.headers.get('idempotency-key');
    // A retry of a reservation that already exists is never re-counted against
    // the exposure cap: it must return the original job, not "at capacity".
    const priorReservation = await selectOne(
      'credit_reservations',
      { user_id: `eq.${user.id}`, idempotency_key: `eq.${idempotencyKey}` },
      'id'
    );
    // A scene already being made (here or on another device) is not started twice.
    if (!priorReservation && sceneId && (operation === 'video' || operation === 'lip_sync')
      && await sceneBusy(selectRows, sceneId, operation === 'lip_sync' ? ['lip_sync'] : ['video', 'lip_sync'])) {
      return sceneBusyResponse();
    }
    const exposure = evaluateProviderExposure(runtimeSignals.exposure);
    if (!priorReservation && exposure.decision !== 'allowed') {
      return safeError('This creative option is temporarily at capacity.', 503);
    }
    // Real actors or public figures in a text prompt are swapped for original
    // characters instead of blocking (the still step saves the same swap to
    // the scene, so this is usually a cached no-op).
    const notices = [];
    if (typeof input?.prompt === 'string' && input.prompt.trim() && !lipSync) {
      const swap = await swapRealPeople(input.prompt);
      if (swap.swapped.length) {
        input = { ...input, prompt: swap.text };
        notices.push(swapNotice(swap.swapped));
      }
    }
    // Content check before anything is charged (stills were checked when made).
    {
      const promptText = `${typeof input?.prompt === 'string' ? input.prompt : ''}${spoken ? ` ${spoken}` : ''}`.trim();
      const verdict = await moderate({ text: promptText });
      await handleModeration(verdict, { userId: user.id, kind: 'prompt', where: `generate_${operation}`, projectId: projectId || null, sceneId: sceneId || null, prompt: promptText }, { insertRows, updateRows });
      if (!verdict.allowed) {
        const stored = sceneId ? await selectOne('scenes', { id: `eq.${sceneId}` }, 'prompt').catch(() => null) : null;
        const alternative = await suggestSafeAlternative({ text: stored?.prompt || promptText, decision: verdict, userId: user.id }, { insertRows });
        return Response.json(blockedPayload({ message: blockedMessage(verdict), decision: verdict, alternative, sceneId: sceneId || null }), { status: 422 });
      }
    }
    let reference = null;
    {
      // At-cost jobs may only spend purchased credits (bonus credits would mean
      // paying the provider bill with money nobody paid us).
      // The database enforces the cap atomically across concurrent starts.
      const reservation = await callRpc('reserve_provider_credits_v1', {
        p_paid_only: Boolean(atCost),
        p_exposure_cap_cents: exposure.capacity.capCents,
        p_credit_usd_cents: CREDIT_USD_VALUE_CENTS,
        p_user_id: user.id,
        p_operation: operation,
        p_estimated_credits: credits,
        p_max_reservation_credits: credits,
        p_pricing_policy_version: atCost ? AT_COST_POLICY : planCode ? PLAN_PRICING_POLICY : '2026-09-06-v1',
        p_idempotency_key: idempotencyKey,
      });
      const reservationRow = Array.isArray(reservation.data) ? reservation.data[0] : reservation.data;
      if (!reservation.ok || !reservationRow?.id) {
        const message = String(reservation.data?.message || '');
        if (message.includes('INSUFFICIENT_PAID_CREDITS')) {
          return safeError(`At-cost generation uses purchased credits only. This scene needs ${credits} purchased credits.`, 402);
        }
        if (message.includes('INSUFFICIENT_CREDITS')) {
          return safeError('You need more credits to continue.', 402);
        }
        if (message.includes('IDEMPOTENCY_KEY_CONFLICT')) {
          return safeError('This generation request conflicts with an earlier request.', 409);
        }
        if (message.includes('PROVIDER_EXPOSURE_LIMIT')) {
          return safeError('This creative option is temporarily at capacity.', 503);
        }
        return safeError('Could not reserve credits. Please try again.', 409);
      }
      reference = reservationRow.id;
      if (reservationRow.generation_job_id) {
        const existingJob = await selectOne(
          'generation_requests',
          { id: `eq.${reservationRow.generation_job_id}`, user_id: `eq.${user.id}` },
          'id,provider_request_id,credits_reserved,scene_version,status'
        );
        if (existingJob) {
          return Response.json(
            {
              job_id: existingJob.id,
              request_id: existingJob.provider_request_id,
              credits_required: existingJob.credits_reserved,
              scene_version: existingJob.scene_version,
              status: existingJob.status,
            },
            { status: 202 }
          );
        }
      }
    }

    // Track the next take number so regeneration never overwrites a live scene.
    let sceneVersion = null;
    if (sceneId) {
      const scene = await selectOne('scenes', { id: `eq.${sceneId}` }, 'active_version');
      const latest = await selectOne(
        'scene_versions',
        { scene_id: `eq.${sceneId}`, order: 'version.desc' },
        'version'
      );
      sceneVersion = (latest?.version ?? scene?.active_version ?? 0) + 1;
      await insertRows('scene_versions', {
        scene_id: sceneId,
        version: sceneVersion,
        prompt: lipSync ? 'Lip sync to the song' : perform ? 'Sung performance' : typeof input?.prompt === 'string' ? input.prompt : null,
        status: 'pending',
        ...(lipSync ? { kind: 'lip_sync', source_version_id: lipSync.source.id } : {}),
        // A one-step performance is already lip-synced to the vocal.
        ...(perform ? { kind: 'lip_sync' } : {}),
      });
      await updateRows('scenes', { id: `eq.${sceneId}` }, { status: 'generating' });
    }

    const job = await insertRows('generation_requests', {
      user_id: user.id,
      project_id: projectId,
      scene_id: sceneId,
      scene_version: sceneVersion,
      provider: rule.provider,
      model,
      operation,
      reservation_reference: reference,
      credits_reserved: credits,
      // Real provider cost (per second and resolution), used for partner revenue.
      provider_cost_cents: Math.ceil(jobCostCents),
      funding_source: 'credits',
      idempotency_key: idempotencyKey,
      status: 'queued',
    });
    let jobRow = job.data?.[0] || null;
    if (!job.ok) {
      jobRow = await selectOne(
        'generation_requests',
        { user_id: `eq.${user.id}`, idempotency_key: `eq.${idempotencyKey}` },
        'id,provider_request_id,credits_reserved,scene_version,status'
      );
      if (!jobRow) {
        if (reference) await callRpc('release_reservation_v2', {
          p_reservation_id: reference,
          p_reason: 'job_record_failed',
        });
        return safeError('Generation could not be started. Please try again.', 500);
      }
      return Response.json(
        {
          job_id: jobRow.id,
          request_id: jobRow.provider_request_id,
          credits_required: jobRow.credits_reserved,
          scene_version: jobRow.scene_version,
          status: jobRow.status,
        },
        { status: 202 }
      );
    }
    const jobId = jobRow?.id || null;
    if (!jobId) {
      if (reference) await callRpc('release_reservation_v2', {
        p_reservation_id: reference,
        p_reason: 'job_record_failed',
      });
      return safeError('Generation could not be started. Please try again.', 500);
    }
    if (reference) {
      await updateRows(
        'credit_reservations',
        { id: `eq.${reference}` },
        { generation_job_id: jobId }
      );
    }

    const submissionStarted = await updateRows(
      'generation_requests',
      { id: `eq.${jobId}`, status: 'eq.queued' },
      { provider_submission_started_at: new Date().toISOString() }
    );
    if (!submissionStarted.ok) {
      if (reference) await callRpc('release_reservation_v2', {
        p_reservation_id: reference,
        p_reason: 'submission_marker_failed',
      });
      return safeError('Generation could not be started. Your credits were returned.', 503);
    }

    let providerRequestId = null;
    try {
      const apiKey = requireSecret('MUAPI_API_KEY');
      const base = process.env.MUAPI_BASE_URL || 'https://api.muapi.ai';
      let slice = null;
      const sung = lipSync || perform;
      if (sung) {
        const owner = await selectOne('projects', { id: `eq.${sung.scene.project_id}` }, 'owner_id');
        // The mouth follows the singer's voice alone (the beat removed), so
        // it stops moving on drums and keeps the words. Same clock as the song.
        const voice = await voiceForLipSync({ song: sung.song, ownerId: owner?.owner_id || user.id, projectId: sung.scene.project_id });
        slice = await sliceSongForScene({
          song: voice,
          sceneId,
          ownerId: owner?.owner_id || user.id,
          projectId: sung.scene.project_id,
          startMs: Number(sung.scene.start_ms),
          endMs: Number(sung.scene.end_ms),
          ...(perform ? { minMs: perform.audioMs } : {}),
        });
        if (Math.ceil(slice.durationMs / 1000) > durationSeconds) throw new Error('song slice longer than priced');
      }
      let moves = null;
      if (motion) {
        const owner = await selectOne('projects', { id: `eq.${motion.scene.project_id}` }, 'owner_id');
        moves = await trimMotionClip({
          asset: motion.asset,
          sceneId,
          ownerId: owner?.owner_id || user.id,
          projectId: motion.scene.project_id,
          startMs: Number(motion.scene.motion_start_ms) || 0,
          lengthMs: motion.lengthMs,
        });
      }
      let beatSlice = null;
      let danceStyle = null;
      if (beat) {
        const owner = await selectOne('projects', { id: `eq.${beat.scene.project_id}` }, 'id,owner_id,title,logline,visual_identity');
        beatSlice = await sliceForBeatDance({
          song: beat.song,
          sceneId,
          ownerId: owner?.owner_id || user.id,
          projectId: beat.scene.project_id,
          startMs: beat.scene.start_ms === null ? 0 : Number(beat.scene.start_ms),
          seconds: beat.seconds,
        });
        // Moves that fit the track's genre and culture (never blocks).
        danceStyle = await danceStyleFor({
          project: owner,
          song: beat.song,
          bpm: beatSlice.bpm,
          lyrics: beat.scene.lyric_text,
          scenePrompt: beat.scene.prompt,
          updateRows,
        }).catch(() => null);
      }
      // Stored stills stay as permanent references here; they are signed
      // (1 hour) only in the request body sent to the model.
      let firstFrame = fromStill ? fromStill.keyframe_url : null;
      // Seamless episodes: a scene that continues from the one before it
      // starts on that scene's exact last frame. If the scene before was
      // remade since this picture was made, re-link it now (free).
      let continuing = false;
      if (fromStill && episodeShot && !perform && !motion && !beat) {
        const link = await findHandoff(sceneId, { selectOne, selectRows }).catch(() => null);
        if (link && isHandoffFor(firstFrame, link.take.id)) continuing = true;
        else if (link) {
          const ref = await makeHandoff(link);
          if (ref) {
            firstFrame = ref;
            continuing = true;
            // keyframe_at is left alone: this take (already recorded) is made
            // from this picture, and a picture newer than the scene's newest
            // take reads as "new picture, make it move" after a refresh.
            await updateRows('scenes', { id: `eq.${sceneId}` }, { keyframe_url: ref, keyframe_approved: true });
            notices.push(`This scene now starts on the exact last frame of ${link.label}, so they play as one.`);
          }
        }
      }
      if (likeness && !fromStill) {
        firstFrame = await makeKeyframe({
          base,
          apiKey,
          asset: likeness.asset,
          scenePrompt: input.prompt,
          aspectRatio: input.aspect_ratio,
          resolution,
          singing: Boolean(likeness.scene.lip_sync),
          shotDirection: likeness.scene.shot_direction,
        });
      }
      const canonicalInput = beat && model === BEST_DANCE_MODEL ? {
        // Best tier dance: same direction, Seedance 2.5 field names, Full HD.
        prompt: beatDancePrompt({ scenePrompt: String(input.prompt || beat.scene.prompt || ''), bpm: beatSlice.bpm, style: danceStyle, seconds: beat.seconds }),
        images_list: [firstFrame],
        audios_list: [beatSlice.url],
        aspect_ratio: beatAspect(input.aspect_ratio),
        duration: beat.seconds,
        resolution: '1080p',
        omni_reference_task_type: 'reference',
        seed: -1,
      } : beat ? {
        // The Studio's prompt carries the visual style (location, look) and camera.
        prompt: beatDancePrompt({ scenePrompt: String(input.prompt || beat.scene.prompt || ''), bpm: beatSlice.bpm, style: danceStyle, seconds: beat.seconds }),
        images_list: [firstFrame],
        audio_files: [beatSlice.url],
        aspect_ratio: beatAspect(input.aspect_ratio),
        duration: beat.seconds,
      } : motion ? {
        prompt: motionPrompt(),
        image_url: firstFrame,
        video_url: moves.url,
        // Follow the dancer's body orientation (allows up to 30 s).
        character_orientation: 'video',
        keep_original_sound: false,
      } : perform ? {
        // Kling Avatar: the approved still sings this scene's slice of the song.
        prompt: perform.song?.dialogue ? ANIMATED_SPEAK_PROMPT : performPrompt(performWords(parseShotDirection(perform.scene.shot_direction).emotion)),
        image_url: firstFrame,
        audio_url: slice.url,
      } : (likeness || fromStill) ? tierVideoPayload(model, {
        // Keeps the still's face, composition and light; the spoken line
        // goes last and is never cut off by the length cap.
        prompt: continuing ? `${CONTINUE_RULE} ${String(input.prompt || '').slice(0, 1850 - CONTINUE_RULE.length)} ${SAFETY_RULE}`
          : likeness ? likenessMotionPrompt(input.prompt) : `${String(input.prompt || '').slice(0, 1850)} ${SAFETY_RULE}`,
        image: firstFrame,
        duration: durationSeconds,
        resolution,
        aspectRatio: input.aspect_ratio,
        animated: animatedShot,
        spoken,
        episode: episodeShot,
        safety: SAFETY_RULE,
      }) : lipSync ? {
        video_url: lipSync.source.output_url,
        audio_url: slice.url,
      } : {
        ...Object.fromEntries(
          Object.entries(input).filter(([field]) => SAFE_PROVIDER_FIELDS.has(field))
        ),
        duration: durationSeconds,
        ...(Object.hasOwn(input, 'duration_seconds') ? { duration_seconds: durationSeconds } : {}),
        ...(resolution ? { resolution } : {}),
      };
      // If the main model refuses the job outright, the next model in its
      // failover chain takes it at once (same price to the customer).
      const submitted = await submitWithFailover({
        base,
        apiKey,
        endpoint: providerEndpointFor(model),
        input: canonicalInput,
        speaking: Boolean(spoken),
        audioSeconds: perform ? perform.seconds : lipSync ? lipSync.seconds : null,
      });
      const providerEndpoint = submitted.endpoint;
      providerRequestId = submitted.requestId;

      let persisted = false;
      for (let attempt = 0; attempt < 3 && !persisted; attempt += 1) {
        const update = await updateRows(
          'generation_requests',
          { id: `eq.${jobId}` },
          // The input is kept so a "provider busy" failure can be resubmitted.
          { provider_request_id: providerRequestId, status: 'running', output: retryState({ endpoint: providerEndpoint, input: submitted.input, primaryModel: providerEndpointFor(model), audioSeconds: perform ? perform.seconds : lipSync ? lipSync.seconds : null, speaking: Boolean(spoken), failoverIndex: submitted.failoverIndex, originalInput: submitted.failoverIndex ? canonicalInput : null }) }
        );
        persisted = update.ok;
        if (!persisted && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
        }
      }
      if (!persisted) {
        const fallback = await callRpc('mark_generation_started', {
          p_generation_job_id: jobId,
          p_provider_request_id: providerRequestId,
        });
        persisted = fallback.ok && fallback.data === true;
      }
      if (!persisted) throw new Error('provider job accepted but tracking persistence failed');

      return Response.json(
        { job_id: jobId, request_id: providerRequestId, credits_required: credits, at_cost: atCost, scene_version: sceneVersion, ...(notices.length ? { notices } : {}) },
        { status: 202 }
      );
    } catch (providerError) {
      console.error('generate provider failure', providerError);
      if (providerRequestId) {
        // The provider has accepted this job. Never refund it as "not started";
        // retain the reservation and log both identifiers for reconciliation.
        return safeError(
          `Generation was accepted but tracking is delayed. Support reference: ${jobId}.`,
          503
        );
      }
      if (reference) await callRpc('release_reservation_v2', {
        p_reservation_id: reference,
        p_reason: 'provider_error',
      });
      await updateRows(
        'generation_requests',
        { id: `eq.${jobId}` },
        { status: 'released', error_note: 'provider_error' }
      );
      if (sceneId) {
        await updateRows('scenes', { id: `eq.${sceneId}` }, { status: 'failed' });
        if (sceneVersion) {
          await updateRows(
            'scene_versions',
            { scene_id: `eq.${sceneId}`, version: `eq.${sceneVersion}` },
            { status: 'failed' }
          );
        }
      }
      if (providerError?.code === 'MOTION_TOO_SHORT') {
        return safeError(`Your dance clip runs out before this scene ends (${(providerError.availableMs / 1000).toFixed(1)} s left after the start point). Choose an earlier start or a longer clip. Your credits were returned.`, 422);
      }
      if (providerError instanceof StillQualityError) {
        return safeError('The writing on signs in this shot kept coming out as gibberish, so nothing was made and your credits were returned. Try again, or set real words under Visual Direction → Words on signs.', 422);
      }
      if (providerError instanceof FaceMismatchError) {
        return safeError(`We couldn't keep ${likeness?.asset?.name || 'this person'}'s face accurate in this shot, so nothing was made and your credits were returned. Try a sharper, front-facing photo or a simpler scene description.`, 422);
      }
      return safeError('Generation could not be started. Your credits were returned.', 502);
    }
  } catch (err) {
    console.error('generate route', err);
    return safeError('Generation could not be started.', 500);
  }
}

/** The scene's line (Dialogue box, else a quoted line in its description or notes) as prompt text. */
function spokenLinePrompt(scene) {
  const controls = parseShotDirection(scene.shot_direction);
  const dialogue = sceneDialogue({ prompt: scene.prompt, controls });
  return dialogue ? dialoguePrompt({ ...controls, dialogue }) : '';
}

/** The scene's project: its lane and chosen video quality. */
/** An animated Maestro episode's recorded dialogue, shaped like a project song. */
function dialogueTrackOf(project) {
  const track = isAnimated(project?.visual_identity) ? project.visual_identity.dialogue_track : null;
  return typeof track === 'string' && track ? { id: `dialogue:${project.id}`, name: 'Dialogue', storage_path: track, dialogue: true } : null;
}

async function projectFor(projectId) {
  if (!projectId) return null;
  return selectOne('projects', { id: `eq.${projectId}` }, 'id,lane,visual_identity').catch(() => null);
}
