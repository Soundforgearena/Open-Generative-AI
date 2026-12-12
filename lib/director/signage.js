// Writing in the frame must read like real footage: signs, posters, menus,
// screens, papers and labels show real, correctly spelled words that make
// sense for the place, or nothing readable at all. Pure: shared by the
// browser prompt builder and the server still/video jobs.

export const SIGN_RULE_MARK = 'Writing in frame:';

// Short, real words a location would plausibly show. Order matters: the
// first match wins, so specific places come before generic ones.
const PLACE_WORDS = [
  [/\b(caribbean|jamaica|carnival|street party|block party|rum)\b/i, ['RUM BAR', 'OPEN', 'JERK CHICKEN']],
  [/\b(dancehall|night ?club|club|disco|rave)\b/i, ['LIVE MUSIC', 'BAR', 'OPEN']],
  [/\b(diner|restaurant|cafe|café|coffee)\b/i, ['CAFE', 'OPEN', 'MENU']],
  [/\b(hospital|clinic|emergency|ward)\b/i, ['EMERGENCY', 'EXIT']],
  [/\b(police|precinct|station house)\b/i, ['POLICE', 'EXIT']],
  [/\b(school|classroom|campus|university)\b/i, ['LIBRARY', 'EXIT']],
  [/\b(office|corporate|boardroom|reception)\b/i, ['RECEPTION', 'EXIT']],
  [/\b(gas station|petrol|garage)\b/i, ['GAS', 'OPEN']],
  [/\b(market|shop|store|mall|boutique)\b/i, ['OPEN', 'SALE']],
  [/\b(subway|metro|train|platform)\b/i, ['EXIT', 'TRAINS']],
  [/\b(street|city|downtown|alley|neighbou?rhood|bar)\b/i, ['OPEN', 'BAR', 'PHARMACY']],
];

const clean = (w) => String(w || '').replace(/[^\p{L}\p{N} &'!.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24);

/** Creator-chosen sign words ("Act Normal Now, Rum Bar"), at most three. */
export function parseSignText(value) {
  return String(value || '').split(/[,\n;]/).map(clean).filter(Boolean).slice(0, 3);
}

/**
 * The words signs may show here: the creator's own words first, then words
 * that suit the place. Words already written into the prompt by the Studio
 * (Writing in frame: "X", "Y") are reused so the server keeps the same text.
 */
const WRITTEN_BEFORE = /\b(?:sign|signs|signage|poster|banner|board|billboard|label|screen|neon|card|graffiti|shirt|t-shirt|note|letter|text|message|plate|tag|marquee|menu|headline|caption|tattoo|logo)\b[^.]{0,20}$/i;

export function signWords(scenePrompt = '', signText = '') {
  const own = parseSignText(signText);
  if (own.length) return own;
  const marked = String(scenePrompt).match(/Writing in frame:[^.]*?((?:"[^"]{1,24}"(?:,\s*)?)+)/);
  if (marked) return [...marked[1].matchAll(/"([^"]{1,24})"/g)].map((m) => clean(m[1])).filter(Boolean).slice(0, 3);
  if (/Writing in frame: no readable writing/.test(String(scenePrompt))) return [];
  // Words the description itself puts on a sign: a bar sign reading "RUM BAR".
  // "saying" or "says" counts only after a written thing (a sign saying
  // "OPEN"); after a person it is spoken dialogue, which is never lettered.
  const text = String(scenePrompt);
  const named = [...text.matchAll(/\b(reading|reads|that says|says|saying|labelled|labeled)\s+["\u201c]([^"\u201d]{1,24})["\u201d]/gi)]
    .filter((m) => !/say/i.test(m[1]) || WRITTEN_BEFORE.test(text.slice(Math.max(0, m.index - 40), m.index)))
    .map((m) => clean(m[2])).filter(Boolean);
  if (named.length) return [...new Set(named)].slice(0, 3);
  // Nothing asked for: no readable writing at all. Image models garble
  // lettering they invent, so the safest frame has none (prevention, not repair).
  return [];
}

/** Short real words that suit a place, for creators who want signage ideas. */
export function suggestedSignWords(scenePrompt = '') {
  const hit = PLACE_WORDS.find(([re]) => re.test(scenePrompt));
  return hit ? hit[1] : [];
}

/** The rule every image and video prompt carries. */
export function textRule(words = []) {
  if (!words.length) {
    return `${SIGN_RULE_MARK} no readable writing anywhere. Signs, posters, menus, screens and labels are blank, plain colour, turned away or softly out of focus, and lit signs are glowing shapes without letters. Never invented letters, gibberish, mirrored or warped writing.`;
  }
  const list = words.map((w) => `"${w}"`).join(', ');
  return `${SIGN_RULE_MARK} any sign, poster, menu, screen, paper or label shows only these real, correctly spelled words: ${list}, in clean, simple lettering that fits the place. All other writing is out of focus, turned away or out of frame. Never invented letters, gibberish, mirrored or warped writing.`;
}

/** Motion prompts: writing must not melt or change while the camera moves. */
export const TEXT_MOTION_RULE = 'Any signs and writing stay exactly as in the first frame: sharp, unchanged and correctly spelled.';
