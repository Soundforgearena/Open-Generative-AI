// Video quality options a creator picks when starting a project (owner
// decision 2026-12-12: Budget, Standard, Premium; Standard by default).
// Each option is one image-to-video model that animates the approved still.
// Prices per second are in lib/billing/provider-pricing.js and are charged
// through the same quote routine as every other job.
//
// Sources (MUAPI playground pages, checked 2026-12-12):
//   seedance-v1.5-pro-i2v-fast  $0.026/s 720p silent, $0.052/s with sound
//   gemini-omni-flash-1-2-image-to-video  $0.07/s 720p, $0.105/s 1080p,
//     sound (dialogue, ambience) always generated in the same pass, 3-15 s,
//     image field `first_frame_url`
//   grok-imagine-video-1-5-image-to-video  $0.14/s 720p, $0.25/s 1080p,
//     native sound (`generate_audio`), 1-15 s, image field `image_url`

import { ARTIST_ENERGY_RULE, HUMAN_MOTION_RULE, SHOT_LIFE_RULE } from './realism.js';

export const BUDGET_VIDEO_MODEL = 'seedance-v1.5-pro-i2v-fast';
export const STANDARD_VIDEO_MODEL = 'gemini-omni-flash-1-2-image-to-video';
export const PREMIUM_VIDEO_MODEL = 'grok-imagine-video-1-5-image-to-video';

export const VIDEO_TIERS = Object.freeze([
  Object.freeze({
    id: 'budget',
    label: 'Budget',
    model: BUDGET_VIDEO_MODEL,
    blurb: 'Simple, steady motion at the lowest price, good for drafts and quiet shots.',
  }),
  Object.freeze({
    id: 'standard',
    label: 'Standard',
    model: STANDARD_VIDEO_MODEL,
    blurb: 'Natural acting with clear, lip-synced dialogue and room sound, right for most dramas.',
  }),
  Object.freeze({
    id: 'premium',
    label: 'Premium',
    model: PREMIUM_VIDEO_MODEL,
    blurb: 'The richest motion, light and voices, for hero shots, trailers and finales.',
  }),
]);

export const DEFAULT_VIDEO_TIER = 'standard';
export const TIER_VIDEO_MODELS = Object.freeze(VIDEO_TIERS.map((t) => t.model));

export const isTierVideoModel = (model) => TIER_VIDEO_MODELS.includes(model);

export function cleanVideoTier(value) {
  return VIDEO_TIERS.some((t) => t.id === value) ? value : DEFAULT_VIDEO_TIER;
}

/** The tier saved on a project (visual_identity.video_tier), Standard if unset. */
export function projectVideoTier(project) {
  return cleanVideoTier(project?.visual_identity?.video_tier);
}

export function videoModelForTier(tier) {
  return VIDEO_TIERS.find((t) => t.id === cleanVideoTier(tier)).model;
}

/** Every tier model makes 4-12 s clips here (the Director plans 4-10 s shots). */
export const clipSeconds = (seconds) => Math.min(12, Math.max(4, Math.ceil(Number(seconds) || 5)));

const ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
// Silent shots on a model that always makes sound: no invented speech or music.
const QUIET_SOUND = 'Sound: natural ambient room sound only. Nobody speaks, no music.';
// Episodes: score is added in the edit, so the take has no music to react to.
export const NO_MUSIC_RULE = 'There is no music in this scene: nobody dances, sways or moves to a beat; movement is driven only by the story.';

/**
 * The provider payload for animating a still with a tier model.
 * `spoken` is the dialogue prompt line ('' for a silent shot); it goes last
 * and is never cut by the length cap. The human-realism rule, the safety
 * line (`safety`) and any remake fix (`fix`) are protected the same way.
 */
export function tierVideoPayload(model, { prompt, image, duration, resolution, aspectRatio, spoken = '', episode = false, fix = '', safety = '' }) {
  const sound = spoken || (model === STANDARD_VIDEO_MODEL ? QUIET_SOUND : '');
  // Human realism (and any remake fix) is part of the protected tail, so a
  // long scene description can never push it out of the prompt.
  const tail = [fix, HUMAN_MOTION_RULE, fix ? '' : SHOT_LIFE_RULE, fix ? '' : episode ? '' : ARTIST_ENERGY_RULE, safety, episode ? NO_MUSIC_RULE : '', sound].filter(Boolean).join(' ');
  const body = String(prompt || '').slice(0, Math.max(0, 1990 - tail.length));
  const text = (tail ? `${body} ${tail}` : body).slice(0, 2000);
  const aspect = ASPECTS.includes(aspectRatio) ? aspectRatio : '16:9';
  const seconds = clipSeconds(duration);
  if (model === STANDARD_VIDEO_MODEL) {
    return {
      prompt: text,
      first_frame_url: image,
      duration: seconds,
      resolution: resolution === '1080p' ? '1080p' : '720p',
      aspect_ratio: aspect === '9:16' ? '9:16' : aspect === '16:9' ? '16:9' : 'auto',
    };
  }
  if (model === PREMIUM_VIDEO_MODEL) {
    return {
      prompt: text,
      image_url: image,
      duration: seconds,
      resolution: resolution === '1080p' ? '1080p' : '720p',
      generate_audio: Boolean(spoken),
    };
  }
  return {
    prompt: text,
    image_url: image,
    duration: seconds,
    resolution: resolution === '720p' ? '720p' : '1080p',
    aspect_ratio: aspect,
    generate_audio: Boolean(spoken),
    camera_fixed: false,
  };
}
