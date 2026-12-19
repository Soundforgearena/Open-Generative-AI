// Professional reusable character assets for Toon Studio and CINEX ZERO.
//
// A character is a parametric rig (JSON), not a picture. The same rig draws
// the character in every shot, every episode and every pose, which is what
// makes toon continuity exact rather than "close enough": the asset carries a
// content hash, and a Production Bible locks the hash it was approved with.
//
// Coordinate system: feet at (0, 0), up is negative y, one unit = one pixel
// at 720p and scale 1. A default character is about 395 units tall.

import { arr, canonicalJson, clamp, escapeXml, hash32, isHex, mixHex, rng, slug, text } from './util.js';

export const RIG_SCHEMA_VERSION = 1;
export const OUTLINE = '#1d1a2b';

export const HAIR_STYLES = ['short', 'long', 'bun', 'afro', 'spiky', 'curly', 'ponytail', 'bald'];
export const TOP_STYLES = ['tee', 'hoodie', 'jacket', 'dress', 'coat', 'suit'];
export const ACCESSORIES = ['none', 'glasses', 'cap', 'scarf', 'headphones'];
export const EXPRESSIONS = ['neutral', 'happy', 'sad', 'angry', 'surprised', 'worried', 'smug'];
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
    },
    skin: colour(r.skin, DEFAULT_RIG.skin),
    hair: { style: pickEnum(r.hair?.style, HAIR_STYLES, 'short'), color: colour(r.hair?.color, DEFAULT_RIG.hair.color) },
    eyes: { color: colour(r.eyes?.color, DEFAULT_RIG.eyes.color) },
    outfit: {
      top: {
        style: pickEnum(top.style, TOP_STYLES, 'tee'),
        color: colour(top.color, DEFAULT_RIG.outfit.top.color),
        accent: colour(top.accent, DEFAULT_RIG.outfit.top.accent),
      },
      bottom: { color: colour(r.outfit?.bottom?.color, DEFAULT_RIG.outfit.bottom.color) },
      shoes: { color: colour(r.outfit?.shoes?.color, DEFAULT_RIG.outfit.shoes.color) },
    },
    accessory: pickEnum(r.accessory, ACCESSORIES, 'none'),
    voice: {
      pitch: Math.round(num(r.voice?.pitch, 0, 99, 50)),
      rate: Math.round(num(r.voice?.rate, 110, 230, 165)),
      variant: /^[mf][1-7]$/.test(r.voice?.variant || '') ? r.voice.variant : 'm3',
    },
    personality: text(r.personality, 200),
    goal: text(r.goal, 200),
    flaw: text(r.flaw, 200),
  };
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
  return normalizeRig({
    name,
    role,
    build: { height: 0.92 + r.next() * 0.16, width: 0.88 + r.next() * 0.3, headScale: 0.95 + r.next() * 0.12 },
    skin: r.pick(SKIN_TONES),
    hair: { style: r.pick(hairPool), color: elder ? r.pick(['#c9c3bd', '#8a8580', '#3b2416']) : r.pick(HAIR_COLORS) },
    eyes: { color: r.pick(['#3b2416', '#1b1412', '#2c5f2d', '#2e5e8a', '#6a3e1f']) },
    outfit: { top: { style: r.pick(topPool), color: top, accent: r.pick(['#f2f4f3', '#f3a712', '#1d1a2b', '#e9d8a6']) }, bottom: { color: bottom }, shoes: { color: r.pick(['#1d1a2b', '#f2f4f3', '#7b2f3a', '#6a3e1f']) } },
    accessory: r.pick(elder ? ['glasses', 'scarf', 'none'] : ['none', 'none', 'glasses', 'cap', 'headphones', 'scarf']),
    voice: { pitch: feminine ? 55 + r.int(0, 25) : 20 + r.int(0, 25), rate: 150 + r.int(0, 35), variant: `${feminine ? 'f' : 'm'}${r.int(1, 4)}` },
  });
}

// ---------------------------------------------------------------- drawing

const POSE_ARMS = {
  // [back shoulder, back elbow, front shoulder, front elbow] in degrees.
  // 0 = hanging down, positive = swings toward the way the character faces.
  idle: [6, 8, -6, 10],
  talk: [8, 12, 20, 55],
  walk: [0, 15, 0, 15],
  wave: [6, 8, 160, 25],
  point: [6, 8, 88, 4],
  shrug: [40, 90, 40, 90],
  cheer: [150, -15, 150, -15],
  think: [6, 8, 35, 140],
  cross: [-20, -100, -20, -100],
};

