// One-of-a-kind characters.
//
// Every look gets two things:
//   fingerprint  a hash of the look with colours rounded, so an exact or
//                near-exact copy (same style choices, colours a shade off)
//                gets the same fingerprint
//   vector       the look as numbers, so "too close" can be measured
//
// The server keeps a registry of every saved character's fingerprint and
// vector (never the rig itself, never who made it visible to others). A look
// is unique when no other creator's look is within MIN_LOOK_DISTANCE.
// "Give me options" draws candidates from a seed and keeps only ones that are
// far enough from each other and from the registry.
//
// Names of well-known characters are refused, and the AI Director is told to
// design originals only, so built-in and AI looks are never copies.

import { generateRig, normalizeRig } from './characters.js';
import { hash32, parseHex } from './util.js';

/** Looks closer than this to another creator's character are refused. */
export const MIN_LOOK_DISTANCE = 4;

const CATEGORICAL = [
  ['hair.style', 3],
  ['outfit.top.style', 2],
  ['face.shape', 1],
  ['accessory', 1],
  ['face.facialHair', 1],
  ['outfit.bottom.style', 1],
  ['face.nose', 0.5],
  ['face.eyes', 0.5],
  ['outfit.shoes.style', 0.5],
];
const COLOURS = [
  ['hair.color', 2],
  ['outfit.top.color', 2.5],
  ['skin', 1.5],
  ['outfit.bottom.color', 1.5],
  ['outfit.top.accent', 0.6],
  ['outfit.shoes.color', 0.5],
  ['eyes.color', 0.3],
];
const NUMBERS = [
  ['build.height', 4],
  ['build.width', 3],
  ['build.shoulders', 2],
  ['build.hips', 2],
  ['build.headScale', 2],
];

const get = (o, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o);

/** The look as plain numbers and labels (no names, no story, no voice). */
export function lookVector(rigInput) {
  const rig = normalizeRig(rigInput);
  return {
    c: CATEGORICAL.map(([p]) => String(get(rig, p))),
    rgb: COLOURS.map(([p]) => parseHex(get(rig, p))),
    n: NUMBERS.map(([p]) => Number(get(rig, p))),
  };
}

/** Weighted distance between two looks (0 = identical). */
export function lookDistance(a, b) {
  let d = 0;
  CATEGORICAL.forEach(([, w], i) => {
    if (a.c[i] !== b.c[i]) d += w;
  });
  COLOURS.forEach(([, w], i) => {
    const [r1, g1, b1] = a.rgb[i];
    const [r2, g2, b2] = b.rgb[i];
    // Perceptual-ish RGB distance, 0..1.
    const dist = Math.sqrt(2 * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + 3 * (b1 - b2) ** 2) / (255 * 3);
    d += w * Math.min(1, dist * 2.2);
  });
  NUMBERS.forEach(([, w], i) => {
    d += w * Math.abs(a.n[i] - b.n[i]);
  });
  return Math.round(d * 1000) / 1000;
}

/** Same fingerprint = the same look (colours rounded to 1/8 steps). */
export function lookFingerprint(rigInput) {
  const v = lookVector(rigInput);
  const q = (x) => Math.round(x / 32);
  return hash32(JSON.stringify({ c: v.c, rgb: v.rgb.map((c) => c.map(q)), n: v.n.map((x) => Math.round(x * 10)) }));
}

/** { unique, nearest } against a list of registered vectors. */
export function checkUnique(rigInput, registered = [], { min = MIN_LOOK_DISTANCE } = {}) {
  const v = lookVector(rigInput);
  const fp = lookFingerprint(rigInput);
  let nearest = Infinity;
  for (const r of registered) {
    if (r.fingerprint && r.fingerprint === fp) return { unique: false, nearest: 0, fingerprint: fp };
    if (r.vector) nearest = Math.min(nearest, lookDistance(v, r.vector));
  }
  return { unique: nearest >= min, nearest: Number.isFinite(nearest) ? nearest : null, fingerprint: fp };
}

/**
 * Several clearly different looks for one character, none of them taken.
 * Deterministic for the same seed, so a refresh shows the same choices.
 */
export function lookOptions({ name, role = 'character', gender, seed = '', count = 4, registered = [], min = MIN_LOOK_DISTANCE, base = {} } = {}) {
  const picked = [];
  for (let i = 0; i < 80 && picked.length < count; i += 1) {
    const rig = normalizeRig({ ...generateRig({ name, role, gender, seed: `${seed}:opt${i}` }), goal: base.goal, flaw: base.flaw, personality: base.personality });
    if (!checkUnique(rig, registered, { min }).unique) continue;
    const v = lookVector(rig);
    if (picked.some((p) => lookDistance(v, p.vector) < min * 1.5)) continue;
    picked.push({ rig, vector: v });
  }
  return picked.map((p) => p.rig);
}

// Well-known characters (cartoons, comics, games, film). Not exhaustive: it
// stops the obvious cases; the AI Director brief forbids imitation too.
const PROTECTED = [
  'mickey mouse', 'minnie mouse', 'donald duck', 'goofy', 'bugs bunny', 'daffy duck', 'porky pig', 'tweety', 'scooby doo', 'shaggy rogers',
  'homer simpson', 'marge simpson', 'bart simpson', 'lisa simpson', 'peter griffin', 'stewie griffin', 'rick sanchez', 'morty smith', 'bojack horseman',
  'spongebob', 'squarepants', 'patrick star', 'squidward', 'shrek', 'elsa', 'anna of arendelle', 'olaf', 'simba', 'mufasa', 'buzz lightyear', 'woody pride',
  'pikachu', 'ash ketchum', 'mario', 'luigi', 'princess peach', 'bowser', 'sonic the hedgehog', 'link', 'zelda', 'pac-man', 'lara croft', 'master chief',
  'batman', 'bruce wayne', 'superman', 'clark kent', 'wonder woman', 'spider-man', 'spiderman', 'peter parker', 'iron man', 'tony stark', 'captain america',
  'hulk', 'thor', 'wolverine', 'deadpool', 'harley quinn', 'joker', 'garfield', 'snoopy', 'charlie brown', 'popeye', 'betty boop', 'tom and jerry',
  'goku', 'naruto', 'luffy', 'sailor moon', 'totoro', 'harry potter', 'hermione', 'darth vader', 'yoda', 'luke skywalker', 'james bond', 'sherlock holmes',
  'winnie the pooh', 'peppa pig', 'bluey', 'dora the explorer', 'paw patrol', 'arthur read', 'stitch', 'moana', 'cinderella', 'ariel', 'rapunzel', 'flynn rider',
];

/** Refuse names of well-known characters (case, spacing and punctuation ignored). */
export function nameAllowed(name) {
  const n = ` ${String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const hit = PROTECTED.find((p) => {
    const q = p.replace(/[^a-z0-9]+/g, ' ').trim();
    return q.includes(' ') ? n.includes(` ${q} `) : n.trim() === q;
  });
  return hit ? { ok: false, reason: `"${name}" is the name of an existing character. Please choose an original name.` } : { ok: true };
}
