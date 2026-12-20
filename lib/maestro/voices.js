// Natural voices for Maestro: Kokoro-82M (Apache-2.0), an open-source
// neural text-to-speech model that runs on the creator's own device, in the
// browser (WebAssembly) or in Node. Free: no API, no account, no credits.
// The model files download once from Hugging Face and are then cached.

import { hash32 } from './util.js';

export const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const KOKORO_SAMPLE_RATE = 24000;

// Voices by accent and gender, best-sounding first.
export const KOKORO_VOICES = {
  us: {
    f: ['af_heart', 'af_bella', 'af_nicole', 'af_sarah', 'af_nova', 'af_sky', 'af_jessica', 'af_river', 'af_aoede', 'af_kore', 'af_alloy'],
    m: ['am_michael', 'am_fenrir', 'am_puck', 'am_adam', 'am_eric', 'am_liam', 'am_onyx', 'am_echo'],
  },
  gb: {
    f: ['bf_emma', 'bf_isabella', 'bf_alice', 'bf_lily'],
    m: ['bm_george', 'bm_fable', 'bm_lewis', 'bm_daniel'],
  },
};

export const KOKORO_VOICE_IDS = [...new Set(Object.values(KOKORO_VOICES).flatMap((g) => [...g.f, ...g.m]))];

const VOICE_LABELS = {
  af_heart: 'Heart (warm, US)', af_bella: 'Bella (bright, US)', af_nicole: 'Nicole (soft, US)', af_sarah: 'Sarah (clear, US)',
  af_nova: 'Nova (crisp, US)', af_sky: 'Sky (young, US)', af_jessica: 'Jessica (US)', af_river: 'River (US)', af_aoede: 'Aoede (US)',
  af_kore: 'Kore (US)', af_alloy: 'Alloy (US)', am_michael: 'Michael (warm, US)', am_fenrir: 'Fenrir (deep, US)', am_puck: 'Puck (playful, US)',
  am_adam: 'Adam (US)', am_eric: 'Eric (US)', am_liam: 'Liam (young, US)', am_onyx: 'Onyx (low, US)', am_echo: 'Echo (US)',
  bf_emma: 'Emma (British)', bf_isabella: 'Isabella (British)', bf_alice: 'Alice (British)', bf_lily: 'Lily (British)',
  bm_george: 'George (British)', bm_fable: 'Fable (British)', bm_lewis: 'Lewis (British)', bm_daniel: 'Daniel (British)',
};
export const voiceLabel = (id) => VOICE_LABELS[id] || id;

const BRITISH = new Set(['uk', 'scottish', 'received', 'northern']);

/**
 * The natural voice a character speaks with: its chosen one, or one picked
 * from its accent and voice variant, stable for the character's name.
 */
export function kokoroVoiceFor(voice = {}, name = '') {
  if (KOKORO_VOICE_IDS.includes(voice.natural)) return voice.natural;
  const group = KOKORO_VOICES[BRITISH.has(voice.accent) ? 'gb' : 'us'];
  const list = String(voice.variant || 'm').startsWith('f') ? group.f : group.m;
  return list[parseInt(hash32(`${name}|${voice.variant || ''}`), 16) % list.length];
}

/** Speaking speed for Kokoro (1 = normal) from the rig's words-per-minute. */
export function kokoroSpeed(voice = {}) {
  const rate = Number(voice.rate) || 165;
  return Math.min(1.25, Math.max(0.8, Math.round((rate / 165) * 100) / 100));
}