function armPoints(sx, sy, shoulderDeg, elbowDeg, l1, l2) {
  const a = (shoulderDeg * Math.PI) / 180;
  const ex = sx + Math.sin(a) * l1;
  const ey = sy + Math.cos(a) * l1;
  const b = ((shoulderDeg + elbowDeg) * Math.PI) / 180;
  return { ex, ey, hx: ex + Math.sin(b) * l2, hy: ey + Math.cos(b) * l2 };
}

const f1 = (v) => (Math.round(v * 10) / 10).toString();

/**
 * Pose a character for one frame.
 * state: { pose, expression, mouth: {shape, open}, blink (0..1), walkPhase,
 *          gesture (0..1 talk/wave cycle), lookX (-1..1), breathe (0..1) }
 */
export function characterSvg(rigInput, state = {}) {
  const rig = normalizeRig(rigInput);
  const pose = POSES.includes(state.pose) ? state.pose : 'idle';
  const expression = EXPRESSIONS.includes(state.expression) ? state.expression : 'neutral';
  const k = rig.build.height;
  const w = rig.build.width;
  const hs = rig.build.headScale;
  const breathe = Math.sin((state.breathe || 0) * Math.PI * 2) * 2.2;
  const walking = pose === 'walk';
  const phase = (state.walkPhase || 0) * Math.PI * 2;
  const bob = walking ? Math.abs(Math.sin(phase)) * -7 : breathe;
  const hipY = -150 * k + bob;
  const shoulderY = -262 * k + bob;
  const headCy = -338 * k + bob;
  const torsoHalf = 44 * w;
  const out = [];
  const stroke = `stroke="${OUTLINE}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"`;
  const top = rig.outfit.top;
  const sleeve = top.style === 'tee' || top.style === 'dress' ? rig.skin : top.color;

  // Legs: hip -> knee -> foot, with a simple walk cycle.
  const legLen = 75 * k;
  const legs = [-1, 1].map((side) => {
    const swing = walking ? Math.sin(phase + (side > 0 ? 0 : Math.PI)) * 28 : 0;
    const a = (swing * Math.PI) / 180;
    const hx = side * 16 * w;
    const kx = hx + Math.sin(a) * legLen;
    const ky = hipY + Math.cos(a) * legLen;
    const bend = walking ? Math.max(0, -Math.sin(phase + (side > 0 ? 0 : Math.PI))) * 24 : 0;
    const b = ((swing - bend) * Math.PI) / 180;
    const fx = kx + Math.sin(b) * legLen;
    const fy = Math.min(0, ky + Math.cos(b) * legLen);
    return { hx, kx, ky, fx, fy };
  });
  const legColour = top.style === 'dress' ? rig.skin : rig.outfit.bottom.color;
  for (const L of legs) {
    out.push(`<path d="M${f1(L.hx)} ${f1(hipY)} L${f1(L.kx)} ${f1(L.ky)} L${f1(L.fx)} ${f1(L.fy - 8)}" fill="none" stroke="${OUTLINE}" stroke-width="31" stroke-linecap="round" stroke-linejoin="round"/>`);
    out.push(`<path d="M${f1(L.hx)} ${f1(hipY)} L${f1(L.kx)} ${f1(L.ky)} L${f1(L.fx)} ${f1(L.fy - 8)}" fill="none" stroke="${legColour}" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>`);
    out.push(`<ellipse cx="${f1(L.fx + 9)}" cy="${f1(L.fy - 7)}" rx="20" ry="10" fill="${rig.outfit.shoes.color}" ${stroke}/>`);
  }

  // Arms (back arm first, drawn behind the torso).
  const arms = POSE_ARMS[pose];
  const g = state.gesture || 0;
  let [bs, be, fs, fe] = arms;
  if (walking) {
    bs = Math.sin(phase) * 24;
    fs = -Math.sin(phase) * 24;
  }
  if (pose === 'talk') {
    fs += Math.sin(g * Math.PI * 2) * 14;
    fe += Math.sin(g * Math.PI * 4) * 10;
  }
  if (pose === 'wave') fe += Math.sin(g * Math.PI * 6) * 28;
  if (pose === 'cheer') {
    bs += Math.sin(g * Math.PI * 4) * 8;
    fs -= Math.sin(g * Math.PI * 4) * 8;
  }
  const l1 = 54 * k;
  const l2 = 52 * k;
  const back = armPoints(-torsoHalf + 6, shoulderY + 10, -bs, -be, l1, l2);
  const front = armPoints(torsoHalf - 6, shoulderY + 10, fs, fe, l1, l2);
  const drawArm = (sx, p) => {
    const d = `M${f1(sx)} ${f1(shoulderY + 10)} L${f1(p.ex)} ${f1(p.ey)} L${f1(p.hx)} ${f1(p.hy)}`;
    return [
      `<path d="${d}" fill="none" stroke="${OUTLINE}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>`,
      `<path d="${d}" fill="none" stroke="${sleeve}" stroke-width="19" stroke-linecap="round" stroke-linejoin="round"/>`,
      `<circle cx="${f1(p.hx)}" cy="${f1(p.hy)}" r="11" fill="${rig.skin}" ${stroke}/>`,
    ].join('');
  };
  out.push(drawArm(-torsoHalf + 6, back));

  // Torso + outfit.
  const skirtOrCoat = top.style === 'dress' || top.style === 'coat';
  const bottomY = skirtOrCoat ? hipY + (top.style === 'coat' ? 70 * k : 58 * k) : hipY + 10;
  const flare = skirtOrCoat ? 14 * w : 2;
  if (!skirtOrCoat) {
    out.push(`<path d="M${f1(-torsoHalf + 4)} ${f1(hipY - 14)} L${f1(torsoHalf - 4)} ${f1(hipY - 14)} L${f1(torsoHalf - 2)} ${f1(hipY + 12)} L${f1(-torsoHalf + 2)} ${f1(hipY + 12)} Z" fill="${rig.outfit.bottom.color}" ${stroke}/>`);
  }
  out.push(`<path d="M${f1(-torsoHalf)} ${f1(shoulderY + 4)} Q0 ${f1(shoulderY - 12)} ${f1(torsoHalf)} ${f1(shoulderY + 4)} L${f1(torsoHalf - 4 + flare)} ${f1(bottomY)} Q0 ${f1(bottomY + 6)} ${f1(-torsoHalf + 4 - flare)} ${f1(bottomY)} Z" fill="${top.color}" ${stroke}/>`);
  if (top.style === 'jacket' || top.style === 'coat' || top.style === 'suit') {
    out.push(`<path d="M-15 ${f1(shoulderY - 2)} L0 ${f1(shoulderY + 48)} L15 ${f1(shoulderY - 2)} Z" fill="${top.accent}" ${stroke}/>`);
    out.push(`<path d="M0 ${f1(shoulderY + 48)} L0 ${f1(bottomY - 4)}" ${stroke} fill="none"/>`);
    if (top.style === 'suit') out.push(`<path d="M-5 ${f1(shoulderY + 4)} L5 ${f1(shoulderY + 4)} L3 ${f1(shoulderY + 44)} L0 ${f1(shoulderY + 50)} L-3 ${f1(shoulderY + 44)} Z" fill="${mixHex(top.color, '#c8553d', 0.7)}" ${stroke}/>`);
  } else if (top.style === 'hoodie') {
    out.push(`<path d="M-26 ${f1(shoulderY - 4)} Q0 ${f1(shoulderY + 22)} 26 ${f1(shoulderY - 4)}" fill="none" stroke="${mixHex(top.color, OUTLINE, 0.35)}" stroke-width="9" stroke-linecap="round"/>`);
    out.push(`<path d="M-24 ${f1(hipY - 34)} L24 ${f1(hipY - 34)} L20 ${f1(hipY - 8)} L-20 ${f1(hipY - 8)} Z" fill="${mixHex(top.color, OUTLINE, 0.15)}" ${stroke}/>`);
    out.push(`<path d="M-8 ${f1(shoulderY + 6)} L-9 ${f1(shoulderY + 34)} M8 ${f1(shoulderY + 6)} L9 ${f1(shoulderY + 34)}" stroke="${top.accent}" stroke-width="3" fill="none"/>`);
  } else if (top.style === 'tee') {
    out.push(`<path d="M-16 ${f1(shoulderY - 3)} Q0 ${f1(shoulderY + 12)} 16 ${f1(shoulderY - 3)}" fill="none" stroke="${top.accent}" stroke-width="4"/>`);
  } else if (top.style === 'dress') {
    out.push(`<path d="M${f1(-torsoHalf + 2)} ${f1(hipY - 8)} L${f1(torsoHalf - 2)} ${f1(hipY - 8)}" stroke="${top.accent}" stroke-width="7" fill="none"/>`);
  }
  if (rig.accessory === 'scarf') {
    out.push(`<path d="M-30 ${f1(shoulderY - 6)} Q0 ${f1(shoulderY + 12)} 30 ${f1(shoulderY - 6)} L30 ${f1(shoulderY + 6)} Q0 ${f1(shoulderY + 24)} -30 ${f1(shoulderY + 6)} Z" fill="#c8553d" ${stroke}/>`);
    out.push(`<path d="M14 ${f1(shoulderY + 10)} L22 ${f1(shoulderY + 58)} L8 ${f1(shoulderY + 58)} Z" fill="#c8553d" ${stroke}/>`);
  }

  // Neck.
  out.push(`<rect x="-11" y="${f1(headCy + 38 * hs)}" width="22" height="${f1(shoulderY - headCy - 36 * hs)}" fill="${rig.skin}" ${stroke}/>`);

  // Head.
  const rx = 52 * hs;
  const ry = 58 * hs;
  const hair = rig.hair;
  const hc = hair.color;
  const behind = [];
  const front2 = [];
  switch (hair.style) {
    case 'long':
      behind.push(`<path d="M${f1(-rx - 6)} ${f1(headCy - 10)} Q${f1(-rx - 14)} ${f1(headCy + 80)} ${f1(-rx + 8)} ${f1(headCy + 96)} L${f1(rx - 8)} ${f1(headCy + 96)} Q${f1(rx + 14)} ${f1(headCy + 80)} ${f1(rx + 6)} ${f1(headCy - 10)} Z" fill="${hc}" ${stroke}/>`);
      front2.push(`<path d="M${f1(-rx - 4)} ${f1(headCy + 8)} Q${f1(-rx)} ${f1(headCy - ry - 14)} 0 ${f1(headCy - ry - 8)} Q${f1(rx)} ${f1(headCy - ry - 14)} ${f1(rx + 4)} ${f1(headCy + 8)} Q${f1(rx * 0.6)} ${f1(headCy - ry * 0.55)} ${f1(-rx * 0.1)} ${f1(headCy - ry * 0.5)} Q${f1(-rx * 0.6)} ${f1(headCy - ry * 0.45)} ${f1(-rx - 4)} ${f1(headCy + 8)} Z" fill="${hc}" ${stroke}/>`);
      break;
    case 'ponytail':
      behind.push(`<path d="M${f1(rx - 10)} ${f1(headCy - ry + 14)} Q${f1(rx + 44)} ${f1(headCy - 6)} ${f1(rx + 18)} ${f1(headCy + 66)} Q${f1(rx + 6)} ${f1(headCy + 20)} ${f1(rx - 16)} ${f1(headCy - 10)} Z" fill="${hc}" ${stroke}/>`);
    // falls through to the short cap on top
    case 'short':
      front2.push(`<path d="M${f1(-rx - 3)} ${f1(headCy - 2)} Q${f1(-rx - 6)} ${f1(headCy - ry - 18)} 0 ${f1(headCy - ry - 10)} Q${f1(rx + 6)} ${f1(headCy - ry - 18)} ${f1(rx + 3)} ${f1(headCy - 2)} Q${f1(rx * 0.75)} ${f1(headCy - ry * 0.6)} ${f1(rx * 0.2)} ${f1(headCy - ry * 0.62)} Q${f1(-rx * 0.4)} ${f1(headCy - ry * 0.45)} ${f1(-rx - 3)} ${f1(headCy - 2)} Z" fill="${hc}" ${stroke}/>`);
      break;
    case 'bun':
      behind.push(`<circle cx="0" cy="${f1(headCy - ry - 18)}" r="${f1(24 * hs)}" fill="${hc}" ${stroke}/>`);
      front2.push(`<path d="M${f1(-rx - 3)} ${f1(headCy - 4)} Q${f1(-rx - 4)} ${f1(headCy - ry - 12)} 0 ${f1(headCy - ry - 6)} Q${f1(rx + 4)} ${f1(headCy - ry - 12)} ${f1(rx + 3)} ${f1(headCy - 4)} Q${f1(rx * 0.5)} ${f1(headCy - ry * 0.7)} 0 ${f1(headCy - ry * 0.72)} Q${f1(-rx * 0.5)} ${f1(headCy - ry * 0.7)} ${f1(-rx - 3)} ${f1(headCy - 4)} Z" fill="${hc}" ${stroke}/>`);
      break;
    case 'afro':
      behind.push(`<ellipse cx="0" cy="${f1(headCy - 18)}" rx="${f1(rx + 30)}" ry="${f1(ry + 26)}" fill="${hc}" ${stroke}/>`);
      front2.push(`<path d="M${f1(-rx + 2)} ${f1(headCy - ry * 0.35)} Q0 ${f1(headCy - ry * 0.75)} ${f1(rx - 2)} ${f1(headCy - ry * 0.35)} L${f1(rx + 8)} ${f1(headCy - ry - 4)} L${f1(-rx - 8)} ${f1(headCy - ry - 4)} Z" fill="${hc}"/>`);
      break;
    case 'curly': {
      const curls = [];
      for (let i = 0; i < 9; i += 1) {
        const ang = Math.PI + (i / 8) * Math.PI;
        curls.push(`<circle cx="${f1(Math.cos(ang) * rx * 0.95)}" cy="${f1(headCy - 6 + Math.sin(ang) * ry * 0.98)}" r="${f1(17 * hs)}" fill="${hc}" ${stroke}/>`);
      }
      front2.push(curls.join(''));
      break;
    }
    case 'spiky': {
      const pts = [];
      for (let i = 0; i <= 10; i += 1) {
        const x = -rx - 4 + (i / 10) * (2 * rx + 8);
        const y = headCy - ry * (i % 2 === 0 ? 0.55 : 1.32) - (i % 2 === 0 ? 0 : 6);
        pts.push(`${f1(x)} ${f1(y)}`);
      }
      front2.push(`<path d="M${f1(-rx - 3)} ${f1(headCy - 2)} L${pts.join(' L')} L${f1(rx + 3)} ${f1(headCy - 2)} Q0 ${f1(headCy - ry * 0.5)} ${f1(-rx - 3)} ${f1(headCy - 2)} Z" fill="${hc}" ${stroke}/>`);
      break;
    }
    default:
      break;
  }
  out.push(...behind);
  out.push(`<ellipse cx="${f1(-rx + 2)}" cy="${f1(headCy + 6)}" rx="9" ry="13" fill="${rig.skin}" ${stroke}/>`);
  out.push(`<ellipse cx="${f1(rx - 2)}" cy="${f1(headCy + 6)}" rx="9" ry="13" fill="${rig.skin}" ${stroke}/>`);
  out.push(`<ellipse cx="0" cy="${f1(headCy)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="${rig.skin}" ${stroke}/>`);
  out.push(`<ellipse cx="${f1(-rx * 0.55)}" cy="${f1(headCy + ry * 0.32)}" rx="9" ry="5" fill="#e4572e" opacity="0.18"/>`);
  out.push(`<ellipse cx="${f1(rx * 0.55)}" cy="${f1(headCy + ry * 0.32)}" rx="9" ry="5" fill="#e4572e" opacity="0.18"/>`);

  // Face.
  const look = clamp(state.lookX || 0, -1, 1) * 4;
  const eyeY = headCy - 4 * hs;
  const eyeDx = 20 * hs;
  const blink = clamp(state.blink || 0, 0, 1);
  const eyeH = expression === 'surprised' ? 15 : expression === 'happy' ? 10 : expression === 'smug' ? 8 : 13;
  const openH = Math.max(1.5, eyeH * (1 - blink));
  for (const side of [-1, 1]) {
    const ex = side * eyeDx;
    if (openH <= 2) {
      out.push(`<path d="M${f1(ex - 10)} ${f1(eyeY)} Q${f1(ex)} ${f1(eyeY + 5)} ${f1(ex + 10)} ${f1(eyeY)}" fill="none" stroke="${OUTLINE}" stroke-width="3.5" stroke-linecap="round"/>`);
    } else {
      out.push(`<ellipse cx="${f1(ex)}" cy="${f1(eyeY)}" rx="10.5" ry="${f1(openH)}" fill="#ffffff" stroke="${OUTLINE}" stroke-width="3"/>`);
      const pr = expression === 'surprised' ? 4.5 : 6;
      out.push(`<circle cx="${f1(ex + look)}" cy="${f1(eyeY + 1)}" r="${f1(Math.min(pr, openH))}" fill="${rig.eyes.color}"/>`);
      out.push(`<circle cx="${f1(ex + look + 2)}" cy="${f1(eyeY - 2)}" r="1.8" fill="#ffffff"/>`);
      if (expression === 'smug') out.push(`<path d="M${f1(ex - 11)} ${f1(eyeY - 2)} L${f1(ex + 11)} ${f1(eyeY - 2)}" stroke="${rig.skin}" stroke-width="6"/>`);
    }
    // Brows: inner end height and outer end height per expression.
    const browBase = eyeY - 21 * hs;
    const [inner, outer] = {
      neutral: [0, 0], happy: [-3, -3], sad: [-7, 3], angry: [6, -5], surprised: [-9, -8], worried: [-8, 2], smug: [-1, -6],
    }[expression];
    out.push(`<path d="M${f1(ex - side * 3)} ${f1(browBase + inner)} L${f1(ex + side * 13)} ${f1(browBase + outer)}" stroke="${hc === '#c9c3bd' ? '#8a8580' : hc}" stroke-width="5" stroke-linecap="round" fill="none"/>`);
  }
  out.push(`<path d="M-2 ${f1(headCy + 8)} Q4 ${f1(headCy + 16)} -3 ${f1(headCy + 19)}" fill="none" stroke="${OUTLINE}" stroke-width="2.5" stroke-linecap="round"/>`);

  // Mouth: shape from the viseme, how far open from the voice level.
  const mouthY = headCy + 32 * hs;
  const shape = VISEMES.includes(state.mouth?.shape) ? state.mouth.shape : 'rest';
  const open = clamp(state.mouth?.open || 0, 0, 1);
  if (shape === 'rest' || shape === 'M' || open < 0.08) {
    const curve = { happy: 9, smug: 5, sad: -6, angry: -4, worried: -3, surprised: 0, neutral: 3 }[expression];
    if (expression === 'surprised' && shape === 'rest') {
      out.push(`<ellipse cx="0" cy="${f1(mouthY)}" rx="7" ry="9" fill="#5a1a22" stroke="${OUTLINE}" stroke-width="3"/>`);
    } else if (expression === 'smug') {
      out.push(`<path d="M-12 ${f1(mouthY + 2)} Q4 ${f1(mouthY + 6)} 14 ${f1(mouthY - 5)}" fill="none" stroke="${OUTLINE}" stroke-width="3.5" stroke-linecap="round"/>`);
    } else {
      out.push(`<path d="M-15 ${f1(mouthY)} Q0 ${f1(mouthY + curve)} 15 ${f1(mouthY)}" fill="none" stroke="${OUTLINE}" stroke-width="3.5" stroke-linecap="round"/>`);
    }
  } else {
    const widths = { A: 15, E: 17, O: 10, U: 8, F: 13 };
    const heights = { A: 16, E: 9, O: 13, U: 10, F: 6 };
    const mw = widths[shape] || 14;
    const mh = Math.max(3, (heights[shape] || 12) * (0.35 + 0.65 * open));
    out.push(`<path d="M${f1(-mw)} ${f1(mouthY - 2)} Q0 ${f1(mouthY - 6)} ${f1(mw)} ${f1(mouthY - 2)} Q${f1(mw * 0.8)} ${f1(mouthY + mh)} 0 ${f1(mouthY + mh + 2)} Q${f1(-mw * 0.8)} ${f1(mouthY + mh)} ${f1(-mw)} ${f1(mouthY - 2)} Z" fill="#5a1a22" stroke="${OUTLINE}" stroke-width="3" stroke-linejoin="round"/>`);
    if (shape === 'A' || shape === 'E') out.push(`<path d="M${f1(-mw * 0.7)} ${f1(mouthY - 2)} L${f1(mw * 0.7)} ${f1(mouthY - 2)}" stroke="#ffffff" stroke-width="3"/>`);
    if (mh > 8) out.push(`<ellipse cx="0" cy="${f1(mouthY + mh - 2)}" rx="${f1(mw * 0.45)}" ry="3" fill="#d45d79"/>`);
  }

  out.push(...front2);
  if (rig.accessory === 'glasses') {
    out.push(`<circle cx="${f1(-eyeDx)}" cy="${f1(eyeY)}" r="15" fill="#ffffff" fill-opacity="0.12" stroke="${OUTLINE}" stroke-width="3.5"/><circle cx="${f1(eyeDx)}" cy="${f1(eyeY)}" r="15" fill="#ffffff" fill-opacity="0.12" stroke="${OUTLINE}" stroke-width="3.5"/><path d="M${f1(-eyeDx + 15)} ${f1(eyeY)} L${f1(eyeDx - 15)} ${f1(eyeY)}" stroke="${OUTLINE}" stroke-width="3.5"/>`);
  } else if (rig.accessory === 'cap') {
    out.push(`<path d="M${f1(-rx - 2)} ${f1(headCy - ry * 0.45)} Q0 ${f1(headCy - ry - 30)} ${f1(rx + 2)} ${f1(headCy - ry * 0.45)} Z" fill="${top.accent === '#f2f4f3' ? '#e4572e' : top.accent}" ${stroke}/><path d="M${f1(rx * 0.2)} ${f1(headCy - ry * 0.45)} L${f1(rx + 36)} ${f1(headCy - ry * 0.38)} L${f1(rx + 2)} ${f1(headCy - ry * 0.52)} Z" fill="${top.accent === '#f2f4f3' ? '#e4572e' : top.accent}" ${stroke}/>`);
  } else if (rig.accessory === 'headphones') {
    out.push(`<path d="M${f1(-rx - 6)} ${f1(headCy)} Q0 ${f1(headCy - ry - 40)} ${f1(rx + 6)} ${f1(headCy)}" fill="none" stroke="${OUTLINE}" stroke-width="9"/><rect x="${f1(-rx - 14)}" y="${f1(headCy - 8)}" width="16" height="28" rx="6" fill="#e4572e" ${stroke}/><rect x="${f1(rx - 2)}" y="${f1(headCy - 8)}" width="16" height="28" rx="6" fill="#e4572e" ${stroke}/>`);
  }

  // Front arm on top.
  out.push(drawArm(torsoHalf - 6, front));

  const x = Number(state.x) || 0;
  const y = Number(state.y) || 0;
  const s = Number(state.scale) || 1;
  const face = state.facing === -1 ? -1 : 1;
  const shadow = `<ellipse cx="0" cy="0" rx="${f1(62 * w)}" ry="11" fill="#000000" opacity="0.22"/>`;
  return `<g transform="translate(${f1(x)} ${f1(y)}) scale(${f1(s * face)} ${f1(s)})">${shadow}${out.join('')}</g>`;
}

