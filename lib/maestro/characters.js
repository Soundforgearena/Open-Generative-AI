// Professional reusable character assets for Toon Studio and CINEX ZERO.
//
// A character is a parametric rig (JSON), not a picture. The same rig draws
// the character in every shot, every episode and every pose, which is what
// makes toon continuity exact rather than "close enough": the asset carries a
// content hash, and a Production Bible locks the hash it was approved with.
//
// Coordinate system: feet at (0, 0), up is negative y, one unit = one pixel
// at 720p and scale 1. A default character is about 395 units tall.

import { arr, canonicalJson, clamp, escapeXml, hash32, isHex, rng, slug, text } from './util.js';
import { drawCharacter, HAND_POSES, HEAD_CENTER_Y, OUTLINE, VIEWS } from './toon/character-art.js';
import { ELEVEN_VOICE_IDS, KOKORO_VOICE_IDS } from './voices.js';

export { HAND_POSES, HEAD_CENTER_Y, OUTLINE, VIEWS };

export const RIG_SCHEMA_VERSION = 2;

export const HAIR_STYLES = ['short', 'long', 'bun', 'afro', 'spiky', 'curly', 'ponytail', 'bald', 'bob', 'buzz', 'locs', 'wavy'];
export const TOP_STYLES = ['tee', 'hoodie', 'jacket', 'dress', 'coat', 'suit', 'sweater', 'tank'];
export const BOTTOM_STYLES = ['pants', 'jeans', 'shorts', 'skirt'];
export const SHOE_STYLES = ['sneakers', 'boots', 'formal'];
export const ACCESSORIES = ['none', 'glasses', 'cap', 'scarf', 'headphones', 'beanie', 'earrings', 'bag', 'watch'];
export const EXPRESSIONS = ['neutral', 'happy', 'sad', 'angry', 'surprised', 'worried', 'smug', 'suspicious', 'embarrassed', 'bored', 'sarcastic', 'scared', 'content', 'determined'];
export const FACE_SHAPES = ['oval', 'round', 'square', 'heart', 'long'];
export const NOSE_STYLES = ['button', 'straight', 'broad', 'pointed', 'small'];
export const EYE_SHAPES = ['almond', 'round', 'narrow', 'big'];
export const BROW_WEIGHTS = ['medium', 'thin', 'thick'];
export const FACIAL_HAIR = ['none', 'stubble', 'beard', 'moustache', 'goatee'];
export const WALK_STYLES = ['relaxed', 'brisk', 'swagger', 'shuffle'];
export const POSTURES = ['upright', 'slouch', 'proud'];
export const ACCENTS = { us: 'en-us', uk: 'en-gb', scottish: 'en-gb-scotland', caribbean: 'en-029', received: 'en-gb-x-rp', northern: 'en-gb-x-gbclan' };
export const DELIVERIES = ['natural', 'calm', 'warm', 'energetic', 'dry', 'nervous'];
export const POSES = ['idle', 'talk', 'walk', 'wave', 'point', 'shrug', 'cheer', 'think', 'cross'];
export const VISEMES = ['rest', 'A', 'E', 'O', 'U', 'M', 'F'];

export const SKIN_TONES = ['#f6d3b3', '#eab48c', '#d29a6c', '#b57a4f', '#8d5a3b', '#6b3f28', '#4a2a1a'];
export const HAIR_COLORS = ['#1b1412', '#3b2416', '#6a3e1f', '#a8662c', '#d9a74a', '#c9c3bd', '#7b2f3a', '#2c3e7a'];
const OUTFIT_COLORS = ['#e4572e', '#2e86ab', '#f3a712', '#29335c', '#a1c181', '#7b4b94', '#e9d8a6', '#c8553d', '#3f88c5', '#44bba4', '#f2f4f3', '#22223b'];

const DEFAULT_RIG = Object.freeze({
  name: 'Unnamed',
  role: 'character',
  build: { height: 1, width: 1, headScale: 1 },
  skin: '#d29a6c',
  hair: { style: 'short', color: '#1b1412' },
  eyes: { color: '#3b2416' },
  outfit: { top: { style: 'tee', color: '#2e86ab', accent: '#f2f4f3' }, bottom: { color: '#29335c' }, shoes: { color: '#1d1a2b' } },
  accessory: 'none',
  voice: { pitch: 50, rate: 165, variant: 'm3' },
  personality: '',
  goal: '',
  flaw: '',
});

