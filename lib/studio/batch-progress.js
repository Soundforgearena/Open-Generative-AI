// Progress bar for "make all" runs in the Studio: percent done and time left.

// Rough times for the progress bar until real ones are measured in this run.
export const STILL_ESTIMATE_MS = 40_000;
export const VIDEO_ESTIMATE_MS = 180_000;
export const LIP_SYNC_ESTIMATE_MS = 120_000;

export function friendlyDuration(ms) {
  const min = Math.round(ms / 60000);
  if (ms < 60000) return 'under a minute';
  if (min < 60) return `about ${min} minute${min === 1 ? '' : 's'}`;
  const h = Math.floor(min / 60); const m = min % 60;
  return `about ${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} min` : ''}`;
}

/** Percent done and time left for a batch, from this run's own pace. */
export function batchProgress(p, now = Date.now()) {
  if (!p || !p.total) return null;
  const perItem = p.done > 0 ? Math.max(5000, (p.itemStartedAt - p.startedAt) / p.done) : p.estimateMs;
  const current = Math.min(0.95, Math.max(0, (now - p.itemStartedAt) / Math.max(1, perItem)));
  const fraction = Math.min(0.99, (p.done + current) / p.total);
  const leftMs = Math.max(0, (p.total - p.done - current) * perItem);
  return { percent: Math.round(fraction * 100), leftMs, label: friendlyDuration(leftMs) };
}

