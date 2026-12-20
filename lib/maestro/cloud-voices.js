// Studio-quality acted voices for Maestro: ElevenLabs Text to Dialogue v3,
// through MUAPI (the provider CineXVideo already uses; no new account).
// Pure helpers: voice casting, acting cues, the request body, pricing and
// splitting a recorded scene back into its lines. The server route does the
// paid calls (app/api/maestro/voices/route.js).
//
// MUAPI endpoint: POST /api/v1/elevenlabs-text-to-dialogue-v3
//   { dialogue: [{ text, voice_id }], stability }  ->  { request_id, cost }
// then GET /api/v1/predictions/{id}/result until status "completed".

import { arr } from './util.js';
import { elevenVoiceFor } from './voices.js';
import { normalizeRig } from './characters.js';
import { creditsForNewItem, MAESTRO_PRICING_DEFAULTS } from './pricing.js';
import { MARGIN_POLICY } from '../billing/margin-policy.js';

export const ELEVEN_DIALOGUE_MODEL = 'elevenlabs-text-to-dialogue-v3';
export const ELEVEN_CENTS_PER_1K = MAESTRO_PRICING_DEFAULTS.cloudVoiceCentsPer1kChars;
export const VOICE_MARGIN_BPS = MARGIN_POLICY.targetContributionMarginBps;
// Worst case reserved per scene recording (covers a per-request minimum).
export const ELEVEN_MAX_CENTS_PER_SCENE = 10;

export { ELEVEN_VOICES, ELEVEN_VOICE_IDS, elevenVoiceFor, elevenVoiceName, elevenVoiceLabel } from './voices.js';

// Eleven v3 audio tags: the acting direction for each line.
const TAGS = {
  happy: '[cheerfully]', sad: '[sadly]', angry: '[angrily]', surprised: '[surprised]', worried: '[nervously]',
  smug: '[smugly]', suspicious: '[suspiciously]', embarrassed: '[embarrassed]', bored: '[bored]',
  sarcastic: '[sarcastically]', scared: '[scared]', content: '[warmly]', determined: '[firmly]',
};
const DELIVERY = { calm: '[calmly]', warm: '[warmly]', energetic: '[excitedly]', dry: '[dryly]', nervous: '[nervously]' };

/** One line's text with its acting cue, for Eleven v3. */
export function actedText(line, voice = {}) {
  const text = String(line?.text || '').replace(/[[\]]/g, '').trim().slice(0, 500);
  if (!text) return '';
  const tag = TAGS[line?.expression] || DELIVERY[voice.delivery] || '';
  return tag ? `${tag} ${text}` : text;
}

/** Every scene's dialogue as MUAPI requests: [{ sceneId, lines, body }]. */
export function episodeDialogue(plan, episodeNumber) {
  const ep = arr(plan?.episodes).find((e) => e.number === episodeNumber);
  if (!ep) return [];
  const cast = Object.fromEntries(arr(plan.cast).map((c) => [c.id, c]));
  return arr(ep.scenes).map((sc) => {
    const lines = arr(sc.lines).filter((l) => String(l.text || '').trim());
    const dialogue = lines.map((l) => {
      const member = cast[l.speaker];
      const rig = normalizeRig(member?.rig);
      return { text: actedText(l, rig.voice), voice_id: elevenVoiceFor(rig.voice, member?.name || l.speaker, member?.role || '') };
    }).filter((d) => d.text);
    return { sceneId: sc.id, lines: lines.map((l) => ({ id: l.id, chars: String(l.text).length })), body: { dialogue, stability: 0.5 } };
  }).filter((s) => s.body.dialogue.length);
}

export function dialogueChars(requests) {
  return requests.reduce((a, r) => a + r.body.dialogue.reduce((b, d) => b + d.text.length, 0), 0);
}

/** Price shown before recording: typical (per character) and the most it can cost. */
export function voiceQuote(requests, { atCost = false } = {}) {
  const chars = dialogueChars(requests);
  const typicalCents = Math.max(0.1, (chars / 1000) * ELEVEN_CENTS_PER_1K);
  const maxCents = Math.max(typicalCents * 1.5, requests.length * ELEVEN_MAX_CENTS_PER_SCENE);
  const credits = (c) => (atCost ? Math.max(1, Math.ceil(c - 1e-9)) : creditsForNewItem(c, VOICE_MARGIN_BPS));
  return { scenes: requests.length, chars, typical_credits: credits(typicalCents), max_credits: credits(maxCents), typical_cents: typicalCents, max_cents: maxCents };
}

/** What is charged after recording: MUAPI's reported cost, never above the max. */
export function settledVoiceCredits(costCents, quote, { atCost = false } = {}) {
  const cents = Number.isFinite(costCents) && costCents > 0 ? costCents : quote.typical_cents;
  const credits = atCost ? Math.max(1, Math.ceil(cents - 1e-9)) : creditsForNewItem(cents, VOICE_MARGIN_BPS);
  return Math.min(credits, quote.max_credits);
}

/**
 * Splits one recorded scene (all its lines in one take) back into lines at
 * the longest pauses, so each line keeps its own timing and lip sync.
 * Returns [{ start, end }] in samples, one per line. Falls back to splitting
 * by each line's share of the characters when the pauses can't be found.
 */
export function splitTurns(samples, sampleRate, charsPerLine) {
  const n = charsPerLine.length;
  const len = samples.length;
  if (n <= 1 || !len) return [{ start: 0, end: len }];
  const win = Math.max(1, Math.round(sampleRate * 0.02));
  const frames = Math.floor(len / win);
  const rms = new Float32Array(frames);
  let peak = 0;
  for (let f = 0; f < frames; f += 1) {
    let s = 0;
    for (let i = f * win; i < (f + 1) * win; i += 1) s += samples[i] * samples[i];
    rms[f] = Math.sqrt(s / win);
    peak = Math.max(peak, rms[f]);
  }
  const quiet = peak * 0.06;
  const runs = [];
  let startF = -1;
  for (let f = 0; f <= frames; f += 1) {
    const silent = f < frames && rms[f] < quiet;
    if (silent && startF < 0) startF = f;
    if (!silent && startF >= 0) {
      if (startF > 0 && f < frames && f - startF >= 6) runs.push({ from: startF, to: f, length: f - startF });
      startF = -1;
    }
  }
  // Expected boundary positions from each line's share of the characters.
  const total = charsPerLine.reduce((a, b) => a + b, 0) || 1;
  const expected = [];
  let acc = 0;
  for (let i = 0; i < n - 1; i += 1) { acc += charsPerLine[i]; expected.push((acc / total) * frames); }
  const chosen = [];
  if (runs.length >= n - 1) {
    const used = new Set();
    for (const e of expected) {
      let best = -1;
      let score = -Infinity;
      runs.forEach((r, i) => {
        if (used.has(i)) return;
        const mid = (r.from + r.to) / 2;
        const s = r.length - Math.abs(mid - e) * 0.15;
        if (s > score) { score = s; best = i; }
      });
      used.add(best);
      chosen.push(Math.round((runs[best].from + runs[best].to) / 2));
    }
    chosen.sort((a, b) => a - b);
  } else {
    for (const e of expected) chosen.push(Math.round(e));
  }
  const cuts = [0, ...chosen.map((f) => f * win), len];
  return Array.from({ length: n }, (_, i) => ({ start: cuts[i], end: Math.max(cuts[i] + 1, cuts[i + 1]) }));
}
