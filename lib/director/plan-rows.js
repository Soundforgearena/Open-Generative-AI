// Turns a Director plan into scene and asset rows. Shared by project creation
// and by saving a planned episode into a series.

import { EMOTION_KEYS, cameraFor, emotionNote } from './emotion.js';
import { cameraFromText, serializeShotDirection } from '../studio/studio-model.js';
import { sceneIntensity } from './plan-normalize.js';

export function sceneRows(plan, projectId, lane) {
  return (plan?.scenes || []).slice(0, 60).map((scene, index) => ({
    project_id: projectId,
    position: index + 1,
    title: scene.title || `Scene ${index + 1}`,
    purpose: EMOTION_KEYS.includes(scene.emotion)
      ? `${emotionNote({ emotion: scene.emotion, intensity: sceneIntensity(scene.intensity), why: '' })} ${scene.viewer_feeling ? `${String(scene.viewer_feeling).slice(0, 300)} ` : ''}${scene.purpose || ''}`.trim().slice(0, 5000)
      : scene.purpose || null,
    duration_seconds: Math.min(Math.max(Number(scene.duration_seconds) || 8, 1), 600),
    // The Director's emotional read becomes structured shot settings
    // (feeling, strength and the camera that suits it); its own
    // written direction is kept as notes.
    shot_direction: EMOTION_KEYS.includes(scene.emotion) || (lane !== 'music_video' && String(scene.dialogue || '').trim())
      ? serializeShotDirection({
        ...(EMOTION_KEYS.includes(scene.emotion) ? { ...cameraFor(scene.emotion, { sung: false }), emotion: scene.emotion } : {}),
        // The camera the Director actually wrote wins over the feeling's
        // default (a quiet "locked-off medium shot" used to become an
        // extreme wide crane shot, fighting the scene text).
        ...cameraFromText(scene.shot_direction, scene.prompt),
        intensity: sceneIntensity(scene.intensity),
        // The line the character speaks; the take is then made with sound.
        dialogue: lane === 'music_video' ? '' : scene.dialogue,
        notes: String(scene.shot_direction || '').slice(0, 2000),
        ...(scene.flow === 'cut' || scene.flow === 'continue' ? { flow: scene.flow } : {}),
      })
      : scene.shot_direction || null,
    prompt: scene.prompt || null,
  }));
}

export function assetRows(plan, projectId) {
  return [
    ...(plan?.characters || []).map((name) => ({ kind: 'character', name })),
    ...(plan?.outfits || []).map((name) => ({ kind: 'outfit', name })),
    ...(plan?.locations || []).map((name) => ({ kind: 'location', name })),
  ]
    .filter((asset) => asset.name)
    .slice(0, 60)
    .map((asset) => ({ ...asset, project_id: projectId }));
}
