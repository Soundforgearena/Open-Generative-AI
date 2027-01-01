// Render style of a project's pictures and takes. Every project is live
// action (photoreal) unless its visual_identity.render_style is 'animated',
// which only Maestro sets when it hands a show to the Studio. Animated
// projects get animation prompts and checks instead of the live-action ones,
// so the models are never told to make "real people with pores" for a
// cartoon, and a good cartoon frame is not rejected for not looking real.

export const RENDER_STYLES = ['live_action', 'animated'];

export function isAnimated(visualIdentity) {
  return visualIdentity?.render_style === 'animated';
}

// The animated look is modern Japanese TV anime (owner's reference,
// 2026-12-20): crisp line art and cel shading on lush hand-painted
// backgrounds, cinematic angles, dynamic action with energy effects. The
// style only: never a copy of an existing show's characters.

/** Opening line of a still for an animated show. */
export const ANIMATED_STILL_LEAD = 'Frame from a high-end Japanese anime series (theatrical-quality TV anime), the first frame of this shot:';

/** Opening lines of a still made from the show's character reference. */
export const ANIMATED_CAST_LEAD = [
  'Frame from a high-end Japanese anime series, the first frame of a new shot in the same show as the reference image (an earlier frame of the show or its character design).',
  'Every character from the reference who appears in this shot keeps exactly the same design: face, proportions, skin colour, hair, outfit and colours, drawn in the show\'s anime style.',
  'Do not copy the reference layout: no labels, no plain background, no turnaround poses, no row of characters; show only the people the description names, acting in the place it describes.',
].join(' ');

/** How an animated still should look (replaces the live-action still rule). */
export const ANIMATED_STILL_RULE = [
  'Modern anime art: crisp clean line art, cel shading with sharp two-tone shadows and soft highlights, realistic adult proportions,',
  'detailed expressive anime eyes, detailed hair, five-fingered hands; a lush, richly detailed hand-painted background with depth and atmospheric light',
  '(sunbeams, haze, dappled shade), cinematic composition with dynamic camera angles; each character in a clear pose that reads in silhouette, weight on one side, never stiff or mirrored. Original characters only. No on-screen icons, buttons, logos, watermarks or app interface. Stays 2D anime: never live action, photo or 3D render.',
].join(' ');

/**
 * Animating a still of an animated show (replaces the live-action motion rule).
 * Weight, wind-up, arcs, follow-through and holds are adapted from Animation
 * Principles by Dylan Tarre, MIT (see THIRD_PARTY_NOTICES.md).
 */
export const ANIMATED_MOTION_RULE = [
  'Professional anime animation: eyes lead, then head, then body; each action winds up, moves in a clear arc and settles into a held pose, hair and clothes arriving last.',
  'Real weight: knees bend on takeoff and landing. Fast moves contrast with holds. Expressive faces, blinks, mouths moving with the spoken line, five-fingered hands;',
  'speed lines and energy effects only in action moments. Character designs, line style and colours stay identical to the first frame.',
  'No morphing, flicker, extra limbs or sliding feet; never turns into live action or 3D.',
].join(' ');

/** Still check for an animated frame (replaces the live-action check). */
export const ANIMATED_STILL_CHECK = 'This is a generated frame from a 2D anime series; it should look like professional anime, not live action. ';

export const ANIMATED_STILL_MALFORMED = 'malformed: any distorted, melted or extra facial features, warped or mismatched eyes, extra/missing fingers on visible hands, extra or merged limbs, bodies fused together, or a frame that turned into a photo or 3D render instead of 2D anime.';

/** Take check for an animated show (replaces the live-action brief). */
export const ANIMATED_TAKE_BRIEF = 'These are the start, middle and end frames of one shot from a 2D anime series. ' +
  'broken: true ONLY for clear, severe defects a viewer would notice at once: a melted, smeared or warped face; a character whose design clearly changes between frames; ' +
  'extra, missing or fused limbs or bodies; mangled hands with wrong finger counts in the foreground; the shot turning into live action or 3D. ' +
  'Stylised anime, flat colour, speed lines, energy effects, motion smears and characters turning away are NOT broken. ' +
  'reason: one short sentence naming the defect, or empty.';

// Kling Avatar (one-step performance) on an animated Maestro scene: the
// character talks to its recorded line. Short: the avatar model rejects long text.
export const ANIMATED_SPEAK_PROMPT = 'Anime character talks, mouth matching the voice; eyes lead, then head, clear gestures that settle. Same character design.';
