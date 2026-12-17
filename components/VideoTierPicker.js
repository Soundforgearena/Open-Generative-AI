'use client';

import { useEffect, useState } from 'react';
import { getVideoTiers } from '@/lib/cinexvideo-client';

/**
 * Video quality choice on the Start page: each option shows what it makes
 * and what a 5-second shot costs (silent / with dialogue) before anything is
 * spent. Prices come from the live quote routine.
 */
export default function VideoTierPicker({ value, onChange }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    getVideoTiers().then((d) => { if (live) setData(d); }).catch(() => { if (live) setData({ tiers: [] }); });
    return () => { live = false; };
  }, []);
  const tiers = data?.tiers?.length ? data.tiers : FALLBACK;
  return (
    <fieldset className="cinex-tier-picker">
      <legend>Video quality</legend>
      <div className="cinex-tier-options" role="radiogroup" aria-label="Video quality">
        {tiers.map((tier) => {
          const chosen = (value || data?.default_tier || 'standard') === tier.id;
          return (
            <label key={tier.id} className={`cinex-tier-option${chosen ? ' is-chosen' : ''}`}>
              <input type="radio" name="videoTier" value={tier.id} checked={chosen} disabled={tier.available === false} onChange={() => onChange(tier.id)} />
              <strong>{tier.label}{tier.id === 'standard' ? ' · recommended' : ''}</strong>
              <span>{tier.blurb}</span>
              {Number.isFinite(tier.video_credits) ? (
                <em>
                  {tier.speaking_video_credits === tier.video_credits
                    ? `${tier.video_credits} credits per 5-second shot`
                    : `${tier.video_credits} credits per 5-second shot, ${tier.speaking_video_credits} with dialogue`}
                  {Number.isFinite(tier.still_credits) ? `, plus ${tier.still_credits} for its picture` : ''}
                </em>
              ) : <em>Price loading…</em>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const FALLBACK = [
  { id: 'budget', label: 'Budget', blurb: 'Simple, steady motion at the lowest price, good for drafts and quiet shots.' },
  { id: 'standard', label: 'Standard', blurb: 'Natural acting with clear, lip-synced dialogue and room sound, right for most dramas.' },
  { id: 'premium', label: 'Premium', blurb: 'The richest motion, light and voices, for hero shots, trailers and finales.' },
  { id: 'best', label: 'Best', blurb: 'Top-ranked video model in Full HD for every shot and dance, for a release-ready film.' },
];
