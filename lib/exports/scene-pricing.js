// Price of one episode scene without the watermark (owner, 2026-12-19).
// Watermarked scene downloads are always free; generation is already paid.
//   - 20 credits per scene.
//   - Never more than the whole episode: once scenes from an episode add up
//     to the episode's no-watermark price, the rest of its scenes are free.
//   - Already paid for the episode without the watermark: every scene in it
//     downloads clean for free.

export const SCENE_CLEAN_CREDITS = 20;
const PAID = new Set(['settled', 'consumed']);

/** Idempotency-key prefixes, scoped to the project so its purchases can be found. */
export const sceneKeyPrefix = (projectId) => `clean-scene:${projectId}:`;
export const episodeKeyPrefix = (projectId) => `clean-export:${projectId}:`;

/** Credits already spent on no-watermark scenes of this episode. */
export function spentOnScenes(rows) {
  return (rows || []).filter((r) => PAID.has(r.status)).reduce((sum, r) => sum + (Number(r.settled_credits ?? r.credits) || 0), 0);
}

/** Has this episode itself been bought without the watermark? */
export function episodePaid(rows, finalCut = null) {
  return Boolean(finalCut?.clean) || (rows || []).some((r) => PAID.has(r.status) && Number(r.settled_credits ?? r.credits) > 0);
}

/** What this scene costs without the watermark. */
export function sceneCleanCredits({ episodePrice, spent = 0, paidEpisode = false, perScene = SCENE_CLEAN_CREDITS }) {
  if (paidEpisode) return 0;
  const cap = Math.max(0, Number(episodePrice) || 0);
  return Math.max(0, Math.min(perScene, cap - (Number(spent) || 0)));
}
