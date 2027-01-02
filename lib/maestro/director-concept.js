// AI Director help on the Maestro page (cloud/hybrid, paid, price shown first).
//
//   maestro_concept    a rough idea in -> title, premise, genre, episode count,
//                      runtime, episode ideas and a full cast with looks
//   maestro_character  a description in -> one character's complete look,
//                      voice and acting profile
//
// The Director only fills in fields. Every value it returns is checked here
// against the same enums and limits the Character Studio uses, so an answer
// can never produce a rig the renderer cannot draw. Unknown or unsafe values
// fall back to defaults. CINEX ZERO never calls this.

import { arr, isHex, text } from './util.js';
import {
  ACCENTS,
  ACCESSORIES,
  BOTTOM_STYLES,
  BROW_WEIGHTS,
  DELIVERIES,
  EYE_SHAPES,
  FACE_SHAPES,
  FACIAL_HAIR,
  HAIR_STYLES,
  NOSE_STYLES,
  normalizeRig,
  POSES,
  POSTURES,
  SHOE_STYLES,
  SKIN_TONES,
  TOP_STYLES,
  WALK_STYLES,
} from './characters.js';
import { GENRES } from './showrunner.js';

export const MAESTRO_CONCEPT_KIND = 'maestro_concept';
export const MAESTRO_CHARACTER_KIND = 'maestro_character';
const BUILDS = ['slim', 'average', 'broad', 'curvy', 'tall', 'short', 'stocky'];

const str = { type: 'string' };
const en = (list) => ({ type: 'string', enum: list });
const obj = (properties) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });

export const LOOK_SCHEMA = obj({
  presents: en(['feminine', 'masculine', 'neutral']),
  build: en(BUILDS),
  skin_tone: en(['very light', 'light', 'light-medium', 'medium', 'medium-deep', 'deep', 'very deep']),
  hair_style: en(HAIR_STYLES),
  hair_color: str,
  eye_color: str,
  face_shape: en(FACE_SHAPES),
  nose: en(NOSE_STYLES),
  eyes: en(EYE_SHAPES),
  brows: en(BROW_WEIGHTS),
  facial_hair: en(FACIAL_HAIR),
  freckles: { type: 'boolean' },
  top_style: en(TOP_STYLES),
  top_color: str,
  accent_color: str,
  bottom_style: en(BOTTOM_STYLES),
  bottom_color: str,
  shoes_style: en(SHOE_STYLES),
  shoes_color: str,
  accessory: en(ACCESSORIES),
  voice_accent: en(Object.keys(ACCENTS)),
  voice_delivery: en(DELIVERIES),
  voice_pitch: en(['low', 'mid', 'high']),
  energy: en(['low', 'natural', 'big']),
  walk: en(WALK_STYLES),
  posture: en(POSTURES),
  signature_gesture: en(POSES),
  mannerism: str,
});

const CAST_SCHEMA = obj({ name: str, role: str, goal: str, flaw: str, personality: str, look: LOOK_SCHEMA });

export const MAESTRO_CONCEPT_SCHEMA = obj({
  title: str,
  premise: str,
  genre: en(GENRES),
  episodes: { type: 'integer' },
  episode_seconds: { type: 'integer' },
  tone: str,
  cast: { type: 'array', items: CAST_SCHEMA },
  episode_ideas: { type: 'array', items: obj({ title: str, idea: str }) },
});

export const MAESTRO_CHARACTER_SCHEMA = obj({ character: CAST_SCHEMA });

export const LOOK_RULES =
  'Colours are 6-digit hex like #2e86ab. Pick looks that read instantly in silhouette and differ clearly between cast members ' +
  '(different hair shapes, outfit colours and builds). Original characters only: no real people, celebrities or existing cartoon characters, no brands or logos.';

export const MAESTRO_CONCEPT_BRIEF =
  'You are the showrunner for a short animated series made with a 2D toon rig. From the creator\'s rough idea, fill in a complete, ' +
  'original series concept: a clear title, a one-to-two sentence premise with a want and an obstacle, the best genre, 1-6 episodes of 30-120 seconds, ' +
  'a tone note, two to four cast members (the lead first) with goals, flaws and one-line personalities, and one idea per episode that escalates. ' +
  `Keep what the creator already decided. ${LOOK_RULES}`;

export const MAESTRO_CHARACTER_BRIEF =
  'You are the character designer for a 2D animated series. From the creator\'s description, design one original character: name, role, goal, flaw, ' +
  `personality, and a complete look, voice and acting profile that matches the description as closely as the options allow. ${LOOK_RULES}`;

const SKIN_BY_TONE = { 'very light': 0, light: 1, 'light-medium': 2, medium: 3, 'medium-deep': 4, deep: 5, 'very deep': 6 };
const hex = (v, fallback) => (isHex(v) ? v.toLowerCase() : fallback);
const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);

