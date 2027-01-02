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

// ---------------------------------------------------------------------------
// Final (paid) voices: ElevenLabs premade voices through MUAPI. The free
// Kokoro voice above is the draft voice; this is the one a finished episode
// uses. Recording happens on the server (app/api/maestro/voices).
// ElevenLabs premade voices (public voice library ids).
// Every id here was checked live on MUAPI's Eleven v3 dialogue (2027-01-02);
// Rachel and Aria are refused there, so they are not offered.
export const ELEVEN_VOICES = [
  { id: 'SAz9YHcvj6GT2YYXdXww', name: 'River', gender: 'f', age: 'young', accent: 'us', tone: 'calm' },
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', gender: 'f', age: 'young', accent: 'us', tone: 'soft' },
  { id: 'FGY2WhTYpPnrIDTdsKH5', name: 'Laura', gender: 'f', age: 'young', accent: 'us', tone: 'upbeat' },
  { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', gender: 'f', age: 'young', accent: 'us', tone: 'expressive' },
  { id: 'XrExE9yKIg1WjnnlVkGX', name: 'Matilda', gender: 'f', age: 'middle', accent: 'us', tone: 'warm' },
  { id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice', gender: 'f', age: 'middle', accent: 'uk', tone: 'confident' },
  { id: 'pFZP5JQG7iQjIQuC4Bku', name: 'Lily', gender: 'f', age: 'middle', accent: 'uk', tone: 'warm' },
  { id: 'N2lVS1w4EtoT3dr4eOWO', name: 'Callum', gender: 'm', age: 'middle', accent: 'us', tone: 'husky' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam', gender: 'm', age: 'young', accent: 'us', tone: 'energetic' },
  { id: 'bIHbv24MWmeRgasZH58o', name: 'Will', gender: 'm', age: 'young', accent: 'us', tone: 'friendly' },
  { id: 'iP95p4xoKVk53GoZ742B', name: 'Chris', gender: 'm', age: 'middle', accent: 'us', tone: 'casual' },
  { id: 'cjVigY5qzO86Huf0OWal', name: 'Eric', gender: 'm', age: 'middle', accent: 'us', tone: 'friendly' },
  { id: 'CwhRBWXzGAHq8TQ4Fs17', name: 'Roger', gender: 'm', age: 'middle', accent: 'us', tone: 'confident' },
  { id: 'nPczCjzI2devNBz1zQrb', name: 'Brian', gender: 'm', age: 'middle', accent: 'us', tone: 'deep' },
  { id: 'IKne3meq5aSn9XLyUdCD', name: 'Charlie', gender: 'm', age: 'middle', accent: 'au', tone: 'natural' },
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', gender: 'm', age: 'middle', accent: 'uk', tone: 'warm' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', gender: 'm', age: 'middle', accent: 'uk', tone: 'authoritative' },
  { id: 'pqHfZKP75CvOlQylNhV4', name: 'Bill', gender: 'm', age: 'old', accent: 'us', tone: 'trustworthy' },
];
const BY_ID = new Map(ELEVEN_VOICES.map((v) => [v.id, v]));
export const ELEVEN_VOICE_IDS = ELEVEN_VOICES.map((v) => v.id);

/** The acted voice a character speaks with: its chosen one, or a cast match. */
export function elevenVoiceFor(voiceInput = {}, name = '', role = '') {
  if (BY_ID.has(voiceInput.eleven)) return voiceInput.eleven;
  const gender = String(voiceInput.variant || 'm').startsWith('f') ? 'f' : 'm';
  const old = /grand|elder|old|retired|landlord|mentor|professor|boss|chief/i.test(role);
  const young = /kid|teen|student|young|courier|intern/i.test(role);
  const british = BRITISH.has(voiceInput.accent);
  let pool = ELEVEN_VOICES.filter((v) => v.gender === gender);
  const byAccent = pool.filter((v) => (british ? v.accent === 'uk' : v.accent !== 'uk'));
  if (byAccent.length) pool = byAccent;
  const byAge = pool.filter((v) => (old ? v.age !== 'young' : young ? v.age === 'young' : true));
  if (byAge.length) pool = byAge;
  return pool[parseInt(hash32(`${name}|${gender}`), 16) % pool.length].id;
}

export const elevenVoiceName = (id) => BY_ID.get(id)?.name || 'Voice';
const ACCENT_NAMES = { us: 'American', uk: 'British', au: 'Australian' };
const AGE_NAMES = { young: 'young', middle: 'adult', old: 'older' };
/** "Rachel (calm, young American woman)" */
export function elevenVoiceLabel(id) {
  const v = BY_ID.get(id);
  if (!v) return 'Voice';
  return `${v.name} (${v.tone}, ${AGE_NAMES[v.age]} ${ACCENT_NAMES[v.accent]} ${v.gender === 'f' ? 'woman' : 'man'})`;
}
/** Plain words for the Studio's video prompts (no brand or voice names). */
export function elevenVoiceWords(id) {
  const v = BY_ID.get(id);
  if (!v) return '';
  return `${v.tone} ${AGE_NAMES[v.age]} ${ACCENT_NAMES[v.accent]} ${v.gender === 'f' ? 'female' : 'male'} voice`;
}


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
