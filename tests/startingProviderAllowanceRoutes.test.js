import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadRuntimeSafetySignals } from '../lib/billing/runtime-safety-signals.js';
import { evaluateProviderExposure } from '../lib/billing/provider-exposure-guard.js';
import { evaluateReservationRisk } from '../lib/billing/risk-policy.js';
import { buildPreflightReport } from '../lib/billing/generation-preflight.js';
import { AT_COST_POLICY, atCostCredits, isAtCostUser } from '../lib/billing/at-cost.js';
import { providerCostCents } from '../lib/billing/provider-pricing.js';
import { PLAN_PRICING_POLICY, planCredits } from '../lib/billing/plan-pricing.js';
import { CREDIT_USD_VALUE_CENTS } from '../lib/billing/credit-catalog.js';
import { BEST_DANCE_MODEL, BEST_VIDEO_MODEL, clipSeconds, isTierVideoModel, projectVideoTier, resolutionFor, tierVideoPayload, videoModelForTake, videoModelForTier } from '../lib/generation/video-tiers.js';

const variable = 'CINEXVIDEO_STARTING_PROVIDER_ALLOWANCE_CENTS';
const source = await readFile(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');

// Execute the real route body with real billing helpers and isolated I/O. No
// server, credentials, database, or provider network calls are used by this test.
function routeHarness({ credits, used = 0, revenue = 0, paid = 0, chargeback = false, superAdmin = false, prior = false, dbLimit = false }) {
  const reservations = [];
  const unexpected = () => { throw new Error('Unexpected I/O in isolated route test'); };
  const dependencies = {
    guard: async (_request, options) => {
      assert.deepEqual(options, { blockOnMaintenance: true });
      return { user: { id: 'u' }, superAdmin };
    },
    selectOne: async (table) => {
      if (table === 'model_cost_rules') return {
        provider: 'muapi', provider_cost_cents: credits / 2, max_references: null,
      };
      if (table === 'credit_wallets') return { balance: 10000 };
      if (table === 'credit_reservations') return prior ? { id: 'reservation' } : null;
      if (table === 'generation_requests') return {
        id: 'existing-job', provider_request_id: 'already-submitted', status: 'queued',
      };
      return unexpected();
    },
    selectRows: async (table, filters) => {
      if (table === 'revenue_events') return [{ net_cents: revenue }];
      if (table === 'payment_records') return paid ? [{ provider: 'stripe', status: 'completed', settled_currency: 'usd', settled_amount_cents: paid, fee_cents: 0, credits: paid }] : [];
      if (table === 'refund_records') return chargeback ? [{ kind: 'dispute_created' }] : [];
      if (table === 'credit_reservations') {
        return filters.user_id ? [] : [{ max_reservation_credits: used }];
      }
      return unexpected();
    },
    callRpc: async (name, args) => {
      if (name === 'quote_generation') return { ok: true, data: { approved: true, credits } };
      if (name === 'paid_credits_available') return { ok: true, data: 10000 };
      if (name === 'reserve_provider_credits_v1') {
        reservations.push({ name, args });
        if (dbLimit) return { ok: false, data: { message: 'PROVIDER_EXPOSURE_LIMIT' } };
        // The existing idempotent job path prevents any provider submission.
        return { ok: true, data: { id: 'reservation', generation_job_id: 'existing-job' } };
      }
      return unexpected();
    },
    safeError: (error, status = 400) => Response.json({ error }, { status }),
    rateLimit: () => null,
    insertRows: unexpected, updateRows: unexpected, requireSecret: unexpected,
    fetch: unexpected, normalizeMuapiCost: unexpected,
    // Content checks are covered in moderation.test.js; here the prompt is clean.
    moderate: async () => ({ allowed: true, categories: [], labels: [], top: {} }),
    handleModeration: async () => null, blockedMessage: () => '', SAFETY_RULE: '',
    blockedPayload: () => ({}), suggestSafeAlternative: async () => null,
    swapRealPeople: async (text) => ({ text, swapped: [] }), swapNotice: () => '',
    LIKENESS_VIDEO_MODEL: 'seedance-v1.5-pro-i2v-fast', LIP_SYNC_MODEL: 'veed-lipsync',
    AT_COST_POLICY, atCostCredits, isAtCostUser, providerCostCents,
    PLAN_PRICING_POLICY, planCredits, planCodeFor: async () => null, runStillJob: unexpected,
    loadRuntimeSafetySignals, evaluateProviderExposure, evaluateReservationRisk, buildPreflightReport,
    CREDIT_USD_VALUE_CENTS,
    BEST_DANCE_MODEL, BEST_VIDEO_MODEL, clipSeconds, isTierVideoModel, projectVideoTier, resolutionFor, tierVideoPayload, videoModelForTake, videoModelForTier,
  };
  const body = source.replace(/^import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];\n/gm, '')
    .replace('export async function POST', 'async function POST');
  const POST = new Function(...Object.keys(dependencies), `${body}\nreturn POST;`)(...Object.values(dependencies));
  return {
    reservations,
    invoke: (preflight, extra = {}, withKey = true) => POST(new Request('http://localhost/api/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(withKey ? { 'idempotency-key': 'test-idempotency-key' } : {}),
      },
      body: JSON.stringify({
        model: 'isolated-test-model', input: { prompt: 'test' },
        preflight, confirmed_max_credits: credits, ...extra,
      }),
    })),
  };
}

