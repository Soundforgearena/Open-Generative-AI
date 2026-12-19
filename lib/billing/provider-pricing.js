// Real provider (MUAPI) costs, so every quote is built on what a job actually
// costs us. Video models bill per second and by resolution; a flat per-job
// cost would under-price long or high-resolution scenes and lose money.
//
// Source: https://muapi.ai/playground/pixverse-v6-t2v (checked 2026-10-02):
// $0.033/s at 360p, $0.059/s at 720p (default), up to $0.150/s at 1080p with
// audio. 540p/1080p without audio follow PixVerse's published unit ratios
// (360p 5, 540p 7, 720p 9, 1080p 18 units per second), rounded up.

export const PROVIDER_PRICING_CHECKED = '2026-10-02';

/** US cents per second of generated video, by resolution (no audio). */
export const PER_SECOND_VIDEO_CENTS = Object.freeze({
  'pixverse-v6-t2v': { '360p': 3.3, '540p': 4.7, '720p': 5.9, '1080p': 11.9 },
  'pixverse-v6-i2v': { '360p': 3.3, '540p': 4.7, '720p': 5.9, '1080p': 11.9 },
  // Animating approved stills since 2026-10-20 (MUAPI estimate-cost, no
  // audio: $0.13 / 5 s at 720p, $0.195 / 5 s at 1080p; 4-12 s clips).
  // Its failover (Kling 2.1 Standard, $0.045/s, 5 or 10 s) stays within
  // the price charged.
  'seedance-v1.5-pro-i2v-fast': { '720p': 2.6, '1080p': 3.9 },
  // Video quality tiers (lib/generation/video-tiers.js), MUAPI playground
  // pages checked 2026-12-12. Both always price their sound in: Gemini Omni
  // Flash makes sound in every take; Grok Imagine 1.5 bills the same rate
  // with sound on or off.
  'gemini-omni-flash-1-2-image-to-video': { '720p': 7, '1080p': 10.5 },
  'grok-imagine-video-1-5-image-to-video': { '720p': 14, '1080p': 25 },
  // Best tier (added 2026-12-17), always made at 1080p. MUAPI playground pages
  // seedance-2.5-image-to-video and seedance-2.5-omni-reference (checked
  // 2026-12-17): $0.17/s 480p, $0.34/s 720p, $0.85/s 1080p, $1.70/s 4K.
  'seedance-2.5-image-to-video': { '480p': 17, '720p': 34, '1080p': 85, '4k': 170 },
  'seedance-2.5-omni-reference': { '480p': 17, '720p': 34, '1080p': 85, '4k': 170 },
  // Beat-dance shots (lib/music/beat-dance.js). Was priced as a flat ~79c job,
  // but MUAPI bills it per second: every recorded job (Oct-Dec 2026) cost
  // exactly $0.15/s (75c for 5 s, 135c for 9 s, 180c for 12 s), so long dance
  // shots were sold below cost.
  'seedance-2-omni-reference-no-video-fast': { '480p': 15, '720p': 15, '1080p': 15 },
});

/**
 * Same models with generated sound (a scene with spoken dialogue). Seedance
 * 1.5 Pro bills twice the silent rate with audio on (fal.ai pricing: $2.40 vs
 * $1.20 per million video tokens; MUAPI shows $0.26 per 5 s 720p clip with
 * audio, checked 2026-12-12).
 */
export const PER_SECOND_VIDEO_AUDIO_CENTS = Object.freeze({
  'seedance-v1.5-pro-i2v-fast': { '720p': 5.2, '1080p': 7.8 },
  'gemini-omni-flash-1-2-image-to-video': { '720p': 7, '1080p': 10.5 },
  'grok-imagine-video-1-5-image-to-video': { '720p': 14, '1080p': 25 },
});

/** Whether a model can make a take with spoken dialogue. */
export const speaksDialogue = (model) => Boolean(PER_SECOND_VIDEO_AUDIO_CENTS[model]);

/**
 * US cents per second of driving audio for lip-sync models.
 * Source: https://muapi.ai/playground/volcengine-video-to-video-lip-sync
 * (checked 2026-10-15): $0.06 per second of audio.
 */
