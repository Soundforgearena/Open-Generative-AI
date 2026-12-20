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

/** Opening line of a still for an animated show. */
export const ANIMATED_STILL_LEAD = 'Frame from a high-end 2D animated series (feature-quality TV animation), the first frame of this shot:';

/** Opening lines of a still made from the show's character sheet. */
export const ANIMATED_CAST_LEAD = [
  'Frame from a high-end 2D animated series, the first frame of a new shot in the same show as the reference image (the show\'s character sheet or an earlier frame).',
  'Every character from the reference who appears in this shot keeps exactly the same design: face, proportions, skin colour, hair, outfit, colours and line style.',
  'Do not copy the reference layout: no labels, no plain background, no turnaround poses, no row of characters; show only the people the description names, acting in the place it describes.',
].join(' ');

/** How an animated still should look (replaces the live-action still rule). */
export const ANIMATED_STILL_RULE = [
  'Clean, confident line art and cel shading with soft secondary shadows, appealing expressive faces, five-fingered hands,',
  'a fully painted background with depth and atmosphere, cinematic composition and lighting. Stays 2D animation: never live action, photo or 3D render.',
].join(' ');

/** Animating a still of an animated show (replaces the live-action motion rule). */
export const ANIMATED_MOTION_RULE = [
  'Professional 2D character animation: clear readable poses, natural timing with anticipation and follow-through, expressive faces,',
  'blinks and breathing, mouths moving with the spoken line, five-fingered hands, feet that plant on the ground.',
  'Character designs, line style and colours stay identical to the first frame. No morphing, flicker, extra limbs or sliding feet; never turns into live action or 3D.',
].join(' ');

/** Still check for an animated frame (replaces the live-action check). */
export const ANIMATED_STILL_CHECK = 'This is a generated frame from a 2D animated series; it should look like professional animation, not live action. ';

export const ANIMATED_STILL_MALFORMED = 'malformed: any distorted, melted or extra facial features, warped or mismatched eyes, extra/missing fingers on visible hands, extra or merged limbs, bodies fused together, or a frame that turned into a photo or 3D render instead of 2D animation.';

/** Take check for an animated show (replaces the live-action brief). */
export const ANIMATED_TAKE_BRIEF = 'These are the start, middle and end frames of one shot from a 2D animated series. ' +
  'broken: true ONLY for clear, severe defects a viewer would notice at once: a melted, smeared or warped face; a character whose design clearly changes between frames; ' +
  'extra, missing or fused limbs or bodies; mangled hands with wrong finger counts in the foreground; the shot turning into live action or 3D. ' +
  'Stylised animation, simple shading, flat colour, motion smears and characters turning away are NOT broken. ' +
  'reason: one short sentence naming the defect, or empty.';

// Kling Avatar (one-step performance) on an animated Maestro scene: the
// character talks to its recorded line. Short: the avatar model rejects long text.
export const ANIMATED_SPEAK_PROMPT = 'Cartoon character talks expressively, mouth matching the voice, natural gestures. Same character design.';
