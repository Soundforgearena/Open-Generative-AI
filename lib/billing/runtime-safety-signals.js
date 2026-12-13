import { CREDIT_USD_VALUE_CENTS } from './credit-catalog.js';
import { normalizeStartingProviderAllowanceCents } from './provider-exposure-guard.js';

const HOUR_MS = 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * HOUR_MS;

function toNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function reservationCredits(row) {
  return Math.max(0, Math.round(toNumber(row?.max_reservation_credits ?? row?.credits)));
}

export function reservedCreditsLastHour(rows = [], now = Date.now()) {
  return rows.reduce((total, row) => {
    const createdAt = row?.created_at ? new Date(row.created_at).getTime() : 0;
    if (!createdAt || now - createdAt > HOUR_MS) return total;
    return total + reservationCredits(row);
  }, 0);
}

export function countChargebacks(rows = []) {
  const disputes = new Set();
  let fallbackCount = 0;

  for (const row of rows) {
    const kind = String(row?.kind || '');
    if (!kind.startsWith('dispute_')) continue;
    const disputeId = String(row?.stripe_dispute_id || '').trim();
    if (disputeId) {
      disputes.add(disputeId);
      continue;
    }
    if (kind === 'dispute_created') fallbackCount += 1;
  }

  return disputes.size + fallbackCount;
}

export function trailingRevenueCents(rows = []) {
  return rows.reduce(
    (total, row) => total + Math.max(0, Math.round(toNumber(row?.net_cents ?? row?.gross_cents))),
    0
  );
}

/**
 * Real money customers paid in the trailing window, net of Stripe fees and of
 * any credits since refunded or held for a dispute. Sandbox purchases
 * (provider 'stripe_test') and grants never count.
 *
 * The exposure cap uses this rather than revenue_events alone: revenue_events
 * only books revenue as credits are consumed, so right after launch the first
 * finished scene (about $1 of booked revenue) would shrink the cap to about
 * 35 cents and block every following video.
 */
export function trailingPaidRevenueCents(rows = []) {
  return rows.reduce((total, row) => {
    if (row?.provider !== 'stripe' || row?.status !== 'completed') return total;
    // Reservations are valued in USD cents. Until conversion exists, money
    // settled in any other currency is left out (fails closed, never inflates).
    const currency = String(row?.settled_currency || row?.currency || '').toLowerCase();
    if (currency !== 'usd') return total;
    const settled = toNumber(row?.settled_amount_cents ?? row?.amount_cents);
    const net = Math.max(0, settled - Math.max(0, toNumber(row?.fee_cents)));
    const credits = Math.max(0, toNumber(row?.credits));
    if (!credits) return total;
    // Use the reversal targets, not only the credits clawed back so far: a
    // partial refund on credits already spent is recovered later, but that
    // money is already gone from the platform.
    const refunded = Math.max(0, toNumber(row?.refunded_credits), toNumber(row?.refund_target_credits));
    const disputed = Math.max(0, toNumber(row?.disputed_credits), toNumber(row?.dispute_target_credits));
    const keptShare = Math.max(0, credits - refunded - disputed) / credits;
    return total + Math.max(0, Math.round(net * keptShare));
  }, 0);
}

export function outstandingReservedCreditsUsdCents(rows = []) {
  return rows.reduce((total, row) => total + reservationCredits(row) * CREDIT_USD_VALUE_CENTS, 0);
}

export function requestedCreditsToUsdCents(requestedCredits) {
  return Math.max(0, Math.round(toNumber(requestedCredits))) * CREDIT_USD_VALUE_CENTS;
}

export async function loadRuntimeSafetySignals({
  userId,
  requestedCredits,
  selectOneFn,
  selectRowsFn,
  now = Date.now(),
}) {
  const lastHourIso = new Date(now - HOUR_MS).toISOString();
  const trailingRevenueSinceIso = new Date(now - THIRTY_DAYS_MS).toISOString();

  const [openReservations, recentReservations, chargebackRows, revenueRows, outstandingRows, paymentRows] =
    await Promise.all([
      selectRowsFn(
        'credit_reservations',
        { user_id: `eq.${userId}`, status: 'eq.reserved' },
        'id,max_reservation_credits,credits'
      ),
      selectRowsFn(
        'credit_reservations',
        { user_id: `eq.${userId}`, created_at: `gte.${lastHourIso}` },
        'created_at,max_reservation_credits,credits'
      ),
      selectRowsFn(
        'refund_records',
        { user_id: `eq.${userId}`, kind: 'in.(dispute_created,dispute_closed)' },
        'kind,stripe_dispute_id'
      ),
      selectRowsFn(
        'revenue_events',
        { created_at: `gte.${trailingRevenueSinceIso}` },
        'net_cents,gross_cents'
      ),
      selectRowsFn(
        'credit_reservations',
        { status: 'eq.reserved' },
        'max_reservation_credits,credits'
      ),
      selectRowsFn(
        'payment_records',
        { provider: 'eq.stripe', status: 'eq.completed', created_at: `gte.${trailingRevenueSinceIso}` },
        'provider,status,currency,settled_currency,amount_cents,settled_amount_cents,fee_cents,credits,refunded_credits,disputed_credits,refund_target_credits,dispute_target_credits'
      ),
    ]);

  // user_account_status tracks moderation/account activation state, not account
  // creation. Its production schema intentionally has no created_at column.
  // Until account age is sourced from trusted Auth metadata, treat it as unknown
  // rather than failing a paid generation request on an invalid database query.
  const accountAgeHours = Infinity;

  return {
    risk: {
      accountAgeHours,
      openReservationsCount: openReservations.length,
      reservedCreditsLastHour: reservedCreditsLastHour(recentReservations, now),
      chargebackCount: countChargebacks(chargebackRows),
    },
    exposure: {
      // Whichever is larger: real money paid, or revenue booked as consumed.
      trailingRevenueCents: Math.max(
        trailingRevenueCents(revenueRows),
        trailingPaidRevenueCents(paymentRows)
      ),
      outstandingReservedCreditsUsdCents: outstandingReservedCreditsUsdCents(outstandingRows),
      requestedCents: requestedCreditsToUsdCents(requestedCredits),
      // Runtime server environment only: never request data, app_settings, or
      // NEXT_PUBLIC configuration. Both preflight and generation use this.
      startingProviderAllowanceCents: normalizeStartingProviderAllowanceCents(
        process.env.CINEXVIDEO_STARTING_PROVIDER_ALLOWANCE_CENTS
      ),
    },
  };
}
