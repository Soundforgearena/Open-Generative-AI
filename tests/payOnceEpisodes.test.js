import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { providerCostCents } from '../lib/billing/provider-pricing.js';
import { shortfallCents } from '../lib/billing/under-cost.js';
import { newRun } from '../lib/studio/saved-run.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('beat-dance shots are priced per second, as MUAPI bills them', () => {
  // Recorded real bills: 75c (5 s), 135c (9 s), 180c (12 s).
  for (const [seconds, billed] of [[5, 75], [9, 135], [12, 180]]) {
    assert.ok(providerCostCents({ model: 'seedance-2-omni-reference-no-video-fast', operation: 'video', durationSeconds: seconds, resolution: '720p', ruleCostCents: 75 }) >= billed);
  }
});

test('the spend guard flags any job that cost more than it brought in', () => {
  assert.equal(shortfallCents({ chargedCredits: 252, actualCostCents: 180, netCentsPerCredit: 0.9 }), 0);
  assert.equal(shortfallCents({ chargedCredits: 87, actualCostCents: 180, netCentsPerCredit: 1 }), 93);
  const route = read('../app/api/jobs/[requestId]/route.js');
  assert.match(route, /event_type: 'generation_under_cost'/);
  assert.match(route, /platformJob \? 0 : shortfallCents/);
});

test('a redo repaints only the redone scene; the next scene only gets a new video', () => {
  const run = newRun({ projectId: 'p', step: 'full', ids: ['s2', 's3'], parts: {}, repaint: ['s2'] });
  assert.deepEqual(run.repaint, ['s2']);
  assert.deepEqual(newRun({ projectId: 'p', step: 'full', ids: ['a'], parts: {} }).repaint, []);
  const studio = read('../components/studio/Studio.js');
  assert.match(studio, /\(!s\.keyframe_approved \|\| \(run\.repaint \|\| \[\]\)\.includes\(id\)\)/);
  assert.match(studio, /const follows = !whole && episode && next && flowsOn\(next\.shot_direction\) && madeVideo\(next\)/);
  assert.match(studio, /Redo for \{redoDialog\.total\} credits/);
});

test('episodes: Make my episode is one price, finished scenes say Paid, redo is the only way to pay again', () => {
  const studio = read('../components/studio/Studio.js');
  assert.match(studio, /'Make my episode\?'/);
  assert.match(studio, /one price for every picture and video/);
  assert.match(studio, /sx-tile-paid/);
  assert.match(studio, /Redo whole episode/);
});

test('super admins pay only AI cost: the lettering fix is at cost for them, the set add-on for customers', async () => {
  const { fixCredits } = await import('../lib/generation/lettering-fix.js');
  const { LETTERING_FIX_CREDITS, keyframeCents } = await import('../lib/music/likeness.js');
  const { atCostCredits } = await import('../lib/billing/at-cost.js');
  assert.equal(fixCredits(false), LETTERING_FIX_CREDITS);
  assert.equal(fixCredits(true), atCostCredits(keyframeCents('720p')));
  // Platform extras are free for super admins.
  const exportsRoute = read('../app/api/exports/video/route.js');
  assert.match(exportsRoute, /if \(atCost\) return 0;/, 'no-watermark downloads (episode and scene) cost super admins nothing');
});
