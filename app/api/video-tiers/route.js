import { selectOne, callRpc } from '../../../lib/cinexvideo-server';
import { liveQuote } from '../../../lib/director/production-estimate.js';
import { VIDEO_TIERS, DEFAULT_VIDEO_TIER } from '../../../lib/generation/video-tiers.js';
import { createTtlCache } from '../../../lib/ttl-cache';

/**
 * Public: the video quality options shown on the Start page, each with what
 * a 5-second shot costs in credits (silent and with spoken dialogue). Built
 * with the same quote routine the generate route charges, so the figures
 * cannot drift. Provider names and costs are not exposed.
 */
const SAMPLE_SECONDS = 5;
const cache = createTtlCache({ ttlMs: 60_000 });

async function buildTiers() {
  const tiers = [];
  for (const tier of VIDEO_TIERS) {
    const quote = liveQuote({ selectOne, callRpc, videoTier: tier.id });
    const [still, silent, speaking] = await Promise.all([quote('still', 1), quote('video', SAMPLE_SECONDS), quote('video_sound', SAMPLE_SECONDS)]);
    tiers.push({
      id: tier.id,
      label: tier.label,
      blurb: tier.blurb,
      sample_seconds: SAMPLE_SECONDS,
      still_credits: still,
      video_credits: silent,
      speaking_video_credits: speaking,
      available: Number.isFinite(silent) && Number.isFinite(speaking),
    });
  }
  return { default_tier: DEFAULT_VIDEO_TIER, tiers };
}

export async function GET() {
  try {
    const body = await cache.get('tiers', buildTiers);
    return Response.json(body, { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300' } });
  } catch (err) {
    console.error('video tiers route', err);
    return Response.json({ error: 'Video options are temporarily unavailable.' }, { status: 503 });
  }
}
