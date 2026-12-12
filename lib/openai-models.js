// OpenAI model ids used by the Director and the safe-rewrite helper.
//
// OpenAI shut down gpt-5, gpt-5-mini and o3 in the API on 2026-12-11. Every
// Director call then failed with 404 model_not_found ("Director service is
// temporarily unavailable"). A Railway variable that still names a retired id
// is mapped to its documented replacement here, so the site keeps working
// without anyone having to edit production configuration first.

export const DIRECTOR_DEFAULT_MODEL = 'gpt-6.2-sol';
export const REWRITE_DEFAULT_MODEL = 'gpt-6.1-terra';

export const RETIRED_MODEL_REPLACEMENTS = Object.freeze({
  'gpt-5': 'gpt-6.2-sol',
  'gpt-5-2025-08-07': 'gpt-6.2-sol',
  'gpt-5-mini': 'gpt-6.1-terra',
  'gpt-5-mini-2025-08-07': 'gpt-6.1-terra',
  o3: 'gpt-6.2-sol',
  'o3-pro': 'gpt-6.2-sol',
});

/** A configured model id, with retired ids replaced and blanks defaulted. */
export function liveModel(configured, fallback) {
  const id = typeof configured === 'string' ? configured.trim() : '';
  if (!id) return fallback;
  return RETIRED_MODEL_REPLACEMENTS[id] || id;
}

export const directorModel = (env = process.env) => liveModel(env.OPENAI_DIRECTOR_MODEL, DIRECTOR_DEFAULT_MODEL);
export const rewriteModel = (env = process.env) => liveModel(env.OPENAI_SAFE_REWRITE_MODEL, REWRITE_DEFAULT_MODEL);

/** Reasoning models take reasoning.effort; GPT-6.2 Sol rejects effort "none". */
export function isReasoningModel(model) {
  return /^(gpt-5|gpt-6|o\d)/i.test(String(model || ''));
}