const pickEnum = (value, list, fallback) => (list.includes(value) ? value : fallback);
const colour = (value, fallback) => (isHex(value) ? value.toLowerCase() : fallback);
const num = (value, lo, hi, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
};

/** Fill in and clamp every field so a rig from any source draws safely. */
export function normalizeRig(input = {}) {
  const r = input && typeof input === 'object' ? input : {};
  const top = r.outfit?.top || {};
  return {
    schema: RIG_SCHEMA_VERSION,
    name: text(r.name, 60) || DEFAULT_RIG.name,
    role: text(r.role, 80) || DEFAULT_RIG.role,
    build: {
      height: num(r.build?.height, 0.7, 1.25, 1),
      width: num(r.build?.width, 0.75, 1.4, 1),
      headScale: num(r.build?.headScale, 0.85, 1.25, 1),
      shoulders: num(r.build?.shoulders, 0.8, 1.3, 1),
      hips: num(r.build?.hips, 0.8, 1.3, 1),
      waist: num(r.build?.waist, 0.8, 1.3, 1),
    },
    face: normalizeFace(r.face),
    skin: colour(r.skin, DEFAULT_RIG.skin),
    hair: { style: pickEnum(r.hair?.style, HAIR_STYLES, 'short'), color: colour(r.hair?.color, DEFAULT_RIG.hair.color) },
    eyes: { color: colour(r.eyes?.color, DEFAULT_RIG.eyes.color) },
    outfit: {
      top: {
        style: pickEnum(top.style, TOP_STYLES, 'tee'),
        color: colour(top.color, DEFAULT_RIG.outfit.top.color),
        accent: colour(top.accent, DEFAULT_RIG.outfit.top.accent),
      },
      bottom: { style: pickEnum(r.outfit?.bottom?.style, BOTTOM_STYLES, 'pants'), color: colour(r.outfit?.bottom?.color, DEFAULT_RIG.outfit.bottom.color) },
      shoes: { style: pickEnum(r.outfit?.shoes?.style, SHOE_STYLES, 'sneakers'), color: colour(r.outfit?.shoes?.color, DEFAULT_RIG.outfit.shoes.color) },
    },
    accessory: pickEnum(r.accessory, ACCESSORIES, 'none'),
    wardrobe: arr(r.wardrobe).slice(0, 8).map((v, i) => normalizeWardrobeItem(v, i)).filter(Boolean),
    voice: {
      pitch: Math.round(num(r.voice?.pitch, 0, 99, 50)),
      rate: Math.round(num(r.voice?.rate, 110, 230, 165)),
      variant: /^[mf][1-7]$/.test(r.voice?.variant || '') ? r.voice.variant : 'm3',
      accent: Object.hasOwn(ACCENTS, r.voice?.accent || '') ? r.voice.accent : 'us',
      ...(KOKORO_VOICE_IDS.includes(r.voice?.natural) ? { natural: r.voice.natural } : {}),
      ...(ELEVEN_VOICE_IDS.includes(r.voice?.eleven) ? { eleven: r.voice.eleven } : {}),
      delivery: pickEnum(r.voice?.delivery, DELIVERIES, 'natural'),
    },
    acting: {
      energy: Math.round(num(r.acting?.energy, 0, 1, 0.5) * 100) / 100,
      walk: pickEnum(r.acting?.walk, WALK_STYLES, 'relaxed'),
      posture: pickEnum(r.acting?.posture, POSTURES, 'upright'),
      signature: pickEnum(r.acting?.signature, POSES, 'talk'),
      mannerism: text(r.acting?.mannerism, 120),
    },
    references: arr(r.references).slice(0, 8).map(normalizeReference).filter(Boolean),
    personality: text(r.personality, 200),
    goal: text(r.goal, 200),
    flaw: text(r.flaw, 200),
  };
}

