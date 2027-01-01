// "Lock in scenes": every scene in the timeline has its take chosen for the
// finished video, and the Studio shows the creator that it is.
//
// A scene is locked when the take the finished video will use (chooseTakes)
// is the scene's approved take and the scene status is 'approved'. The cut
// fingerprint names exactly which takes are in the video, so Watch and
// Download know when the saved Final cut is out of date.

import { chooseTakes } from './choose-takes.js';
import { cutFingerprint } from '../storage/final-cut.js';

export function lockState(scenes = [], versions = [], { lyrics = null } = {}) {
  const completed = versions.filter((v) => v.status === 'completed' && v.output_url);
  const { takes, missing } = chooseTakes(scenes, completed);
  const unlocked = takes.filter((take) => {
    const scene = scenes.find((s) => s.id === take.scene_id);
    const v = completed.find((x) => x.id === take.version_id);
    return !(scene?.status === 'approved' && v?.approved);
  });
  return {
    takes,
    missing,
    unlocked: unlocked.map((t) => t.scene_id),
    locked: scenes.length > 0 && missing.length === 0 && unlocked.length === 0,
    cut: missing.length ? null : cutFingerprint(takes, lyrics),
  };
}
