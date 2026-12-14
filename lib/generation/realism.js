// Human realism rules shared by every still and every animated take.
//
// Image-to-video models move people convincingly only when told what a real
// body does between big actions: eyes blink, chests breathe, weight settles
// from foot to foot, hands rest instead of fidgeting. Left alone they freeze
// faces into masks, slide feet, sprout fingers and drift the face away from
// the first frame. These lines are short on purpose: they sit in the
// protected tail of the motion prompt, which is never cut by the length cap.

/** Animating a still: how real people move, and what must never happen. */
export const HUMAN_MOTION_RULE = [
  'Real human acting: natural blinks, visible breathing, small changing micro-expressions, eyes that focus and glance,',
  'subtle weight shifts, five-fingered hands, feet that land with real weight, walking heel to toe with real weight.',
  'Faces, hair and outfits stay identical to the first frame.',
  'No morphing faces, extra limbs, sliding feet, mannequin stillness, robotic or sped-up motion, or flicker.',
].join(' ');

/**
 * Music videos: artists perform like artists. Without this, the realism rule
 * alone gave careful, motionless people who looked like it was their first
 * time on camera.
 */
export const ARTIST_ENERGY_RULE = [
  'Music-video energy: everyone moves like a seasoned performer with confidence and swagger,',
  'head nods and shoulder bounces on the beat, expressive hand gestures, sharp dance moves that hit the rhythm, a strut in every step.',
  'Nobody stands still, stiff or unsure.',
].join(' ');

/**
 * Every tier take, both lanes: the camera really performs its move and the
 * people keep acting through the whole shot, so no take is a frozen face.
 */
export const SHOT_LIFE_RULE = [
  'Cinematic camera: the camera performs the move described for the whole shot, showing the place around the people, not only a face,',
  'and the people keep doing their action from the first frame to the last. Never a frozen face or a still frame.',
].join(' ');

/** Stills: a caught moment of real people, not a posed render. */
export const HUMAN_STILL_RULE = [
  'People look like real actors caught mid-moment: candid, natural asymmetry in face and pose,',
  'weight on one leg, relaxed hands with five fingers, eyes focused on something in the scene, real skin with pores and fine lines,',
  'clothing with real folds and wear, light falling on them the same way as on the setting.',
].join(' ');

/** Added when an animated take or still is remade after a failed check. */
export const REMAKE_FIX = 'IMPORTANT: the last attempt looked artificial. Keep motion small, slow and natural, faces identical to the first frame, hands simple and still.';