export const PER_SECOND_LIP_SYNC_CENTS = Object.freeze({
  'volcengine-video-to-video-lip-sync': 6,
  // Since 2026-10-20: VEED (~$0.009/s, 98.3% reliable). Priced at its
  // failover's rate (Creatify, ~$0.022/s, 97.2%) so a failover never loses
  // money (MUAPI estimate-cost, checked 2026-10-20).
  'veed-lipsync': 2.2,
});

/**
 * One-step singing (photo + audio). Source: https://muapi.ai/playground/omnihuman-1-5
 * (checked 2026-10-16): $0.045/s at 720p, $0.06/s at 1080p of input audio,
 * 5 s minimum.
 */
export const PER_SECOND_PERFORM_CENTS = Object.freeze({
  // Current sung-scene model. $0.07/s of audio, 5 s minimum
  // (https://muapi.ai/ai-avatar-lipsync-api, checked 2026-10-18).
  'kling-v1-avatar-standard': { '720p': 7, '1080p': 7 },
  // Kling Avatar 2.0 Pro: $0.15/s of audio (https://muapi.ai/ai-avatar-lipsync-api,
  // checked 2026-12-14). Its failover, Avatar 2.0 Standard ($0.35 + $0.07/s),
  // costs less for every clip of 5 s or more, so a failover never loses money.
  'kling-v2-avatar-pro': { '720p': 15, '1080p': 15 },
  'kling-v2-avatar-standard': { '720p': 15, '1080p': 15 },
  // Retired 2026-10-18 (failed every production job); kept for old records.
  'omnihuman-1-5': { '720p': 4.5, '1080p': 6 },
});
const PERFORM_MIN_SECONDS = 5;

/**
 * Dance shots (moves copied from a reference clip onto the still). Source:
 * https://muapi.ai/playground/kling-v3.0-std-motion-control (checked
 * 2026-10-16): $0.10/s. Clips shorter than 3 s are refused upstream.
 */
export const PER_SECOND_MOTION_CENTS = Object.freeze({
  'kling-v3.0-std-motion-control': 10,
});
const MOTION_MIN_SECONDS = 3;

const MODEL_ALIASES = Object.freeze({ 'pixverse-v6': 'pixverse-v6-t2v' });
const DEFAULT_RESOLUTION = '720p';

function perSecondTable(model) {
  return PER_SECOND_VIDEO_CENTS[MODEL_ALIASES[model] || model] || null;
}

/** Most expensive tier for an unknown resolution, so we never under-charge. */
function rateFor(table, resolution) {
  const key = String(resolution || DEFAULT_RESOLUTION).toLowerCase();
  return table[key] ?? Math.max(...Object.values(table));
}

/**
 * Provider cost in US cents for one job. Per-second models multiply by
 * duration; everything else uses the configured per-job cost. The configured
 * rule cost is always a floor.
 */
export function providerCostCents({ model, operation, durationSeconds = 1, resolution = null, ruleCostCents = 0, audio = false }) {
  const floor = Math.max(0, Number(ruleCostCents) || 0);
  if (operation === 'lip_sync') {
    const rate = PER_SECOND_LIP_SYNC_CENTS[model];
    if (!rate) return floor;
    const seconds = Math.max(1, Math.ceil(Number(durationSeconds) || 1));
    return Math.round(Math.max(floor, rate * seconds) * 10000) / 10000;
  }
  const motion = operation === 'video' ? PER_SECOND_MOTION_CENTS[model] : null;
  if (motion) {
    const seconds = Math.max(MOTION_MIN_SECONDS, Math.ceil(Number(durationSeconds) || 1));
    return Math.round(Math.max(floor, motion * seconds) * 10000) / 10000;
  }
  const perform = operation === 'video' ? PER_SECOND_PERFORM_CENTS[model] : null;
  if (perform) {
    const seconds = Math.max(PERFORM_MIN_SECONDS, Math.ceil(Number(durationSeconds) || 1));
    return Math.round(Math.max(floor, rateFor(perform, resolution) * seconds) * 10000) / 10000;
  }
  const table = operation === 'video'
    ? (audio && PER_SECOND_VIDEO_AUDIO_CENTS[model]) || perSecondTable(model)
    : null;
  if (!table) return floor;
  const seconds = Math.max(1, Math.ceil(Number(durationSeconds) || 1));
  const cost = rateFor(table, resolution) * seconds;
  return Math.round(Math.max(floor, cost) * 10000) / 10000;
}
