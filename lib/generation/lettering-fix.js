// The sign-lettering fix (an image edit run only when a still's sign text
// comes out wrong): customers pay the set add-on; super admins pay only what
// the edit costs us (one 720p image edit), like every AI step.
import { LETTERING_FIX_CREDITS, keyframeCents } from '../music/likeness.js';
import { atCostCredits } from '../billing/at-cost.js';

export function fixCredits(atCost) {
  return atCost ? atCostCredits(keyframeCents('720p')) : LETTERING_FIX_CREDITS;
}
