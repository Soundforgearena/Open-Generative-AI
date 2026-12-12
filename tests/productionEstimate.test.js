import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { estimateProduction, liveQuote } from '../lib/director/production-estimate.js';

// Live prices on 2026-12-12: still 7 credits; a 5 s still-to-video take 46.
const quote = async (kind, seconds) => (kind === 'still' ? 7 : Math.round(seconds * 9.2));

test('a plan shows its scene count, length and both paid steps before any spend', async () => {
  const e = await estimateProduction([{ duration_seconds: 5 }, { duration_seconds: 8 }, { duration_seconds: 3 }], quote);
  assert.equal(e.scenes, 3);
  assert.equal(e.total_seconds, 5 + 8 + 4); // the video model makes at least 4 s
  assert.equal(e.still_credits, 21);
  assert.equal(e.video_credits, 46 + 74 + 37);
  assert.equal(e.total_credits, 21 + 157);
  assert.equal(e.usd, 1.78);
});

test('an unpriceable model gives no estimate rather than a wrong one', async () => {
  assert.equal(await estimateProduction([{ duration_seconds: 5 }], async (k) => (k === 'still' ? 7 : null)), null);
});

test('live quotes use the same price routine and model as the Studio, once per length', async () => {
  const calls = [];
  const q = liveQuote({
    selectOne: async (_t, filters) => ({ provider: 'muapi', model: filters.model.slice(3), operation: filters.operation.slice(3), provider_cost_cents: 3 }),
    callRpc: async (name, args) => { calls.push({ name, ...args }); return { ok: true, data: [{ approved: true, credits: args.p_operation === 'image' ? 7 : 46 }] }; },
  });
  assert.equal(await q('still', 1), 7);
  assert.equal(await q('video', 5), 46);
  assert.equal(await q('video', 5), 46);
  assert.equal(calls.length, 2);
  // Standard is the default video quality.
  assert.equal(calls[1].p_model, 'gemini-omni-flash-1-2-image-to-video');
  assert.equal(calls[1].p_resolution, '720p');
  assert.ok(calls.every((c) => c.name === 'quote_generation'));
});

test('the Director returns the estimate and the planner shows it before opening the Studio', async () => {
  const route = await readFile(new URL('../app/api/director/route.js', import.meta.url), 'utf8');
  assert.match(route, /plan\.estimate = await estimateProduction\(plan\.scenes, liveQuote\(\{ selectOne, callRpc, videoTier: body\.fields\?\.video_tier \}\)\)\.catch\(\(\) => null\)/);
  const ui = await readFile(new URL('../components/DemoProjectBuilder.js', import.meta.url), 'utf8');
  assert.match(ui, /The Director planned \{planned\.scenes\} scene/);
  assert.match(ui, /Making all of them costs about \{planned\.estimate\.total_credits\} credits/);
  assert.doesNotMatch(ui, /Opening the Studio\.\.\./);
});