function normalizeFace(f = {}) {
  const v = f && typeof f === 'object' ? f : {};
  return {
    shape: pickEnum(v.shape, FACE_SHAPES, 'oval'),
    nose: pickEnum(v.nose, NOSE_STYLES, 'button'),
    eyes: pickEnum(v.eyes, EYE_SHAPES, 'almond'),
    brows: pickEnum(v.brows, BROW_WEIGHTS, 'medium'),
    lashes: Boolean(v.lashes),
    freckles: Boolean(v.freckles),
    facialHair: pickEnum(v.facialHair, FACIAL_HAIR, 'none'),
  };
}

/** One approved outfit in the character's wardrobe library. */
function normalizeWardrobeItem(v, i) {
  if (!v || typeof v !== 'object') return null;
  const top = v.outfit?.top || {};
  const id = slug(v.id || v.name || `look-${i + 1}`, 24) || `look-${i + 1}`;
  return {
    id,
    name: text(v.name, 40) || `Look ${i + 1}`,
    outfit: {
      top: { style: pickEnum(top.style, TOP_STYLES, 'tee'), color: colour(top.color, DEFAULT_RIG.outfit.top.color), accent: colour(top.accent, DEFAULT_RIG.outfit.top.accent) },
      bottom: { style: pickEnum(v.outfit?.bottom?.style, BOTTOM_STYLES, 'pants'), color: colour(v.outfit?.bottom?.color, DEFAULT_RIG.outfit.bottom.color) },
      shoes: { style: pickEnum(v.outfit?.shoes?.style, SHOE_STYLES, 'sneakers'), color: colour(v.outfit?.shoes?.color, DEFAULT_RIG.outfit.shoes.color) },
    },
    accessory: pickEnum(v.accessory, ACCESSORIES, 'none'),
  };
}

/**
 * A reference image of the character: an approved sheet made by the AI
 * generator or uploaded by the creator. Only our own media references and
 * https URLs are kept; the hash pins the exact image that was approved.
 */
function normalizeReference(v) {
  if (!v || typeof v !== 'object') return null;
  const url = text(v.url, 600);
  // local: images stay on the creator's device (IndexedDB), keyed by their hash.
  if (!/^(https:\/\/|media:r2:|local:[0-9a-f]{64}$)/.test(url)) return null;
  return {
    kind: pickEnum(v.kind, ['turnaround', 'expressions', 'portrait', 'pose', 'outfit'], 'portrait'),
    source: pickEnum(v.source, ['upload', 'ai', 'studio'], 'upload'),
    url,
    sha256: /^[0-9a-f]{64}$/.test(v.sha256 || '') ? v.sha256 : '',
    view: pickEnum(v.view, VIEWS, 'front'),
  };
}

/** The rig dressed in one of its wardrobe looks (or as-is if the id is unknown). */
export function withWardrobe(rigInput, lookId) {
  const rig = normalizeRig(rigInput);
  const look = rig.wardrobe.find((w) => w.id === lookId);
  if (!look) return rig;
  return { ...rig, outfit: look.outfit, accessory: look.accessory };
}

/** Content hash of everything that changes how the character looks or sounds. */
export function rigHash(rig) {
  const n = normalizeRig(rig);
  return hash32(canonicalJson({ ...n, personality: undefined, goal: undefined, flaw: undefined, role: undefined }));
}

/**
 * A reusable, versioned character asset. Re-saving an unchanged rig keeps the
 * same version; any visual or voice change bumps it, so a Bible can tell when a
 * shot was made with an older look.
 */
export function createCharacterAsset(input = {}, previous = null) {
  const rig = normalizeRig(input.rig || input);
  const hash = rigHash(rig);
  const prevVersion = Number(previous?.version) || 0;
  const unchanged = previous && previous.hash === hash;
  return {
    kind: 'cinex.character',
    asset_id: previous?.asset_id || input.asset_id || `chr_${slug(rig.name, 24)}_${hash.slice(0, 6)}`,
    version: unchanged ? prevVersion : prevVersion + 1,
    hash,
    rig,
    tags: arr(input.tags).map((t) => text(t, 30)).filter(Boolean).slice(0, 12),
  };
}

