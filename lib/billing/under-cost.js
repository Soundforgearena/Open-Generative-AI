// Spend guard: flags any finished job whose real provider bill (as MUAPI
// reports it) came to more than the money its credits brought in, so a
// mispriced model shows up in the admin metrics the same day instead of
// quietly losing money (seen 2026-12-19: beat-dance shots billed per second
// while priced flat).
import { NET_CENTS_PER_CREDIT } from './director-pricing.js';

/** Cents lost on a job (0 when it covered its cost). */
export function shortfallCents({ chargedCredits, actualCostCents, netCentsPerCredit = NET_CENTS_PER_CREDIT }) {
  const revenue = Math.max(0, Number(chargedCredits) || 0) * netCentsPerCredit;
  const cost = Math.max(0, Number(actualCostCents) || 0);
  return cost > revenue ? Math.round((cost - revenue) * 100) / 100 : 0;
}
