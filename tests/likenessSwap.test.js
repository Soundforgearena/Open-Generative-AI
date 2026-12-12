import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { swapBrief, swapNotice, swapRealPeople } from '../lib/moderation/likeness-swap.js';
import { SHOT_CRAFT_BRIEF } from '../lib/director/plan-normalize.js';

const reply = (obj, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => ({ output_text: JSON.stringify(obj) }) });

test('a real actor is swapped for an original character and named in a small note', async () => {
  const text = 'The camera tracks beside Wesley Snipes as Blade through a midnight alley.';
  const r = await swapRealPeople(text, { apiKey: 'k', fetchImpl: reply({ real_people: ['Wesley Snipes'], rewritten: 'The camera tracks beside Marcus, a tall vampire hunter in a black leather coat, through a midnight alley.' }) });
  assert.deepEqual(r.swapped, ['Wesley Snipes']);
  assert.doesNotMatch(r.text, /Snipes|Blade/);
  assert.match(swapNotice(r.swapped), /swapped Wesley Snipes for an original character/);
  // The rewritten text is cached as already original (the video step agrees).
  const again = await swapRealPeople(r.text, { apiKey: 'k', fetchImpl: async () => { throw new Error('should not be called'); } });
  assert.deepEqual(again.swapped, []);
});

test('original prompts, failures and missing keys pass through unchanged', async () => {
  const text = 'A woman waits at a bus stop in the rain.';
  assert.deepEqual(await swapRealPeople(text, { apiKey: 'k', fetchImpl: reply({ real_people: [], rewritten: text }) }), { text, swapped: [] });
  assert.deepEqual(await swapRealPeople('x1', { apiKey: 'k', fetchImpl: reply({}, false) }), { text: 'x1', swapped: [] });
  assert.deepEqual(await swapRealPeople('x2', { apiKey: 'k', fetchImpl: async () => { throw new Error('down'); } }), { text: 'x2', swapped: [] });
  assert.deepEqual(await swapRealPeople('x3', { apiKey: '' }), { text: 'x3', swapped: [] });
  // A "found" answer that didn't actually change the text is ignored.
  assert.deepEqual(await swapRealPeople('x4', { apiKey: 'k', fetchImpl: reply({ real_people: ['Someone'], rewritten: 'x4' }) }), { text: 'x4', swapped: [] });
});

test('the brief covers roles tied to real actors and keeps dialogue and signs', () => {
  const b = swapBrief('x');
  assert.match(b, /portrayed by Wesley Snipes/);
  assert.match(b, /quoted dialogue, sign words/);
  assert.match(SHOT_CRAFT_BRIEF, /Never name or depict real, identifiable people/);
});

test('stills and videos swap before moderation and charging, and report notes', async () => {
  const still = await readFile(new URL('../lib/generation/still-job.js', import.meta.url), 'utf8');
  assert.ok(still.indexOf('swapRealPeople(') < still.indexOf('await moderate({ text: scenePrompt'));
  assert.match(still, /prompt: swap\.text\.slice\(0, 5000\)/);
  assert.match(still, /error instanceof StillQualityError && error\.url/);
  const gen = await readFile(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.ok(gen.indexOf('swapRealPeople(input.prompt)') < gen.indexOf('const verdict = await moderate({ text: promptText })'));
  assert.match(gen, /notices\.length \? \{ notices \}/);
});
