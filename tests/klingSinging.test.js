import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PERFORM_MODEL } from '../lib/music/likeness.js';
import { providerCostCents } from '../lib/billing/provider-pricing.js';
import { MAX_BUSY_RETRIES } from '../lib/generation/busy-retry.js';

test('sung scenes use Kling Avatar 2.0 Pro, not OmniHuman', () => {
  assert.equal(PERFORM_MODEL, 'kling-v2-avatar-pro');
  const v2 = readFileSync(new URL('../supabase/migrations/20261214030000_kling_avatar_v2_pro.sql', import.meta.url), 'utf8');
  assert.match(v2, /'kling-v2-avatar-pro', 'video', 75/);
  const gen = readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.ok(!/output_resolution/.test(gen), 'OmniHuman-only field removed');
  const mig = readFileSync(new URL('../supabase/migrations/20261018211152_kling_avatar_singing.sql', import.meta.url), 'utf8');
  assert.match(mig, /'kling-v1-avatar-standard', 'video', 35/);
  assert.match(mig, /set active = false\s+where provider = 'muapi' and model = 'omnihuman-1-5'/);
});

test('Kling Avatar 2.0 Pro is priced per second with a 5 second minimum', () => {
  const c = (s, r = '1080p') => providerCostCents({ model: PERFORM_MODEL, operation: 'video', durationSeconds: s, resolution: r, ruleCostCents: 75 });
  assert.equal(c(7), 105);
  assert.equal(c(3), 75);
  assert.equal(c(7, '720p'), 105);
  // Its failover (Avatar 2.0 Standard, $0.35 + $0.07/s) never costs more.
  for (const sec of [5.2, 8, 20, 60]) assert.ok(35 + 7 * sec <= 15 * Math.max(5, sec));
});

test('busy provider gets about 16 minutes of patience', () => {
  assert.equal(MAX_BUSY_RETRIES, 8);
});

test('no mouth-repaint lip sync anywhere: the step is refused and sung scenes never go two-step', () => {
  const gen = readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.match(gen, /operation === 'lip_sync' && LIP_SYNC_RETIRED/);
  assert.match(gen, /body\.engine === 'two_step' && !sc\.lip_sync/);
  const studio = readFileSync(new URL('../components/studio/Studio.js', import.meta.url), 'utf8');
  assert.match(studio, /const needsLipSync = \(\) => false;/);
  assert.match(studio, /setLipSyncOption\(null\)/);
});
