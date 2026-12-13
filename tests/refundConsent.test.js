import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { REFUND_TERMS, refundConsentMetadata } from '../lib/legal.js';

const src = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('consent metadata records the terms version, time and immediate delivery', () => {
  const meta = refundConsentMetadata(new Date('2026-12-13T12:00:00Z'));
  assert.deepEqual(meta, {
    refund_terms_version: REFUND_TERMS.version,
    refund_terms_accepted_at: '2026-12-13T12:00:00.000Z',
    delivery: 'immediate_digital_credits',
  });
  // Stripe metadata values must be strings of at most 500 characters.
  for (const value of Object.values(meta)) assert.ok(typeof value === 'string' && value.length <= 500);
});

test('checkout and plans refuse to start without the refund agreement', async () => {
  for (const route of ['app/api/billing/checkout/route.js', 'app/api/billing/subscription/route.js']) {
    const code = await src(route);
    assert.match(code, /accept_refund_terms !== true/);
  }
});

test('both Stripe sessions carry the consent and show the refund notice', async () => {
  const code = await src('lib/stripe-connect.js');
  assert.equal(code.match(/\.\.\.refundConsentMetadata\(\)/g)?.length, 2);
  assert.equal(code.match(/custom_text: \{ submit: \{ message: REFUND_NOTICE \} \}/g)?.length, 2);
});

test('the store only enables buying after the box is ticked', async () => {
  const code = await src('components/cinex/CreditStore.js');
  assert.match(code, /disabled=\{Boolean\(busy\) \|\| !agreed\}/);
  assert.match(code, /startCheckout\(code, agreed\)/);
  assert.match(code, /startSubscription\(code, agreed\)/);
});
