import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildProviderPrompt, cameraFromText, parseShotDirection } from '../lib/studio/studio-model.js';
import { sceneRows } from '../lib/director/plan-rows.js';

test("the Director's written camera wins over the feeling's default", () => {
  assert.deepEqual(cameraFromText('Locked-off 40mm medium shot across the booth.'), { shot: 'Medium Shot', movement: 'Static', lens: '40mm (anamorphic)' });
  assert.deepEqual(cameraFromText('Slow 85mm push into a centered profile close-up, mouth visible.'), { shot: 'Close-Up', movement: 'Slow Push In', lens: '85mm (portrait)' });
  assert.equal(cameraFromText('Handheld medium close-up, eye level').shot, 'Medium Close-Up');
  assert.deepEqual(cameraFromText(''), {});
  const [row] = sceneRows({ scenes: [{ title: 'Diner', emotion: 'release', intensity: 3, prompt: 'Maya in a booth.', shot_direction: 'Locked-off 40mm medium shot across the booth.', dialogue: '' }] }, 'p', 'episode');
  const c = parseShotDirection(row.shot_direction);
  assert.equal(c.shot, 'Medium Shot');
  assert.equal(c.movement, 'Static');
  assert.equal(c.angle, 'Low Angle', 'what the text does not name keeps the feeling default');
});

test('episodes get the feeling but never the music-video gestures, crowd or party light', () => {
  const controls = { emotion: 'release', intensity: 3 };
  const ep = buildProviderPrompt({ prompt: 'Maya alone in a booth.', controls, episode: true });
  assert.doesNotMatch(ep, /confetti|everyone together|arms opening|string lights|sway/);
  assert.match(ep, /The audience should feel catharsis/);
  const mv = buildProviderPrompt({ prompt: 'The crowd.', controls });
  assert.match(mv, /confetti/);
  assert.match(readFileSync(new URL('../components/studio/Studio.js', import.meta.url), 'utf8'), /episode: project\?\.lane !== 'music_video'/);
});
