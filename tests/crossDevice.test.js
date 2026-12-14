import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sceneBusy, sceneBusyResponse } from '../lib/generation/scene-busy.js';
import { runSummary } from '../lib/studio/run-summary.js';

test('a scene with a job in flight is busy; the query is scoped to that scene and recent work', async () => {
  let seen;
  const busy = await sceneBusy(async (table, q) => { seen = { table, q }; return [{ id: 'j1' }]; }, 'scene-1', ['video', 'lip_sync'], Date.parse('2026-12-14T02:00:00Z'));
  assert.equal(busy.id, 'j1');
  assert.equal(seen.table, 'generation_requests');
  assert.equal(seen.q.scene_id, 'eq.scene-1');
  assert.equal(seen.q.status, 'in.(queued,running)');
  assert.equal(seen.q.operation, 'in.(video,lip_sync)');
  assert.equal(seen.q.created_at, 'gte.2026-12-14T00:00:00.000Z');
  assert.equal(await sceneBusy(async () => [], 'scene-1', ['image']), null);
  assert.equal(await sceneBusy(async () => [{ id: 'x' }], '', ['image']), null);
});

test('busy answer is a free 409 the Studio recognises', async () => {
  const r = sceneBusyResponse();
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'scene_busy');
});

test('the run summary says skipped scenes were not charged twice', () => {
  assert.match(runSummary({ kind: 'take', made: 1, elsewhere: 2 }), /2 scenes were already being made on another device.*not charged twice/);
});

test('both routes refuse a second job on a busy scene before charging', () => {
  const route = readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.ok(route.indexOf('return sceneBusyResponse();') > 0 && route.indexOf('return sceneBusyResponse();') < route.indexOf('const exposure = evaluateProviderExposure'));
  const still = readFileSync(new URL('../lib/generation/still-job.js', import.meta.url), 'utf8');
  assert.ok(still.indexOf('sceneBusyResponse()') < still.indexOf("callRpc('reserve_provider_credits_v1'"));
  const studio = readFileSync(new URL('../components/studio/Studio.js', import.meta.url), 'utf8');
  assert.match(studio, /visibilitychange/);
  assert.match(studio, /liveMark\(fresh\) === liveRef\.current\.mark/);
});
