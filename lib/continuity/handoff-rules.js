// Pure rules for seamless episodes (see handoff.js). No Node APIs, so the
// Studio can use them in the browser too.
import { parseShotDirection } from '../studio/studio-model.js';

export const HANDOFF_PREFIX = 'handoff-';

// Told to the video model on every take that starts from a hand-off frame.
export const CONTINUE_RULE =
  'One continuous shot: the first frame is the exact last moment of the previous shot. ' +
  'Carry the action on from it without a cut, fade or change of place at the start, keeping the same people, ' +
  'clothes, positions, light and camera position as it begins, then play out this scene.';

/** Does this scene pick up where the last one ended? (default: yes) */
export function flowsOn(shotDirection) {
  return parseShotDirection(shotDirection).flow !== 'cut';
}

export const handoffName = (versionId) => `${HANDOFF_PREFIX}${versionId}`;

/** Is this still a hand-off frame (from any take)? */
export function isHandoff(url) {
  return typeof url === 'string' && new RegExp(`/${HANDOFF_PREFIX}[A-Za-z0-9_-]+\\.jpg(?:$|\\?)`).test(url);
}

/** Is this still the hand-off frame of exactly this take? */
export function isHandoffFor(url, versionId) {
  return Boolean(versionId) && typeof url === 'string' && url.includes(`/${handoffName(versionId)}.jpg`);
}

/** The take the finished video uses for a scene: its newest finished take. */
export function chosenTake(versions, sceneId) {
  return (versions || [])
    .filter((v) => v.scene_id === sceneId && v.output_url && (!v.status || v.status === 'completed'))
    .sort((a, b) => Number(b.version) - Number(a.version))[0] || null;
}

/** The scene just before this one in the episode (by position), or null. */
export function sceneBefore(scenes, scene) {
  const pos = Number(scene?.position);
  return (scenes || [])
    .filter((s) => s.id !== scene?.id && Number(s.position) < pos)
    .sort((a, b) => Number(b.position) - Number(a.position))[0] || null;
}

/**
 * Client-side check: this scene continues from the scene before it, but its
 * picture is not that scene's current hand-off frame (the scene before was
 * remade, or this picture was made before it had a take).
 */
export function handoffStale(scene, previous) {
  if (!scene || !previous || !flowsOn(scene.shot_direction) || !scene.keyframe_url) return false;
  const take = chosenTake((previous.versions || []).map((v) => ({ ...v, scene_id: previous.id })), previous.id);
  if (!take) return false;
  return !isHandoffFor(scene.keyframe_url, take.id);
}