/** Model sheet: front view in four expressions plus the palette, for the Bible. */
export function characterSheetSvg(rigInput, { width = 960, height = 540 } = {}) {
  const rig = normalizeRig(rigInput);
  const exprs = ['neutral', 'happy', 'angry', 'surprised'];
  const poses = ['idle', 'wave', 'point', 'cheer'];
  const cells = exprs
    .map((e, i) => characterSvg(rig, { x: 140 + i * 205, y: 470, scale: 1.0, expression: e, pose: poses[i], gesture: 0.15, breathe: 0.25, mouth: { shape: e === 'happy' ? 'E' : 'rest', open: e === 'happy' ? 0.6 : 0 } }))
    .join('');
  const swatches = [rig.skin, rig.hair.color, rig.outfit.top.color, rig.outfit.top.accent, rig.outfit.bottom.color, rig.outfit.shoes.color]
    .map((c, i) => `<rect x="${24 + i * 34}" y="${height - 46}" width="28" height="28" rx="6" fill="${c}" stroke="${OUTLINE}" stroke-width="2"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#f7f3ea"/><text x="24" y="40" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" font-weight="700" fill="${OUTLINE}">${escapeXml(rig.name)}</text><text x="24" y="66" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#555">${escapeXml(rig.role)} · asset ${rigHash(rig)}</text>${cells}${swatches}</svg>`;
}
