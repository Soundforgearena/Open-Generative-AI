// Makes every Director plan one the Studio can actually generate.
//
// Each planned scene becomes one video shot, and the video models take one
// continuous shot of at most 10 seconds. A plan with 12- or 20-second scenes
// used to be saved as-is: "Generate all" then skipped those scenes and a
// single generate silently cut them to 10 seconds. The model also returned
// out-of-range intensities and, at times, more scenes than the brief allows.
// This pass runs on the server for every plan, both when the Director
// returns it and when a project is created from it.

import { EMOTION_KEYS } from './emotion.js';
import { cleanDialogue } from '../studio/studio-model.js';

export const SHOT_MIN_SECONDS = 4; // the still-to-video model makes 4-12 s clips
export const SHOT_MAX_SECONDS = 10;
export const SHOT_DEFAULT_SECONDS = 5;
export const PLAN_MAX_SCENES = 12;

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const list = (value, max, each) =>
  (Array.isArray(value) ? value : []).map((v) => text(v, each)).filter(Boolean).slice(0, max);

export function shotSeconds(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return SHOT_DEFAULT_SECONDS;
  return Math.min(SHOT_MAX_SECONDS, Math.max(SHOT_MIN_SECONDS, n));
}

export function sceneIntensity(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return 6;
  return Math.min(10, Math.max(1, n));
}

function normalizeScene(scene, index) {
  const s = scene && typeof scene === 'object' ? scene : {};
  const emotion = EMOTION_KEYS.includes(s.emotion) ? s.emotion : null;
  return {
    title: text(s.title, 200) || `Scene ${index + 1}`,
    purpose: text(s.purpose, 2000),
    ...(emotion ? { emotion } : {}),
    intensity: sceneIntensity(s.intensity),
    viewer_feeling: text(s.viewer_feeling, 300),
    duration_seconds: shotSeconds(s.duration_seconds),
    shot_direction: text(s.shot_direction, 2000),
    prompt: text(s.prompt, 2400),
    dialogue: cleanDialogue(s.dialogue).trim(),
  };
}

/** Returns a cleaned copy of a Director plan, or null when it is not a plan. */
export function normalizeDirectorPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return null;
  const visual = plan.visual_identity && typeof plan.visual_identity === 'object' ? plan.visual_identity : {};
  const arc = plan.emotional_arc && typeof plan.emotional_arc === 'object' ? plan.emotional_arc : {};
  const scenes = (Array.isArray(plan.scenes) ? plan.scenes : [])
    .slice(0, PLAN_MAX_SCENES)
    .map(normalizeScene)
    .filter((s) => s.prompt || s.purpose || s.shot_direction);
  return {
    ...plan,
    creative_title: text(plan.creative_title, 200),
    logline: text(plan.logline, 600),
    visual_identity: {
      palette: list(visual.palette, 8, 40),
      lighting: text(visual.lighting, 600),
      camera_language: text(visual.camera_language, 600),
    },
    characters: list(plan.characters, 12, 400),
    locations: list(plan.locations, 12, 400),
    outfits: list(plan.outfits, 12, 400),
    scenes,
    emotional_arc: {
      audience_feeling: text(arc.audience_feeling, 400),
      journey: text(arc.journey, 1200),
    },
  };
}

// Added to the Director's plan brief so the plan fits how shots are made.
export const SHOT_CRAFT_BRIEF =
  `Every scene is filmed as ONE continuous camera shot of ${SHOT_MIN_SECONDS} to ${SHOT_MAX_SECONDS} seconds ` +
  `(duration_seconds; ${SHOT_DEFAULT_SECONDS} is typical, longer only for slow, held moments). ` +
  'If a moment needs more time, split it into several scenes with different framings instead of one long scene. ' +
  'Each shot is rendered on its own with no memory of the others, so every scene prompt must stand alone: ' +
  'name who is on screen and restate the same short physical description and outfit for each recurring character, ' +
  'word for word, plus the location, time of day and light, so faces, wardrobe and places stay consistent across shots. ' +
  'Write each prompt as subject, action, setting, then camera: one clear action the shot can show in its duration, ' +
  'and one camera move (push in, pull back reveal, 360 orbit, drone reveal, crane up, tracking, handheld or locked off). ' +
  'Direct the coverage like a feature film: open each new location with a wide or drone reveal that shows the whole place, then come in closer; ' +
  'a close-up is the payoff of an emotional beat, never the default, and is almost always a slow push-in; after a close-up, cut back out with a pull back reveal or orbit so the viewer sees where we are. ' +
  'In every shot someone is physically doing something (walking, turning, reaching, looking up, stepping into light): never a still face with nothing happening. ' +
  'Make people read as real humans, not AI: in every prompt give the on-screen person one small natural behaviour that fits the feeling ' +
  '(a breath before speaking, a blink and glance away, shifting weight, adjusting a sleeve, a half-smile that fades) and show how the place touches them ' +
  '(wind in hair, rain on a jacket, warm lamp light on the face). Video models break on complex body action, so keep each shot to one simple, physically plausible action: ' +
  'avoid fights, fast running, tumbling, intricate hand work (typing, pouring, playing an instrument close up), hugging or kissing, and crowds of faces close to camera; ' +
  'show those through reactions, cut-aways or a wider frame instead. Keep hands relaxed or out of frame in close-ups. ' +
  'Vary shot size from scene to scene (wide, medium, close-up) and cut on motion or emotion so the sequence edits together. ' +
  'Never name or depict real, identifiable people (actors, musicians, athletes, public figures) or a character tied to the actor who played them: ' +
  'if the brief asks for one, invent an original character with a new name who keeps the same role, archetype, wardrobe style and attitude.';

// Episodes play as one unbroken flow: each scene's first frame is the exact
// last frame of the scene before it (lib/continuity/handoff.js), and creators
// post scenes and episodes one by one, so each must pick up where the last stopped.
export const EPISODE_FLOW_BRIEF =
  'The episode plays as ONE continuous flow with no jump cuts: every scene begins on the exact frame the previous scene ended on ' +
  '(same place, same people in the same positions and clothes, same light, same camera position), and its action carries straight on from there. ' +
  'So write each scene prompt to start from where the previous one left off (for example "Still at the bus stop, Maya lowers the phone and...") ' +
  'and end on a clear final moment the next scene can pick up (who is where, facing which way, doing what). ' +
  'Change shot size by moving the camera inside the shot (push in, pull back reveal, orbit, crane, tracking with a character), never by cutting. ' +
  'To change location, travel on camera: a character walks through a door, gets into a car, turns a corner, and the camera follows, so the next scene begins in the new place. ' +
  'Keep each scene a complete beat that still makes sense posted on its own, while flowing seamlessly into the next one.';

export const SERIES_FLOW_BRIEF =
  'Scene 1 of this episode begins on the exact final frame of the previous episode\'s last scene (given in the series context as PREVIOUS EPISODE ENDS ON): ' +
  'same place, same people in the same positions, carrying straight on from that moment.';
