// Real people in a prompt (actors, singers, athletes, public figures, or a
// character described as played by a real actor) are swapped for original
// characters before anything is generated, so the creator keeps going
// instead of hitting a block. The role, look, wardrobe, mood and action stay;
// only the identity changes. Free to the user (a small model call the
// platform covers). If the check can't run, the prompt is used unchanged.

import { rewriteModel } from '../openai-models.js';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    real_people: { type: 'array', items: { type: 'string' } },
    rewritten: { type: 'string' },
  },
  required: ['real_people', 'rewritten'],
};

/** Instruction for the swap. Exported for tests. */
export function swapBrief(text) {
  return [
    'You check scene descriptions for an AI film studio before they are generated.',
    'Find every real, identifiable person named or clearly described: actors, musicians, athletes, politicians, influencers and other public figures, including a fictional role tied to a real actor ("Blade, portrayed by Wesley Snipes", "Tony Stark as played by Robert Downey Jr.").',
    'If there are none, return real_people as an empty list and rewritten exactly equal to the input.',
    'Otherwise rewrite the description, replacing each real person (and any franchise character name tied to them) with an original character: give the character a new first name and a short physical description that keeps the role, archetype, age range, wardrobe style, attitude and action, but does not resemble or name the real person. Never mention the real person or their films.',
    'Keep everything else word for word: setting, light, camera, mood, action, quoted dialogue, sign words. Same language, about the same length. Return the real names you replaced in real_people.',
    '',
    String(text || '').slice(0, 2400),
  ].join('\n');
}

function outputText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) return data.output_text;
  return (data?.output || []).flatMap((o) => o.content || []).map((c) => (typeof c.text === 'string' ? c.text : '')).join('');
}

const CACHE = new Map(); // prompt -> result, so the still and its video agree
const CACHE_MAX = 500;

/**
 * Returns { text, swapped: string[] }. `swapped` lists the real people that
 * were replaced (empty when the text was already original).
 */
export async function swapRealPeople(text, { fetchImpl = fetch, apiKey = process.env.OPENAI_API_KEY, model = rewriteModel(), timeoutMs = 12_000 } = {}) {
  const input = String(text || '');
  if (!input.trim() || !apiKey) return { text: input, swapped: [] };
  if (CACHE.has(input)) return CACHE.get(input);
  let result = { text: input, swapped: [] };
  try {
    const res = await fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        reasoning: { effort: 'low' },
        max_output_tokens: 2000,
        input: [{ role: 'user', content: swapBrief(input) }],
        text: { format: { type: 'json_schema', name: 'likeness_swap', strict: true, schema: SCHEMA } },
      }),
    });
    if (!res.ok) { console.warn('likeness swap unavailable', res.status); return result; }
    const parsed = JSON.parse(outputText(await res.json()) || '{}');
    const people = (Array.isArray(parsed.real_people) ? parsed.real_people : []).map((n) => String(n).trim()).filter(Boolean).slice(0, 8);
    const rewritten = String(parsed.rewritten || '').trim();
    // Only accept a real rewrite: something was found and the text changed.
    if (people.length && rewritten && rewritten !== input.trim()) result = { text: rewritten.slice(0, 2400), swapped: people };
  } catch (error) {
    console.warn('likeness swap failed to run', error?.message);
    return result;
  }
  if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value);
  CACHE.set(input, result);
  if (result.swapped.length) CACHE.set(result.text, { text: result.text, swapped: [] });
  return result;
}

/** The small note shown instead of a block. */
export function swapNotice(swapped) {
  if (!swapped?.length) return '';
  const names = swapped.length === 1 ? swapped[0] : `${swapped.slice(0, -1).join(', ')} and ${swapped[swapped.length - 1]}`;
  return `We swapped ${names} for an original character so your scene can be made. The look, role and action are kept.`;
}
