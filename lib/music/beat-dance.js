// Beat-synced dance shots, made automatically from the song: no uploads.
// The approved still (the scene's first frame) plus the scene's exact slice
// of the song go to Seedance 2 Omni Reference (Fast), which times the moves
// to the audio. The measured tempo is written into the direction too, so
// steps, bounces and claps land on the beat.

import { REALISM } from './lyrics.js';
import { SAFETY_RULE } from './likeness.js';
import { choreographyLines } from './dance-style.js';
import { isFreestyle } from './dance-library.js';

export const BEAT_DANCE_MODEL = 'seedance-2-omni-reference-no-video-fast';
export const BEAT_DANCE_MIN_WINDOW_MS = 3_000; // shorter shots use ordinary motion
export const BEAT_DANCE_MIN_SECONDS = 4; // provider minimum
export const BEAT_DANCE_MAX_SECONDS = 15; // provider maximum (and audio cap)
// 'steps forward' or 'moves toward' is blocking, not dancing.
/**
 * How real bodies dance (owner 2026-12-20: "I need to think of it as humans
 * dancing"). Video models make dance look fake in the same few ways: feet
 * that skate or float, no weight going into the floor, limbs that stretch or
 * swap, sped-up motion, too many moves crammed in, dancers cloned in perfect
 * robotic sync, and a busy camera that crops the feet. Each line answers one.
 */
export const DANCE_BODY_RULE = [
  'Real human dancing: every move starts from the floor. Weight shifts from foot to foot, the knees bend to absorb each step and landing, the hips and chest follow the feet, and the arms follow through after a hit instead of stopping dead.',
  'Real speed: moves happen at the natural speed of a person dancing to this tempo, never sped up, never in slow motion, with a breath between phrases.',
  'Real people: each dancer has their own body and a slightly different feel and timing, they breathe, glance at each other and react, clothes and hair swing and settle with the body.',
  'Full bodies stay in frame from head to feet, feet visible on the floor; the camera holds steady or moves slowly so every limb stays sharp. A small crew of 3 to 5 dancers unless the scene says otherwise.',
  'Bodies keep their exact shape all shot: two arms, two legs, the same face and outfit on every dancer, no one appearing, vanishing or merging.',
].join(' ');

/** Moves that make AI dance read as corny. */
export const DANCE_CRINGE_RULE = 'Never: clapping overhead, fist pumps, raise-the-roof, jazz hands, the sprinkler, cheerleader arms, aerobics or tutorial-style moves, waving at the camera, cheesy smiles, moves from unrelated styles mixed together.';
const DANCE_RE = /\bdanc|\bgroov|\bdance moves\b|\bfootwork|\bclap(s|ping)? (along|to)|\bbounc(es|ing) to|\bwhine|\bwine\b|\bskank|\bshuffl|\btwerk|\bdance ?floor|\bcarnival|\bon the beat\b|\bhands clapping\b/i;

/** A non-sung scene whose direction is about dancing. */
export function isDanceScene(scene) {
  if (!scene || scene.lip_sync) return false;
  return DANCE_RE.test(`${scene.prompt || ''} ${scene.purpose || ''} ${scene.title || ''}`);
}

/**
 * Whether a scene is made as a beat-synced dance shot.
 * mode: 'auto' (dance scenes only), 'on' (any non-sung scene), 'off'.
 */
export function beatDanceFor(scene, mode = 'auto', lane = 'music_video') {
  // Episodes: the music is background score, so nobody dances to it.
  if (lane !== 'music_video') return null;
  if (!scene || scene.lip_sync || mode === 'off') return null;
  if (mode !== 'on' && !isDanceScene(scene)) return null;
  const windowMs = scene.start_ms !== null && scene.end_ms !== null && scene.start_ms !== undefined
    ? Number(scene.end_ms) - Number(scene.start_ms)
    : Math.round(Number(scene.duration_seconds || 0) * 1000);
  if (!(windowMs >= BEAT_DANCE_MIN_WINDOW_MS) || windowMs > BEAT_DANCE_MAX_SECONDS * 1000) return null;
  const seconds = Math.min(BEAT_DANCE_MAX_SECONDS, Math.max(BEAT_DANCE_MIN_SECONDS, Math.ceil(windowMs / 1000)));
  return { windowMs, seconds };
}

export function beatAspect(ratio) {
  return { '16:9': '16:9', '21:9': '16:9', '9:16': '9:16', '4:5': '3:4', '1:1': '4:3' }[ratio] || '16:9';
}

/** Direction for the model. @image1 = the approved still, @audio1 = the song slice. */
export function beatDancePrompt({ scenePrompt = '', bpm = null, style = null, seconds = null } = {}) {
  const tempo = bpm ? ` The track is about ${Math.round(bpm)} BPM:` : '';
  const sceneText = String(scenePrompt || '').replace(/\s+/g, ' ');
  const head = [
    '@image1 is the exact opening frame: keep every face, body, outfit and the location exactly as shown.',
    // Choreographed, not "everyone party-dances": one clean phrase by trained
    // dancers, hits on the accents, grooves in between. The old line asked
    // for every step, bounce, hip roll, head nod and clap on the beat plus
    // genuine smiles, which gave grinning, clapping, tutorial-style dancing.
    isFreestyle(style?.style)
      ? `Real street dancers freestyle to @audio1 like a cypher in a professional music video.${tempo} each one rides the groove with control, sharp hits on the accents and the drops, the feet on the beat.`
      : `Professionally choreographed music-video dance to @audio1.${tempo} the dancers are trained and move as one: a clean, controlled phrase with sharp hits on the accents and the drops, a relaxed groove between them, the feet on the beat.`,
    // The track's own style and culture (lib/music/dance-style.js), so the
    // moves are the ones dancers of that genre actually do.
    // A short shot holds two moves, done well: people can't do five in 5 s.
    choreographyLines(style, { maxMoves: Number(seconds) > 0 && Number(seconds) <= 6 ? 2 : 3 }),
    DANCE_BODY_RULE,
    'Cool, focused faces that stay in the moment, not grinning at the camera.',
    DANCE_CRINGE_RULE,
    'Any signs and writing stay exactly as in the first frame: sharp, unchanged and correctly spelled.',
  ].filter(Boolean).join(' ');
  // The scene gets what is left of the provider's limit, so the realism and
  // safety lines at the end are never cut off.
  const tail = `${REALISM} ${SAFETY_RULE}`;
  const room = Math.max(0, PROMPT_LIMIT - head.length - tail.length - 10);
  const scene = sceneText.slice(0, Math.min(2400, room));
  return [head, scene ? `Scene: ${scene}` : '', tail].filter(Boolean).join(' ').slice(0, PROMPT_LIMIT);
}
const PROMPT_LIMIT = 3900;
