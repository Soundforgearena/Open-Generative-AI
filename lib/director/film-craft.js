// Film-directing and character-animation craft for the AI Director.
//
// Directing rules adapted from Visual Skills by Serge Shima, CC BY 4.0
// (https://github.com/smixs/visual-skills). Animation rules adapted from
// Animation Principles by Dylan Tarre, MIT
// (https://github.com/dylantarre/animation-principles).
// Keep this credit; full notices are in THIRD_PARTY_NOTICES.md.
//
// Changed to fit how CineXVideo makes video:
// - The source cuts several shots inside one clip. Here one scene is one
//   continuous shot, and episodes flow on from the last frame.
// - The source keeps the camera still unless something changed. The owner
//   wants moving, revealing cameras, so the move stays and must show something.
// - The source asks for a sound in every shot. Most takes are silent or carry
//   the song, so the third detail is something we can see.
// - Dance stays with lib/music/dance-library.js and beat-dance.js.

/**
 * Scene text that always survives into the video model: the live-action and
 * animation rules, safety line and camera share its 2000-character limit.
 */
export const SHOT_PROMPT_TARGET_CHARS = 650;

/** Every planned scene, episodes and music videos. */
export const DIRECTING_BRIEF =
  'Direct every scene with intent. Know what the person wants in this moment and what stands in the way, and stage it so we see it without words: ' +
  'who stands over whom, who holds the doorway, who turns away, how much empty space surrounds them. ' +
  'Every shot changes the emotion, moves the story forward or raises the pressure; cut any shot that only looks nice, and never let two neighbouring shots do the same job. ' +
  'Build each prompt from three things a camera can see: one physical fact of the place that carries the feeling (rain on the glass, a flickering tube light, breath in cold air), ' +
  'one or two small body cues instead of a named emotion (not "she is afraid" but "her jaw locks and she stops breathing for a beat"), and one object or image that returns through the piece and means more each time. ' +
  'Show the consequence of an action, not only the action: the door swings and papers lift, the step splashes, the coat settles. ' +
  'The camera move reveals or answers something (a decision, an arrival, what they just saw): say what it ends on. ' +
  'Finish each shot on a clear final image. Name one peak for the whole piece, and put a held, quiet moment just before it so it lands. ' +
  `Keep each scene prompt under ${SHOT_PROMPT_TARGET_CHARS} characters with the person and action first, because the video model ignores what comes late. ` +
  'Use plain physical words; never filler such as cinematic, epic, stunning, masterpiece, dynamic camera or beautiful lighting.';

/** Added to the music-video treatment and the slot-by-slot takeover. */
export const MUSIC_VIDEO_CRAFT_BRIEF =
  'Choose one visual motif from the lyrics (an object, a gesture, a reflection) and bring it back changed in each chorus, so its last appearance pays off. ' +
  'Every shot changes the emotion, moves the story forward or raises the pressure; neighbouring shots never do the same job. ' +
  'Write what a camera sees: one physical fact of the place that carries the feeling and one small body cue instead of a named emotion ' +
  '(not "the artist is heartbroken" but "the artist turns the ring over, eyes down"). ' +
  'Hold one quiet, still image just before the biggest chorus so the lift hits harder. ' +
  'Use plain physical words, never filler such as cinematic, epic or stunning.';

/** Animated shows: wins over the live-action advice in the other briefs. */
export const ANIMATION_DIRECTING_BRIEF =
  'This is an animated show, so the people are drawn characters: wherever the notes above ask for real people, skin or live-action looks, give the same truth through animation acting instead. ' +
  'Write each action in three beats: the preparation (eyes go first, then the head, weight sinks or pulls back), the action itself in one clear curved path, then the settle (hair and clothes arrive last, a small recovery, a held pose). ' +
  'Every key pose reads in silhouette, with a clear line through the body and no mirrored arms or legs. ' +
  'Show weight: knees bend before a jump and on landing, heavy characters start and stop slowly, light ones snap. ' +
  'The thought shows on the face before the body moves. Add at most one small secondary action that supports the main one, never competes with it. ' +
  'Push poses and expressions a step past real life, further for comedy, while faces and proportions stay on model. ' +
  'Contrast fast moves with held poses; never let everything drift at one speed.';

/** One-field help in the Studio: the prompt of a single shot. */
export const SHOT_PROMPT_BRIEF =
  `Put the person and one clear action first and stay under ${SHOT_PROMPT_TARGET_CHARS} characters. ` +
  'Include one physical fact of the place that carries the feeling, one or two small body cues instead of a named emotion, and the image the shot ends on. ' +
  'One camera move that reveals something. Plain physical words, no filler such as cinematic, epic or stunning.';

const SHOT_FIELDS = new Set(['scene', 'videoPrompt']);

/** Extra craft notes for writing help on one field ('' when none apply). */
export function fieldCraft(fieldType, { animated = false } = {}) {
  if (!SHOT_FIELDS.has(fieldType)) return '';
  return animated ? `${SHOT_PROMPT_BRIEF} ${ANIMATION_DIRECTING_BRIEF}` : SHOT_PROMPT_BRIEF;
}
