// Checks a finished take (three frames) once per job before it is charged or
// shown. Concurrent polls of the same job wait instead of checking twice.

import { moderate } from './moderate.js';
import { takeFrames } from './frames.js';

const results = new Map(); // job id -> { at, verdict }
const inFlight = new Set();
const KEEP_MS = 30 * 60_000;

export async function checkTakeOnce(jobId, url, { frames = takeFrames, check = moderate, quality = null, now = () => Date.now() } = {}) {
  // Keyed by job and take: an automatic remake of the same job is a new take.
  const key = `${jobId}|${url}`;
  const hit = results.get(key);
  if (hit && now() - hit.at < KEEP_MS) return hit.verdict;
  if (inFlight.has(key)) return { pending: true };
  inFlight.add(key);
  try {
    let verdict;
    try {
      const imageUrls = await frames(url);
      verdict = imageUrls.length ? await check({ imageUrls }) : { allowed: true, unchecked: true, reason: 'no_frames', categories: [], labels: [], top: {} };
      // Realism check on the same frames (only for a take that is allowed).
      if (quality && verdict.allowed && imageUrls.length) verdict = { ...verdict, quality: await quality({ imageUrls }) };
    } catch (error) {
      verdict = { allowed: true, unchecked: true, reason: 'frames_failed', categories: [], labels: [], top: {} };
      console.error('take frames failed', error?.message);
    }
    results.set(key, { at: now(), verdict });
    for (const [k, v] of results) if (now() - v.at > KEEP_MS) results.delete(k);
    return verdict;
  } finally {
    inFlight.delete(key);
  }
}