function configure(t, allowance) {
  for (const [key, value] of Object.entries({
    [variable]: allowance, MUAPI_API_KEY: 'not-a-real-key', SUPER_ADMIN_AT_COST: 'true',
  })) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

for (const scenario of [
  { name: 'default disabled', allowance: undefined, credits: 1, allowed: false },
  { name: 'explicit disabled', allowance: '0', credits: 1, allowed: false },
  { name: 'exact $5 cap', allowance: '500', credits: 500, allowed: true },
  { name: 'oversized config stays capped', allowance: '5000', credits: 501, allowed: false },
  { name: 'remaining partial allowance', allowance: '500', used: 300, credits: 200, allowed: true },
  { name: 'partial allowance exceeded', allowance: '500', used: 300, credits: 201, allowed: false },
  { name: 'near-limit remains queued', allowance: '500', used: 425, credits: 1, allowed: false },
  { name: 'small real revenue keeps the allowance floor', allowance: '500', revenue: 100, credits: 500, allowed: true },
  { name: 'floor still caps small revenue at $5', allowance: '500', revenue: 100, credits: 501, allowed: false },
  { name: '35% revenue boundary unchanged without allowance', revenue: 100, credits: 35, allowed: true },
  { name: '35% revenue boundary blocks above it', revenue: 100, credits: 36, allowed: false },
  { name: 'paid money counts before it is spent', paid: 10000, credits: 3501, allowed: false },
  { name: 'paid money cap allows 35% in flight', paid: 10000, credits: 2900, allowed: true },
  { name: 'at-cost preflight also shares the guard', allowance: '500', credits: 100, superAdmin: true, allowed: true },
]) {
  test(`preflight and actual generation agree: ${scenario.name}`, async (t) => {
    configure(t, scenario.allowance);
    const route = routeHarness(scenario);
    const maliciousOverrides = {
      startingProviderAllowanceCents: 999999, floorCents: 999999,
      [variable]: '999999', exposure: { startingProviderAllowanceCents: 999999 },
    };
    const preflight = await route.invoke(true, maliciousOverrides);
    assert.equal(preflight.status, 200);
    const report = await preflight.json();
    assert.equal(report.ready, scenario.allowed);
    assert.equal(report.credits_charged, 0);
    assert.doesNotMatch(JSON.stringify(report), /Allowance|floorCents|capCents|CINEXVIDEO_STARTING/);
    assert.equal(route.reservations.length, 0);
    const actual = await route.invoke(false, maliciousOverrides);
    assert.equal(actual.status, scenario.allowed ? 202 : 503);
    assert.equal(route.reservations.length, scenario.allowed ? 1 : 0);
    if (scenario.allowed) {
      assert.equal(route.reservations[0].name, 'reserve_provider_credits_v1');
      assert.equal(route.reservations[0].args.p_paid_only, Boolean(scenario.superAdmin));
      assert.equal(route.reservations[0].args.p_credit_usd_cents, CREDIT_USD_VALUE_CENTS);
      // The server-computed cap, never a request field, reaches the database.
      const expectedCap = Math.max(
        Math.round(Math.max(scenario.revenue || 0, scenario.paid || 0) * 0.35),
        Math.min(500, Number(scenario.allowance) || 0)
      );
      assert.equal(route.reservations[0].args.p_exposure_cap_cents, expectedCap);
      assert.equal(route.reservations[0].args.p_idempotency_key, 'test-idempotency-key');
      assert.equal((await actual.json()).job_id, 'existing-job');
    }
  });
}

test('allowance does not bypass risk, price confirmation, or idempotency requirements', async (t) => {
  configure(t, '500');
  const risky = routeHarness({ credits: 100, chargeback: true });
  assert.equal((await risky.invoke(true).then(r => r.json())).ready, false);
  assert.equal((await risky.invoke(false)).status, 403);
  assert.equal(risky.reservations.length, 0);
  const route = routeHarness({ credits: 100 });
  assert.equal((await route.invoke(false, { confirmed_max_credits: 99 })).status, 409);
  assert.equal((await route.invoke(false, {}, false)).status, 400);
  assert.equal(route.reservations.length, 0);
});

test('a retry of an existing reservation is not blocked by its own exposure', async (t) => {
  configure(t, '500');
  // 450 of 500 cents already reserved, including this request's own 101.
  const route = routeHarness({ credits: 101, used: 450, prior: true });
  const retry = await route.invoke(false);
  assert.equal(retry.status, 202);
  assert.equal((await retry.json()).job_id, 'existing-job');
  assert.equal(route.reservations.length, 1);
  assert.equal(route.reservations[0].args.p_idempotency_key, 'test-idempotency-key');
});

test('a new start the database rejects at the cap returns capacity and starts nothing', async (t) => {
  configure(t, '500');
  const route = routeHarness({ credits: 101, dbLimit: true });
  const response = await route.invoke(false);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /temporarily at capacity/);
  // insertRows/fetch are wired to throw, so no job row or provider call happened.
  assert.equal(route.reservations.length, 1);
});
