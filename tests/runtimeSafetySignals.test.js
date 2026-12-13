const test = require('node:test');
const assert = require('node:assert/strict');

const {
  reservedCreditsLastHour,
  countChargebacks,
  trailingRevenueCents,
  trailingPaidRevenueCents,
  outstandingReservedCreditsUsdCents,
  requestedCreditsToUsdCents,
} = require('../lib/billing/runtime-safety-signals.js');
const { buildExportArtifact } = require('../lib/exports/export-artifacts.js');

test('runtime safety sums recent reserved credits only inside the trailing hour', () => {
  const now = Date.parse('2026-09-11T20:00:00.000Z');
  assert.equal(
    reservedCreditsLastHour(
      [
        { created_at: '2026-09-11T19:45:00.000Z', max_reservation_credits: 300 },
        { created_at: '2026-09-11T18:45:00.000Z', max_reservation_credits: 999 },
        { created_at: '2026-09-11T19:59:00.000Z', credits: 25 },
      ],
      now
    ),
    325
  );
});

test('runtime safety counts unique disputes for chargeback blocking', () => {
  assert.equal(
    countChargebacks([
      { kind: 'dispute_created', stripe_dispute_id: 'dp_1' },
      { kind: 'dispute_closed', stripe_dispute_id: 'dp_1' },
      { kind: 'dispute_created', stripe_dispute_id: 'dp_2' },
    ]),
    2
  );
});

test('runtime safety computes trailing revenue and reserved exposure in cents', () => {
  assert.equal(trailingRevenueCents([{ net_cents: 1250 }, { gross_cents: 900 }]), 2150);
  assert.equal(
    outstandingReservedCreditsUsdCents([{ max_reservation_credits: 300 }, { credits: 25 }]),
    325
  );
  assert.equal(requestedCreditsToUsdCents(450), 450);
});

test('paid revenue counts only completed live Stripe money, net of fees and reversals', () => {
  assert.equal(trailingPaidRevenueCents([
    { provider: 'stripe', status: 'completed', settled_currency: 'usd', settled_amount_cents: 1000, fee_cents: 59, credits: 1000, refunded_credits: 500 },
    { provider: 'stripe', status: 'refunded', settled_amount_cents: 1000, fee_cents: 0, credits: 1000 },
    { provider: 'stripe_test', status: 'completed', amount_cents: 1000, fee_cents: 0, credits: 1000 },
    { provider: 'stripe', status: 'completed', settled_currency: 'usd', amount_cents: 500, credits: 0 },
  ]), 471);
});

test('paid revenue leaves out money settled in a currency other than USD', () => {
  assert.equal(trailingPaidRevenueCents([
    { provider: 'stripe', status: 'completed', settled_currency: 'cad', settled_amount_cents: 10000, fee_cents: 0, credits: 10000 },
    { provider: 'stripe', status: 'completed', settled_amount_cents: 10000, fee_cents: 0, credits: 10000 },
    { provider: 'stripe', status: 'completed', currency: 'USD', settled_amount_cents: 1000, fee_cents: 0, credits: 1000 },
  ]), 1000);
});

test('paid revenue subtracts refund and dispute targets, not only credits recovered so far', () => {
  // $10 sale, 800 credits already reserved, $5 partial refund: only 200
  // credits could be clawed back yet, but $5 is gone.
  assert.equal(trailingPaidRevenueCents([
    { provider: 'stripe', status: 'completed', settled_currency: 'usd', settled_amount_cents: 1000, fee_cents: 0, credits: 1000,
      refunded_credits: 200, refund_target_credits: 500 },
    { provider: 'stripe', status: 'completed', settled_currency: 'usd', settled_amount_cents: 1000, fee_cents: 0, credits: 1000,
      disputed_credits: 0, dispute_target_credits: 1000 },
  ]), 500);
});

test('exports produce real launchable artifacts', () => {
  const project = { id: 'p1', title: 'Launch trailer', logline: 'Fast launch.' };
  const scenes = [
    {
      id: 's1',
      position: 1,
      title: 'Intro',
      purpose: 'Hook',
      prompt: 'Hero shot',
      duration_seconds: 5,
      status: 'approved',
      active_version: 2,
    },
  ];
  const versions = [
    { scene_id: 's1', version: 2, output_url: 'https://cdn.example/scene-1.mp4', approved: true },
  ];

  const storyboard = buildExportArtifact({
    exportType: 'storyboard',
    project,
    scenes,
    sceneVersions: versions,
  });
  assert.equal(storyboard.extension, 'html');
  assert.match(storyboard.content, /Launch trailer/);

  const clean = buildExportArtifact({
    exportType: 'clean',
    project,
    scenes,
    sceneVersions: versions,
  });
  assert.equal(clean.extension, 'json');
  assert.match(clean.content, /scene-1\.mp4/);
});
