// What a planned episode will cost to make, shown before anything is spent.
//
// Every Studio scene is made in two paid steps: a still (its first frame) and
// then the still animated into video. The estimate prices both steps for every
// scene with the same quote routine and per-second provider pricing the
// generate route charges, at the default 720p. Plan discounts and real-face
// stills can make the actual charge lower or higher; the UI says "about".

import { PERFORM_AUDIO_MIN_MS, PERFORM_MODEL, STILL_MODEL } from '../music/likeness.js';
import { resolutionFor, videoModelForTake, videoModelForTier } from '../generation/video-tiers.js';
import { providerCostCents } from '../billing/provider-pricing.js';
import { quotedSpeech } from '../studio/studio-model.js';

const RULE_FIELDS = 'provider,model,operation,provider_cost_cents';

/** Pure: totals from per-scene durations and a credits quote function. */
export async function estimateProduction(scenes, quote) {
  const perScene = [];
  for (const scene of scenes) {
    const seconds = Math.min(12, Math.max(4, Math.ceil(Number(scene.duration_seconds) || 5)));
    const still = await quote('still', 1);
    // A scene with a spoken line is made with sound, which costs more.
    const speaks = Boolean(String(scene.dialogue || '').trim() || quotedSpeech(scene.prompt));
    const video = await quote(speaks ? 'video_sound' : 'video', seconds);
    if (!Number.isFinite(still) || !Number.isFinite(video)) return null;
    perScene.push({ seconds, still, video, speaks });
  }
  const stillCredits = perScene.reduce((n, s) => n + s.still, 0);
  const videoCredits = perScene.reduce((n, s) => n + s.video, 0);
  return {
    scenes: perScene.length,
    total_seconds: perScene.reduce((n, s) => n + s.seconds, 0),
    speaking_scenes: perScene.filter((s) => s.speaks).length,
    still_credits: stillCredits,
    video_credits: videoCredits,
    total_credits: stillCredits + videoCredits,
    usd: Math.round(stillCredits + videoCredits) / 100,
    per_scene: perScene,
  };
}

/**
 * Voiced Maestro episodes: a still per scene, then either a lip-synced
 * performance on the scene's recorded voices (priced on at least the
 * provider's minimum audio) or a silent animated take.
 */
export async function estimateVoicedProduction(scenes, windows, quote) {
  const perScene = [];
  for (let i = 0; i < scenes.length; i += 1) {
    const seconds = Math.min(12, Math.max(4, Math.ceil(Number(scenes[i].duration_seconds) || 5)));
    const still = await quote('still', 1);
    const lip = Boolean(windows[i]?.lipSync);
    const video = lip ? await quote('perform', Math.ceil(Math.max(seconds * 1000, PERFORM_AUDIO_MIN_MS) / 1000)) : await quote('video', seconds);
    if (!Number.isFinite(still) || !Number.isFinite(video)) return null;
    perScene.push({ seconds, still, video, speaks: lip });
  }
  const stillCredits = perScene.reduce((n, s) => n + s.still, 0);
  const videoCredits = perScene.reduce((n, s) => n + s.video, 0);
  return {
    scenes: perScene.length,
    total_seconds: perScene.reduce((n, s) => n + s.seconds, 0),
    speaking_scenes: perScene.filter((s) => s.speaks).length,
    still_credits: stillCredits,
    video_credits: videoCredits,
    total_credits: stillCredits + videoCredits,
    usd: Math.round(stillCredits + videoCredits) / 100,
    per_scene: perScene,
  };
}

/** Server: quote function backed by the live price rules (cached per call). */
export function liveQuote({ selectOne, callRpc, videoTier }) {
  const videoModel = videoModelForTier(videoTier);
  const cache = new Map();
  const rules = {};
  return async (kind, seconds) => {
    const key = `${kind}:${seconds}`;
    if (cache.has(key)) return cache.get(key);
    // Best tier: spoken takes are made by the Premium model (see video-tiers).
    // perform: a scene lip-synced to recorded audio (Kling Avatar, priced on the audio).
    const model = kind === 'still' ? STILL_MODEL : kind === 'perform' ? PERFORM_MODEL : kind === 'video_sound' ? videoModelForTake(videoTier, { speaks: true }) : videoModel;
    const operation = kind === 'still' ? 'image' : 'video';
    const ruleKey = kind === 'still' ? 'still' : model;
    const resolution = resolutionFor(model, '720p');
    rules[ruleKey] ??= await selectOne('model_cost_rules', { model: `eq.${model}`, operation: `eq.${operation}`, active: 'eq.true' }, RULE_FIELDS);
    const rule = rules[ruleKey];
    if (!rule) return null;
    const cost = kind === 'still'
      ? Math.max(0, Number(rule.provider_cost_cents) || 0)
      : providerCostCents({ model, operation, durationSeconds: seconds, resolution, ruleCostCents: rule.provider_cost_cents, audio: kind === 'video_sound' });
    const q = await callRpc('quote_generation', {
      p_provider: rule.provider, p_model: model, p_operation: operation,
      p_provider_cost_cents: cost, p_duration_seconds: kind === 'still' ? 1 : seconds,
      p_resolution: kind === 'still' ? null : resolution, p_reference_count: 0,
    });
    const row = Array.isArray(q.data) ? q.data[0] : q.data;
    const credits = q.ok && row?.approved ? Number(row.credits) : null;
    cache.set(key, credits);
    return credits;
  };
}
