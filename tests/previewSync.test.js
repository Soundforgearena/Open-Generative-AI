import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sceneSeconds, timelineOffsets } from '../lib/studio/studio-model.js';

test('scenes timed to the song play exactly their slice, so the preview never drifts', () => {
  const scenes = [
    { id: 'a', start_ms: 0, end_ms: 5840, duration_seconds: 6 },
    { id: 'b', start_ms: 5840, end_ms: 14420, duration_seconds: 9 },
    { id: 'c', start_ms: 104623, end_ms: 113040, duration_seconds: 9 },
  ];
  assert.equal(sceneSeconds(scenes[1]), 8.58);
  const o = timelineOffsets(scenes);
  assert.equal(o[1].start, 5.84);
  assert.equal(o[2].start, 104.623);
  assert.equal(o[2].end, 113.04);
});

test('scenes without song timing keep their own length', () => {
  const o = timelineOffsets([{ id: 'a', start_ms: null, duration_seconds: 5 }, { id: 'b', duration_seconds: 8 }]);
  assert.deepEqual(o.map((x) => [x.start, x.end]), [[0, 5], [5, 13]]);
});

test('a sung scene always goes to the singing model once its picture is approved', () => {
  const studio = readFileSync(new URL('../components/studio/Studio.js', import.meta.url), 'utf8');
  assert.match(studio, /payloadFor\(\{ \.\.\.s, keyframe_approved: true \}, \{ twoStep: run\.step === 'fallback' \}\)/);
  const gen = readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.match(gen, /useKeyframe = Boolean\(peek\?\.lip_sync && peek\.start_ms !== null && peek\.keyframe_url && peek\.keyframe_approved === true\)/);
});

test('Watch plays the whole edited film, made free from the existing takes', () => {
  const studio = readFileSync(new URL('../components/studio/Studio.js', import.meta.url), 'utf8');
  assert.match(studio, /onClick=\{\(\) => watchFull\(\)\}/);
  // Rebuild: lock every scene to its newest take, then render a fresh cut.
  assert.match(studio, /if \(await lockAll\(\)\) watchFull\(\{ fresh: true \}\)/);
  assert.match(studio, /renderFinishedVideoFile\(project\.id, \{\s*clean: false,/);
});