/** Deterministic original character from a seed (name + role), for the Showrunner. */
export function generateRig({ name, role = 'character', seed, gender } = {}) {
  const r = rng(`${seed || ''}:${name}:${role}`);
  const feminine = gender ? gender === 'f' : r.chance(0.5);
  const hairPool = feminine ? ['long', 'bun', 'curly', 'ponytail', 'afro', 'short'] : ['short', 'spiky', 'afro', 'curly', 'bald', 'short'];
  const topPool = feminine ? ['jacket', 'dress', 'hoodie', 'tee', 'coat'] : ['hoodie', 'jacket', 'tee', 'suit', 'coat'];
  const top = r.pick(OUTFIT_COLORS);
  let bottom = r.pick(OUTFIT_COLORS);
  if (bottom === top) bottom = '#29335c';
  const elder = /mentor|grand|boss|chief|professor|captain|mayor|elder|landlord|uncle|aunt/i.test(role);
  const tough = /cop|detective|guard|boxer|soldier|boss|villain|thug|chief|captain/i.test(role);
  return normalizeRig({
    name,
    role,
    build: {
      height: 0.94 + r.next() * 0.12,
      width: 0.9 + r.next() * 0.22,
      headScale: 0.96 + r.next() * 0.08,
      shoulders: feminine ? 0.9 + r.next() * 0.1 : 1 + r.next() * (tough ? 0.25 : 0.12),
      hips: feminine ? 1.02 + r.next() * 0.12 : 0.92 + r.next() * 0.08,
      waist: feminine ? 0.9 + r.next() * 0.1 : 0.96 + r.next() * 0.14,
    },
    face: {
      shape: r.pick(feminine ? ['oval', 'heart', 'round', 'oval'] : ['oval', 'square', 'long', 'round']),
      nose: r.pick(feminine ? ['button', 'small', 'straight'] : ['straight', 'broad', 'pointed', 'button']),
      eyes: r.pick(feminine ? ['almond', 'big', 'round'] : ['almond', 'narrow', 'round']),
      brows: feminine ? r.pick(['thin', 'medium']) : r.pick(['medium', 'thick']),
      lashes: feminine,
      freckles: r.chance(0.15),
      facialHair: feminine ? 'none' : r.pick(elder ? ['beard', 'moustache', 'none'] : ['none', 'none', 'stubble', 'goatee', 'none']),
    },
    skin: r.pick(SKIN_TONES),
    hair: { style: r.pick(hairPool), color: elder ? r.pick(['#c9c3bd', '#8a8580', '#3b2416']) : r.pick(HAIR_COLORS) },
    eyes: { color: r.pick(['#3b2416', '#1b1412', '#2c5f2d', '#2e5e8a', '#6a3e1f']) },
    outfit: {
      top: { style: r.pick(topPool), color: top, accent: r.pick(['#f2f4f3', '#f3a712', '#1d1a2b', '#e9d8a6']) },
      bottom: { style: r.pick(feminine ? ['jeans', 'pants', 'skirt', 'jeans'] : ['jeans', 'pants', 'jeans']), color: bottom },
      shoes: { style: r.pick(elder ? ['formal', 'boots'] : ['sneakers', 'sneakers', 'boots']), color: r.pick(['#1d1a2b', '#f2f4f3', '#7b2f3a', '#6a3e1f']) },
    },
    accessory: r.pick(elder ? ['glasses', 'scarf', 'none'] : ['none', 'none', 'glasses', 'cap', 'headphones', 'scarf', 'bag', 'watch']),
    voice: { pitch: feminine ? 55 + r.int(0, 25) : 20 + r.int(0, 25), rate: 150 + r.int(0, 35), variant: `${feminine ? 'f' : 'm'}${r.int(1, 4)}` },
    acting: {
      energy: elder ? 0.35 : 0.4 + r.next() * 0.5,
      walk: r.pick(elder ? ['relaxed', 'shuffle'] : tough ? ['brisk', 'swagger'] : ['relaxed', 'brisk', 'swagger']),
      posture: elder ? 'upright' : r.pick(['upright', 'upright', 'slouch', 'proud']),
      signature: r.pick(['point', 'shrug', 'cross', 'think', 'wave']),
    },
  });
}

// ---------------------------------------------------------------- drawing

/**
 * Pose a character for one frame (see toon/character-art.js for the state
 * fields). Always normalises first, so any rig draws safely.
 */
export function characterSvg(rigInput, state = {}) {
  return drawCharacter(normalizeRig(rigInput), state);
}
