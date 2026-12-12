import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cleanDialogue, dialoguePrompt, parseShotDirection, serializeShotDirection, DIALOGUE_MAX } from '../lib/studio/studio-model.js';
import { providerCostCents, speaksDialogue } from '../lib/billing/provider-pricing.js';
import { remainingFallbacks } from '../lib/generation/failover.js';
import { estimateProduction } from '../lib/director/production-estimate.js';
import { normalizeDirectorPlan } from '../lib/director/plan-normalize.js';

const SEEDANCE = 'seedance-v1.5-pro-i2v-fast';

test('a scene line survives saving and typing, without quote marks', () => {
  const saved = parseShotDirection(serializeShotDirection({ dialogue: 'You "knew" the whole time ' }));
  assert.equal(saved.dialogue, 'You knew the whole time ');
  assert.equal(cleanDialogue('x'.repeat(500)).length, DIALOGUE_MAX);
  assert.equal(parseShotDirection('old plain notes').dialogue, '');
});

test('the video prompt quotes the line and asks for lip sync, voice only', () => {
  const p = dialoguePrompt({ dialogue: 'Open the door. ', emotion: 'dread', intensity: 8 });
  assert.match(p, /lips in sync: "Open the door\."/);
  assert.match(p, /no music/);
  assert.equal(dialoguePrompt({ dialogue: '   ' }), '');
});

test('a speaking take is priced with sound (twice the silent Seedance rate)', () => {
  const base = { model: SEEDANCE, operation: 'video', durationSeconds: 5, resolution: '720p', ruleCostCents: 13 };
  assert.equal(providerCostCents(base), 13);
  assert.equal(providerCostCents({ ...base, audio: true }), 26);
  assert.equal(speaksDialogue(SEEDANCE), true);
  assert.equal(speaksDialogue('kling-v2.1-standard-i2v'), false);
});

test('a speaking take never fails over to a silent model', () => {
  assert.ok(remainingFallbacks({ primary_model: SEEDANCE, input: { generate_audio: false } }).length > 0);
  assert.equal(remainingFallbacks({ primary_model: SEEDANCE, input: { generate_audio: true } }).length, 0);
  assert.equal(remainingFallbacks({ primary_model: SEEDANCE, original_input: { generate_audio: true }, input: {} }).length, 0);
});

test('the Director estimate prices speaking scenes with sound', async () => {
  const prices = { still: 7, video: 46, video_sound: 89 };
  const est = await estimateProduction([{ duration_seconds: 5, dialogue: 'Run.' }, { duration_seconds: 5, dialogue: '' }], async (kind) => prices[kind]);
  assert.equal(est.video_credits, 89 + 46);
  assert.equal(est.speaking_scenes, 1);
});

test('Director plans keep each scene line', () => {
  const plan = normalizeDirectorPlan({ scenes: [{ prompt: 'A woman at a door', dialogue: '  "Who sent you?"  ' }] });
  assert.equal(plan.scenes[0].dialogue, 'Who sent you?');
});

test('the generate route sends, prices and moderates the same stored line', async () => {
  const src = await readFile(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.match(src, /dialoguePrompt\(parseShotDirection\(speechScene\.shot_direction\)\)/);
  assert.match(src, /audio: Boolean\(spoken\)/);
  assert.match(src, /generate_audio: Boolean\(spoken\)/);
  assert.match(src, /const promptText = `\$\{typeof input\?\.prompt === 'string' \? input\.prompt : ''\}\$\{spoken \?/);
  const projects = await readFile(new URL('../app/api/projects/route.js', import.meta.url), 'utf8');
  assert.match(projects, /dialogue: lane === 'music_video' \? '' : scene\.dialogue/);
});
