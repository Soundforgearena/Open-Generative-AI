// One place for the business details used across the legal pages.
export const LEGAL = {
  updated: 'October 19, 2026',
  service: 'CineXVideo',
  entity: 'SoundForgeArena Inc.',
  location: 'Ontario, Canada',
  governingLaw: 'the Province of Ontario and the federal laws of Canada that apply there',
  courts: 'the courts of the Province of Ontario, sitting in Toronto',
  support: 'hello@soundforgearena.app',
  safety: 'hello@soundforgearena.app',
  privacy: 'hello@soundforgearena.app',
  legal: 'hello@soundforgearena.app',
  minimumAge: 18,
};

// Bump the version whenever the refund terms change: it is saved with every
// purchase (Stripe metadata) as a record of what the buyer agreed to.
export const REFUND_TERMS = {
  version: '2026-12-13',
  windowDays: 14,
};

/** Values saved with a purchase as evidence of the buyer's agreement. */
export function refundConsentMetadata(now = new Date()) {
  return {
    refund_terms_version: REFUND_TERMS.version,
    refund_terms_accepted_at: now.toISOString(),
    delivery: 'immediate_digital_credits',
  };
}
