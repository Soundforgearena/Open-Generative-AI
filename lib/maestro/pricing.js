// CINEX ZERO, cloud and hybrid pricing — PROPOSAL, not live billing.
//
// Rules this module keeps (owner, Dec 2026):
//  - ZERO mode: local toon workflows have no compulsory external generation
//    fees and are never charged credits.
//  - Existing commercial prices (video tiers, Director, exports) are passed
//    through unchanged ("existing-price" lines). This module never re-prices them.
//  - New pay-as-you-go items (cloud rendering of toon episodes, cloud voices)
//    are priced from cost with a configurable margin, are never below cost,
//    and are marked "estimate" until real provider/operating costs are measured.
//  - Nothing here creates Stripe prices or changes what customers are charged.
//    The quote is shown to the creator; billing still runs through the existing
//    credit reservation path once the owner approves this proposal.

import { MARGIN_POLICY } from '../billing/margin-policy.js';
import { NET_CENTS_PER_CREDIT } from '../billing/director-pricing.js';
import { arr, clamp, round } from './util.js';
import { estimateEpisodeSeconds } from './showrunner.js';

export const MAESTRO_PRICING_STATUS = 'proposal';
export const MODES = ['zero', 'cloud', 'hybrid'];

export const MAESTRO_PRICING_DEFAULTS = Object.freeze({
  version: 'maestro-pricing-2026-12-19-proposal',
  status: MAESTRO_PRICING_STATUS,
  // Margin kept on NEW cloud items only, in basis points of the price.
  marginBps: { cloud: MARGIN_POLICY.targetContributionMarginBps, hybrid: MARGIN_POLICY.minimumContributionMarginBps },
  // Operating cost estimates (cents). measured:false until CINEX ZERO render
  // metering on our own hardware replaces them with real numbers.
  operating: {
    measured: false,
    cloudRenderCentsPerOutputMinute: 4, // CPU time on the app server; see docs tracker for the measurement plan
    storageCentsPerGbMonth: 1.5, // Cloudflare R2 standard storage list price
    outputMbPerMinute: 18,
  },
  // Cloud voice: ElevenLabs Text to Dialogue v3 on MUAPI, $0.10 per 1,000
  // characters (MUAPI list price, 2026-12-20). Settled at MUAPI's reported cost.
  cloudVoiceCentsPer1kChars: 10,
  safeguards: {
    jobCapCredits: 2500,
    dailyCapCredits: 6000,
    confirmAboveCredits: 150,
    neverBelowCost: true,
  },
});

export function resolveConfig(overrides = {}) {
  const d = MAESTRO_PRICING_DEFAULTS;
  const o = overrides || {};
  return {
    ...d,
    marginBps: {
      cloud: clamp(Number(o.marginBps?.cloud ?? d.marginBps.cloud), 0, 9000),
      hybrid: clamp(Number(o.marginBps?.hybrid ?? d.marginBps.hybrid), 0, 9000),
    },
    operating: { ...d.operating, ...(o.operating || {}) },
    cloudVoiceCentsPer1kChars: Math.max(0, Number(o.cloudVoiceCentsPer1kChars ?? d.cloudVoiceCentsPer1kChars)),
    safeguards: { ...d.safeguards, ...(o.safeguards || {}), neverBelowCost: true },
  };
}

/** Credits for a new cloud item: covers cost and card fees, keeps the margin, never below cost. */
export function creditsForNewItem(costCents, marginBps) {
  const cost = Math.max(0, Number(costCents) || 0);
  if (cost === 0) return 0;
  const keep = (10000 - clamp(marginBps, 0, 9000)) / 10000;
  const credits = Math.ceil(cost / (NET_CENTS_PER_CREDIT * keep) - 1e-9);
  const floor = Math.ceil(cost / NET_CENTS_PER_CREDIT - 1e-9);
  return Math.max(credits, floor, 1);
}

function planStats(plan) {
  const episodes = arr(plan?.episodes);
  const seconds = episodes.reduce((s, e) => s + estimateEpisodeSeconds(e), 0);
  const chars = episodes.reduce((s, e) => s + arr(e.scenes).reduce((a, sc) => a + arr(sc.lines).reduce((b, l) => b + String(l.text).length, 0), 0), 0);
  return { seconds, minutes: seconds / 60, chars, episodes: episodes.length };
}

/**
 * quoteProduction(plan, { mode, options: { cloudRender, cloudVoice, existingItems: [{ label, credits }] }, config })
 * existingItems are quotes from the EXISTING price engine (e.g. an AI video
 * shot on the Standard tier) and are passed through as-is.
 */
