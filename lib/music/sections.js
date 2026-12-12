// Picks the stretch of a song that best fits an episode, the way an editor
// would: quiet music under quiet scenes, the big part of the track under the
// big moments, a lively excerpt rather than a long intro, and an entry on a
// beat where the music lifts. Pure: numbers in, a start time out.
//
// `curve` is loudness every 100 ms (lib/music/energy.js loudnessCurve).
// `scenes` are [{ seconds, intensity }] in order; intensity is the Director's
// 1-10 scene strength (6 when unknown).

const HOP_MS = 100;
const STEP_MS = 250;
const ENTRY_MS = 2_000;

export const SECTION_WEIGHTS = Object.freeze({ fit: 0.45, shape: 0.2, engage: 0.2, entry: 0.15 });

/** Each 100 ms frame as a 0-1 percentile of the whole song, lightly smoothed. */
export function energyRanks(curve) {
  const n = curve?.length || 0;
  if (!n) return new Float32Array(0);
  const order = Array.from(curve, (v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const rank = new Float32Array(n);
  order.forEach(([, i], r) => { rank[i] = n > 1 ? r / (n - 1) : 0.5; });
  // 1 s moving average, so a single drum hit doesn't count as a section.
  const out = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    sum += rank[i];
    if (i >= 10) sum -= rank[i - 10];
    out[i] = sum / Math.min(i + 1, 10);
  }
  return out;
}

function meanRange(ranks, startMs, endMs) {
  const a = Math.max(0, Math.floor(startMs / HOP_MS));
  const b = Math.min(ranks.length, Math.max(a + 1, Math.ceil(endMs / HOP_MS)));
  if (!(b > a)) return null;
  let s = 0;
  for (let i = a; i < b; i += 1) s += ranks[i];
  return s / (b - a);
}

function correlation(x, y) {
  const n = x.length;
  if (n < 3) return 0;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0; let sxx = 0; let syy = 0;
  for (let i = 0; i < n; i += 1) {
    sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2;
  }
  return sxx > 1e-9 && syy > 1e-9 ? sxy / Math.sqrt(sxx * syy) : 0;
}

const target = (intensity) => {
  const v = Number(intensity);
  return ((Number.isFinite(v) ? Math.min(10, Math.max(1, v)) : 6) - 1) / 9;
};

/** Score one start time (higher is better). Exported for tests. */
export function scoreStart(ranks, startMs, scenes) {
  let t = startMs;
  const energies = [];
  for (const scene of scenes) {
    const len = Math.max(0, Number(scene.seconds) || 0) * 1000;
    energies.push(meanRange(ranks, t, t + len) ?? 0.5);
    t += len;
  }
  const targets = scenes.map((s) => target(s.intensity));
  const fit = 1 - energies.reduce((sum, e, i) => sum + Math.abs(e - targets[i]), 0) / energies.length;
  // Rise and fall in step with the scenes. Only counts when the music really
  // changes: a flat excerpt's tiny wobbles can correlate perfectly.
  const mean = energies.reduce((a, b) => a + b, 0) / energies.length;
  const spread = Math.sqrt(energies.reduce((a, e) => a + (e - mean) ** 2, 0) / energies.length);
  const shape = Math.max(0, correlation(energies, targets)) * Math.min(1, spread / 0.15);
  const engage = meanRange(ranks, startMs, t) ?? 0.5;
  const before = startMs >= ENTRY_MS ? meanRange(ranks, startMs - ENTRY_MS, startMs) : 0;
  const after = meanRange(ranks, startMs, startMs + ENTRY_MS) ?? 0;
  const entry = startMs === 0 ? Math.max(0, after - 0.5) : Math.max(0, Math.min(1, (after - before) * 2));
  const w = SECTION_WEIGHTS;
  return w.fit * fit + w.shape * shape + w.engage * engage + w.entry * entry;
}

/**
 * Best start for the music under these scenes.
 * Returns { startMs, endMs, score, used: 'whole' | 'section' }.
 * `beat` = { bpm, firstBeatMs } snaps every candidate onto the beat grid.
 */
export function pickMusicSection({ curve, songMs, scenes, beat = null }) {
  const totalMs = scenes.reduce((sum, s) => sum + Math.max(0, Number(s.seconds) || 0) * 1000, 0);
  const ranks = energyRanks(curve);
  const lastStart = Math.min(Number(songMs) || 0, ranks.length * HOP_MS) - totalMs;
  if (!(totalMs > 0) || !ranks.length || lastStart < STEP_MS) {
    return { startMs: 0, endMs: Math.round(totalMs), score: null, used: 'whole' };
  }
  const starts = [];
  const bpm = Number(beat?.bpm);
  if (bpm >= 40 && bpm <= 240) {
    const period = 60_000 / bpm;
    for (let s = Number(beat.firstBeatMs) || 0; s <= lastStart; s += period) starts.push(Math.round(s));
  }
  if (starts.length < 2) for (let s = 0; s <= lastStart; s += STEP_MS) starts.push(s);
  let best = { startMs: 0, score: -Infinity };
  for (const s of starts) {
    const score = scoreStart(ranks, s, scenes);
    if (score > best.score + 1e-6) best = { startMs: s, score };
  }
  return { startMs: best.startMs, endMs: Math.round(best.startMs + totalMs), score: Math.round(best.score * 1000) / 1000, used: 'section' };
}