/** Turn a Director "look" into a full, safe rig. */
export function lookToRig(look = {}, { name = 'Character', role = 'character', goal = '', flaw = '', personality = '' } = {}) {
  const l = look && typeof look === 'object' ? look : {};
  const fem = l.presents === 'feminine';
  const build = pick(l.build, BUILDS, 'average');
  const b = {
    slim: { width: 0.9, shoulders: 0.94, hips: 0.95 },
    average: { width: 1, shoulders: 1, hips: 1 },
    broad: { width: 1.12, shoulders: 1.2, hips: 1 },
    curvy: { width: 1.04, shoulders: 0.94, hips: 1.2, waist: 0.9 },
    tall: { width: 0.96, height: 1.12 },
    short: { width: 1, height: 0.88 },
    stocky: { width: 1.2, shoulders: 1.12, hips: 1.08, waist: 1.15, height: 0.94 },
  }[build];
  const pitch = { low: fem ? 45 : 18, mid: fem ? 62 : 35, high: fem ? 80 : 52 }[l.voice_pitch] ?? (fem ? 62 : 35);
  return normalizeRig({
    name: text(name, 60),
    role: text(role, 80),
    goal: text(goal, 200),
    flaw: text(flaw, 200),
    personality: text(personality, 200),
    build: { height: b.height || 1, width: b.width || 1, headScale: 1, shoulders: b.shoulders || (fem ? 0.94 : 1.05), hips: b.hips || (fem ? 1.08 : 0.96), waist: b.waist || 1 },
    skin: SKIN_TONES[SKIN_BY_TONE[l.skin_tone] ?? 3],
    hair: { style: pick(l.hair_style, HAIR_STYLES, 'short'), color: hex(l.hair_color, '#1b1412') },
    eyes: { color: hex(l.eye_color, '#3b2416') },
    face: {
      shape: pick(l.face_shape, FACE_SHAPES, 'oval'),
      nose: pick(l.nose, NOSE_STYLES, 'button'),
      eyes: pick(l.eyes, EYE_SHAPES, 'almond'),
      brows: pick(l.brows, BROW_WEIGHTS, 'medium'),
      lashes: fem,
      freckles: l.freckles === true,
      facialHair: pick(l.facial_hair, FACIAL_HAIR, 'none'),
    },
    outfit: {
      top: { style: pick(l.top_style, TOP_STYLES, 'tee'), color: hex(l.top_color, '#2e86ab'), accent: hex(l.accent_color, '#f2f4f3') },
      bottom: { style: pick(l.bottom_style, BOTTOM_STYLES, 'pants'), color: hex(l.bottom_color, '#29335c') },
      shoes: { style: pick(l.shoes_style, SHOE_STYLES, 'sneakers'), color: hex(l.shoes_color, '#1d1a2b') },
    },
    accessory: pick(l.accessory, ACCESSORIES, 'none'),
    voice: { pitch, rate: l.voice_delivery === 'energetic' ? 185 : l.voice_delivery === 'calm' ? 150 : 165, variant: `${fem ? 'f' : 'm'}${l.voice_delivery === 'warm' ? 2 : 3}`, accent: pick(l.voice_accent, Object.keys(ACCENTS), 'us'), delivery: pick(l.voice_delivery, DELIVERIES, 'natural') },
    acting: {
      energy: { low: 0.25, natural: 0.5, big: 0.85 }[l.energy] ?? 0.5,
      walk: pick(l.walk, WALK_STYLES, 'relaxed'),
      posture: pick(l.posture, POSTURES, 'upright'),
      signature: pick(l.signature_gesture, POSES, 'talk'),
      mannerism: text(l.mannerism, 120),
    },
  });
}

function castEntry(c) {
  if (!c || typeof c !== 'object') return null;
  const name = text(c.name, 40);
  if (!name) return null;
  const role = text(c.role, 60) || 'character';
  return { name, role, goal: text(c.goal, 160), flaw: text(c.flaw, 160), personality: text(c.personality, 160), rig: lookToRig(c.look, { name, role, goal: c.goal, flaw: c.flaw, personality: c.personality }), source: 'ai' };
}

/** Director concept -> the Showrunner form (premise, genre, episodes, cast with rigs). */
export function normalizeMaestroConcept(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const premise = text(raw.premise, 600);
  if (!premise) return null;
  const cast = arr(raw.cast).map(castEntry).filter(Boolean).slice(0, 4);
  return {
    title: text(raw.title, 80),
    premise,
    genre: GENRES.includes(raw.genre) ? raw.genre : '',
    episodes: Math.max(1, Math.min(6, Math.round(Number(raw.episodes) || 2))),
    episodeSeconds: Math.max(30, Math.min(120, Math.round((Number(raw.episode_seconds) || 75) / 5) * 5)),
    tone: text(raw.tone, 200),
    cast,
    episodeIdeas: arr(raw.episode_ideas).slice(0, 6).map((e) => ({ title: text(e?.title, 80), idea: text(e?.idea, 300) })).filter((e) => e.idea),
  };
}

export function normalizeMaestroCharacter(raw) {
  return castEntry(raw?.character);
}

/** What the page sends with a concept request: the idea plus anything already decided. */
export function maestroConceptText({ idea, premise, genre, episodes, episodeSeconds, cast } = {}) {
  return JSON.stringify({
    idea: text(idea, 1500),
    already_decided: {
      premise: text(premise, 600),
      genre: text(genre, 20),
      episodes: Number(episodes) || null,
      episode_seconds: Number(episodeSeconds) || null,
      cast: arr(cast).filter((c) => c?.name).map((c) => ({ name: text(c.name, 40), role: text(c.role, 60) })),
    },
  }).slice(0, 6000);
}