export function quoteProduction(plan, { mode = 'zero', options = {}, config } = {}) {
  const cfg = resolveConfig(config);
  const m = MODES.includes(mode) ? mode : 'zero';
  const stats = planStats(plan);
  const lines = [];
  const warnings = [];
  const local = (item, note) => lines.push({ item, basis: 'local', cost_cents: 0, credits: 0, note });

  local('Showrunner plan and writers-room review', 'Runs in the browser or on your machine.');
  if (m === 'zero' || (m === 'hybrid' && !options.cloudRender)) {
    local(`Toon animation render (${round(stats.minutes, 2)} min)`, 'Rendered on your own computer with CINEX ZERO.');
  }
  if (m === 'zero' || (m === 'hybrid' && !options.cloudVoice)) local('Character voices', 'Local voice engine (espeak-ng) or built-in toon voice.');
  local('Score and mix', 'Synthesised locally.');

  if (m !== 'zero') {
    const margin = cfg.marginBps[m];
    if (m === 'cloud' || options.cloudRender) {
      const renderCost = stats.minutes * cfg.operating.cloudRenderCentsPerOutputMinute;
      const storageCost = (stats.minutes * cfg.operating.outputMbPerMinute) / 1024 * cfg.operating.storageCentsPerGbMonth;
      const cost = round(renderCost + storageCost, 2);
      lines.push({ item: `Cloud toon render + 1 month storage (${round(stats.minutes, 2)} min)`, basis: cfg.operating.measured ? 'measured' : 'estimate', cost_cents: cost, credits: creditsForNewItem(cost, margin) });
      if (!cfg.operating.measured) warnings.push('Cloud render cost is an estimate until our own render metering replaces it.');
    }
    if (m === 'cloud' || options.cloudVoice) {
      const cost = round((stats.chars / 1000) * cfg.cloudVoiceCentsPer1kChars, 2);
      lines.push({ item: `Cloud character voices (${stats.chars} characters)`, basis: 'estimate', cost_cents: cost, credits: creditsForNewItem(cost, margin) });
      warnings.push('Cloud voice provider not selected; price is a placeholder estimate.');
    }
  }
  for (const it of arr(options.existingItems)) {
    if (m === 'zero') {
      warnings.push(`"${it.label}" needs a paid cloud model and was left out of ZERO mode.`);
      continue;
    }
    lines.push({ item: String(it.label || 'Existing priced item'), basis: 'existing-price', cost_cents: null, credits: Math.max(0, Math.round(Number(it.credits) || 0)) });
  }
  const external = lines.filter((l) => l.basis === 'estimate' || l.basis === 'measured').reduce((s, l) => s + (l.cost_cents || 0), 0);
  const total = lines.reduce((s, l) => s + l.credits, 0);
  return {
    status: cfg.status,
    version: cfg.version,
    mode: m,
    margin_bps: m === 'zero' ? 0 : cfg.marginBps[m],
    runtime_seconds: round(stats.seconds, 1),
    lines,
    external_cost_cents: m === 'zero' ? 0 : round(external, 2),
    total_credits: total,
    total_usd: round(total / 100, 2),
    warnings: [...new Set(warnings)],
  };
}

/**
 * Spend safeguard, checked before any paid step starts.
 * Returns { allowed, needsConfirmation, reasons }.
 */
export function checkSpend({ quoteCredits, balanceCredits, spentTodayCredits = 0, confirmed = false, config } = {}) {
  const cfg = resolveConfig(config);
  const q = Math.max(0, Math.round(Number(quoteCredits) || 0));
  const reasons = [];
  if (q === 0) return { allowed: true, needsConfirmation: false, reasons: ['Free: nothing is charged.'] };
  if (q > cfg.safeguards.jobCapCredits) reasons.push(`This job (${q} credits) is over the per-job cap of ${cfg.safeguards.jobCapCredits}.`);
  if (spentTodayCredits + q > cfg.safeguards.dailyCapCredits) reasons.push(`This would pass today's cap of ${cfg.safeguards.dailyCapCredits} credits.`);
  if (Number.isFinite(Number(balanceCredits)) && q > Number(balanceCredits)) reasons.push(`Needs ${q} credits; balance is ${balanceCredits}.`);
  const needsConfirmation = q >= cfg.safeguards.confirmAboveCredits && !confirmed;
  return { allowed: reasons.length === 0 && !needsConfirmation, needsConfirmation, reasons };
}
