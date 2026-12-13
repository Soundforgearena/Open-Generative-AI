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
  assert.match(src, /spokenLinePrompt\(speechScene\)/);
  assert.match(src, /audio: Boolean\(spoken\)/);
  assert.match(src, /tierVideoPayload\(model, \{[\s\S]*?\n\s+spoken,\n\s+episode: episodeShot,\n\s+safety: SAFETY_RULE,\n\s+\}\)/);
  assert.match(src, /const promptText = `\$\{typeof input\?\.prompt === 'string' \? input\.prompt : ''\}\$\{spoken \?/);
  const projects = await readFile(new URL('../lib/director/plan-rows.js', import.meta.url), 'utf8');
  assert.match(projects, /dialogue: lane === 'music_video' \? '' : scene\.dialogue/);
});

test('a line written in the shot description is spoken when the Dialogue box is empty', async () => {
  const { quotedSpeech, sceneDialogue } = await import('../lib/studio/studio-model.js');
  assert.equal(quotedSpeech('He smirks and says, "Wrong night."'), 'Wrong night.');
  assert.equal(quotedSpeech('She whispers: “Run.” Then he yells "Now!"'), 'Run. Now!');
  // Writing in the frame is never voiced.
  assert.equal(quotedSpeech('A neon sign saying "OPEN" buzzes'), '');
  assert.equal(quotedSpeech('Title card "Episode 1"'), '');
  // The Dialogue box wins; notes are the last place looked.
  assert.equal(sceneDialogue({ prompt: 'He says "A"', controls: { dialogue: 'B' } }), 'B');
  assert.equal(sceneDialogue({ prompt: 'He stares.', controls: { notes: 'then asks "Why?"' } }), 'Why?');
  assert.equal(sceneDialogue({ prompt: 'He stares.', controls: {} }), '');
});

test('script-format lines keep their speakers in order', async () => {
  const { quotedSpeech, dialoguePrompt } = await import('../lib/studio/studio-model.js');
  const d = quotedSpeech('Ashes scatter.\n\nVampire: \u201cYou\u2019re outnumbered.\u201d\n\nBlade: \u201cYou\u2019re underestimating me.\u201d\n\nBlade steps forward.');
  assert.equal(d, 'Vampire: You\u2019re outnumbered. Blade: You\u2019re underestimating me.');
  assert.match(dialoguePrompt({ dialogue: d }), /Vampire says "You\u2019re outnumbered\.", then Blade says "You\u2019re underestimating me\."/);
  // A single label-like phrase typed in the box stays one line.
  assert.match(dialoguePrompt({ dialogue: 'Note: this is it' }), /^The character speaks this line/);
});

test('spoken words are not lettered onto signs', async () => {
  const { signWords } = await import('../lib/director/signage.js');
  assert.deepEqual(signWords('He walks in saying "Hey"'), []);
  assert.deepEqual(signWords('A neon sign saying "OPEN"'), ['OPEN']);
});

test('generate route voices a quoted line from the stored scene', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.match(src, /sceneDialogue\(\{ prompt: scene\.prompt, controls \}\)/);
});
