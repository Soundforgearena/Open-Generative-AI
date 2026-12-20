// The professional character package: everything a production needs to keep
// a character exactly the same across shots, episodes and tools.
//
//   turnaround      front, three-quarter, side and back at the same scale
//   expressions     14 acting expressions on the same head
//   mouth chart     the 7 lip-sync mouth shapes with the sounds they cover
//   hands           the 6 hand poses the rig can use
//   poses           the 9 body poses (the rig's animation controls)
//   wardrobe        every approved outfit variant
//   voice profile   voice, accent and delivery
//   acting profile  energy, walk, posture, signature gesture, mannerism
//   references      approved images (AI-made or uploaded) pinned by hash
//
// Every sheet is drawn from the same rig as the animation, so the sheet and
// the footage cannot drift apart.

import { ACCENTS, characterSvg, EXPRESSIONS, normalizeRig, OUTLINE, POSES, rigHash, VISEMES, withWardrobe } from './characters.js';
import { handSvg, HAND_POSES, HEAD_CENTER_Y } from './toon/character-art.js';
import { escapeXml } from './util.js';

const FONT = 'DejaVu Sans, Arial, sans-serif';
const PAPER = '#f7f3ea';
const INK = '#2a2733';
const VISEME_SOUNDS = { rest: 'rest / pause', A: 'ah · a · i', E: 'ee · eh · s', O: 'oh · aw', U: 'oo · w · q', M: 'm · b · p', F: 'f · v' };

const svgDoc = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="${PAPER}"/>${body}</svg>`;
const label = (x, y, s, size = 15, anchor = 'middle', weight = 400, fill = INK) => `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}">${escapeXml(s)}</text>`;
const header = (rig, title, w) => `${label(24, 38, rig.name, 26, 'start', 700)}${label(24, 62, `${title} · ${rig.role} · look ${rigHash(rig)}`, 14, 'start', 400, '#6b6575')}<line x1="24" y1="74" x2="${w - 24}" y2="74" stroke="#d8d0c0" stroke-width="1.5"/>`;

/** Head-and-shoulders close-up of the rig inside a cell. */
function headCell(rig, x, y, scale, state, uid) {
  return `<g transform="translate(${x} ${y}) scale(${scale}) translate(0 ${HEAD_CENTER_Y - 18})">${characterSvg(rig, { view: 'three', ...state, uid })}</g>`;
}

export function turnaroundSvg(rigInput, { width = 1200, height = 620 } = {}) {
  const rig = normalizeRig(rigInput);
  const views = [['front', 'Front'], ['three', 'Three-quarter'], ['side', 'Side'], ['back', 'Back']];
  const base = height - 70;
  const step = (width - 120) / views.length;
  // Height guides: head units from the floor so proportions can be checked.
  const unit = 76 * rig.build.headScale;
  const guides = [];
  for (let i = 0; i <= 6; i += 1) {
    const gy = base - (i * (HEAD_CENTER_Y + 38)) / 6;
    guides.push(`<line x1="40" y1="${gy.toFixed(1)}" x2="${width - 40}" y2="${gy.toFixed(1)}" stroke="#e2d9c8" stroke-width="1" stroke-dasharray="4 6"/>`);
  }
  void unit;
  const figs = views
    .map(([v, name], i) => {
      const x = 100 + step * i + step / 2 - 20;
      return `${characterSvg(rig, { x, y: base, view: v, pose: 'idle', expression: 'neutral', breathe: 0.25, uid: `ta${i}` })}${label(x, height - 30, name, 15, 'middle', 600)}`;
    })
    .join('');
  return svgDoc(width, height, `${header(rig, 'Turnaround', width)}${guides.join('')}${figs}`);
}

export function expressionSheetSvg(rigInput, { columns = 7 } = {}) {
  const rig = normalizeRig(rigInput);
  const cw = 170;
  const ch = 200;
  const rows = Math.ceil(EXPRESSIONS.length / columns);
  const width = columns * cw + 48;
  const height = rows * ch + 100;
  const cells = EXPRESSIONS.map((e, i) => {
    const cx = 24 + (i % columns) * cw;
    const cy = 90 + Math.floor(i / columns) * ch;
    const id = `ex${i}`;
    return `<clipPath id="${id}c"><rect x="${cx + 4}" y="${cy}" width="${cw - 8}" height="${ch - 34}" rx="10"/></clipPath><rect x="${cx + 4}" y="${cy}" width="${cw - 8}" height="${ch - 34}" rx="10" fill="#ffffff" stroke="#e2d9c8"/><g clip-path="url(#${id}c)">${headCell(rig, cx + cw / 2, cy + 112, 1.45, { expression: e, mouth: e === 'happy' ? { shape: 'E', open: 0.55 } : e === 'scared' ? { shape: 'O', open: 0.4 } : { shape: 'rest', open: 0 } }, id)}</g>${label(cx + cw / 2, cy + ch - 12, e, 15, 'middle', 600)}`;
  }).join('');
  return svgDoc(width, height, `${header(rig, 'Expression sheet', width)}${cells}`);
}

export function mouthChartSvg(rigInput) {
  const rig = normalizeRig(rigInput);
  const cw = 170;
  const width = VISEMES.length * cw + 48;
  const height = 330;
  const cells = VISEMES.map((v, i) => {
    const cx = 24 + i * cw;
    const cy = 90;
    const id = `mo${i}`;
    return `<clipPath id="${id}c"><rect x="${cx + 4}" y="${cy}" width="${cw - 8}" height="170" rx="10"/></clipPath><rect x="${cx + 4}" y="${cy}" width="${cw - 8}" height="170" rx="10" fill="#ffffff" stroke="#e2d9c8"/><g clip-path="url(#${id}c)"><g transform="translate(${cx + cw / 2} ${cy + 88}) scale(3.4) translate(0 ${HEAD_CENTER_Y - 20})">${characterSvg(rig, { view: 'front', mouth: { shape: v, open: v === 'rest' || v === 'M' ? 0 : 0.85 }, uid: id })}</g></g>${label(cx + cw / 2, cy + 196, v === 'rest' ? 'Rest' : v, 16, 'middle', 700)}${label(cx + cw / 2, cy + 218, VISEME_SOUNDS[v], 13, 'middle', 400, '#6b6575')}`;
  }).join('');
  return svgDoc(width, height, `${header(rig, 'Mouth shapes (lip sync)', width)}${cells}`);
}

export function handSheetSvg(rigInput) {
  const rig = normalizeRig(rigInput);
  const cw = 150;
  const width = HAND_POSES.length * cw + 48;
  const height = 300;
  const ctx = { uid: 'hs', n: 0, lx: -1 };
  ctx.id = () => `hs_${ctx.n++}`;
  const shade = '#00000000';
  void shade;
  const cells = HAND_POSES.map((p, i) => {
    const cx = 24 + i * cw + cw / 2;
    const art = handSvg(ctx, 0, 0, 180, p, rig.skin, undefined, 1);
    return `<rect x="${cx - cw / 2 + 4}" y="90" width="${cw - 8}" height="160" rx="10" fill="#ffffff" stroke="#e2d9c8"/><g transform="translate(${cx} 205) scale(4.2)">${art}</g>${label(cx, 278, p === 'thumb' ? 'thumbs up' : p, 15, 'middle', 600)}`;
  }).join('');
  return svgDoc(width, height, `${header(rig, 'Hand poses', width)}${cells}`);
}

export function poseSheetSvg(rigInput) {
  const rig = normalizeRig(rigInput);
  const cw = 150;
  const width = POSES.length * cw + 48;
  const height = 560;
  const figs = POSES.map((p, i) => {
    const cx = 24 + i * cw + cw / 2;
    return `${characterSvg(rig, { x: cx, y: 500, scale: 0.98, pose: p, gesture: 0.2, walkPhase: 0.15, expression: p === 'cheer' ? 'happy' : p === 'think' ? 'suspicious' : 'neutral', uid: `po${i}` })}${label(cx, 535, p, 15, 'middle', 600)}`;
  }).join('');
  return svgDoc(width, height, `${header(rig, 'Rig poses (animation controls)', width)}${figs}`);
}

export function wardrobeSheetSvg(rigInput) {
  const rig = normalizeRig(rigInput);
  const looks = [{ id: '', name: 'Main look' }, ...rig.wardrobe];
  const cw = 200;
  const width = Math.max(1, looks.length) * cw + 48;
  const height = 560;
  const figs = looks.map((l, i) => {
    const cx = 24 + i * cw + cw / 2;
    const dressed = l.id ? withWardrobe(rig, l.id) : rig;
    return `${characterSvg(dressed, { x: cx, y: 500, view: 'front', pose: 'idle', uid: `wd${i}` })}${label(cx, 535, l.name, 15, 'middle', 600)}`;
  }).join('');
  return svgDoc(width, height, `${header(rig, 'Wardrobe library', width)}${figs}`);
}

export function voiceProfile(rigInput) {
  const rig = normalizeRig(rigInput);
  const v = rig.voice;
  return {
    engine: 'espeak-ng (local) or browser voices',
    voice: `${v.variant.startsWith('f') ? 'female' : 'male'} ${v.variant}`,
    accent: v.accent,
    espeak_language: ACCENTS[v.accent] || 'en-us',
    pitch: v.pitch,
    rate_wpm: v.rate,
    delivery: v.delivery,
  };
}

export function actingProfile(rigInput) {
  const rig = normalizeRig(rigInput);
  const a = rig.acting;
  return {
    energy: a.energy,
    energy_label: a.energy < 0.34 ? 'low-key' : a.energy < 0.67 ? 'natural' : 'big',
    walk: a.walk,
    posture: a.posture,
    signature_gesture: a.signature,
    mannerism: a.mannerism || '',
  };
}

/** Model sheet used by the Production Bible: turnaround + 4 expressions + palette. */
export function characterSheetSvg(rigInput, { width = 1200, height = 620 } = {}) {
  const rig = normalizeRig(rigInput);
  const views = ['front', 'three', 'side', 'back'];
  const base = height - 64;
  const figs = views.map((v, i) => characterSvg(rig, { x: 110 + i * 165, y: base, view: v, pose: 'idle', breathe: 0.25, uid: `cs${i}` })).join('');
  const exprs = ['happy', 'angry', 'surprised', 'sad'];
  const heads = exprs
    .map((e, i) => {
      const cx = 790 + (i % 2) * 190;
      const cy = 110 + Math.floor(i / 2) * 210;
      const id = `csx${i}`;
      return `<clipPath id="${id}c"><rect x="${cx - 85}" y="${cy - 10}" width="170" height="170" rx="10"/></clipPath><rect x="${cx - 85}" y="${cy - 10}" width="170" height="170" rx="10" fill="#ffffff" stroke="#e2d9c8"/><g clip-path="url(#${id}c)">${headCell(rig, cx, cy + 80, 2.15, { expression: e, mouth: e === 'happy' ? { shape: 'E', open: 0.55 } : { shape: 'rest', open: 0 } }, id)}</g>${label(cx, cy + 184, e, 14, 'middle', 600)}`;
    })
    .join('');
  const sw = [rig.skin, rig.hair.color, rig.eyes.color, rig.outfit.top.color, rig.outfit.top.accent, rig.outfit.bottom.color, rig.outfit.shoes.color];
  const swatches = sw.map((c, i) => `<rect x="${700 + i * 36}" y="${height - 50}" width="28" height="28" rx="6" fill="${c}" stroke="${OUTLINE}" stroke-width="1.5"/>`).join('');
  return svgDoc(width, height, `${header(rig, 'Model sheet', width)}${figs}${heads}${swatches}`);
}

/**
 * The whole package for one character asset. Sheets are SVG strings; the
 * caller rasterises them (sharp locally, the browser in the studio).
 */
export function characterPackage(asset) {
  const rig = normalizeRig(asset?.rig || asset);
  return {
    kind: 'cinex.character_package',
    asset_id: asset?.asset_id || null,
    version: asset?.version || 1,
    hash: rigHash(rig),
    sheets: {
      model: characterSheetSvg(rig),
      turnaround: turnaroundSvg(rig),
      expressions: expressionSheetSvg(rig),
      mouth_shapes: mouthChartSvg(rig),
      hands: handSheetSvg(rig),
      poses: poseSheetSvg(rig),
      wardrobe: wardrobeSheetSvg(rig),
    },
    voice_profile: voiceProfile(rig),
    acting_profile: actingProfile(rig),
    wardrobe: rig.wardrobe,
    references: rig.references,
    rig,
  };
}

/**
 * One sheet with the whole cast (front, three-quarter and side, plus a
 * face close-up), used as the picture reference when the show is made with
 * AI video, so every character is drawn from the same design.
 */
export function castSheetSvg(castInput, { title = '' } = {}) {
  const cast = (Array.isArray(castInput) ? castInput : []).slice(0, 6).map((c) => ({ name: c.name, rig: normalizeRig({ ...(c.rig || {}), name: c.name || c.rig?.name }) }));
  const rowH = 440;
  const width = 1600;
  const height = 70 + cast.length * rowH;
  const rows = cast.map((c, i) => {
    const top = 70 + i * rowH;
    const base = top + rowH - 40;
    const views = ['front', 'three', 'side'].map((v, j) => characterSvg(c.rig, { x: 200 + j * 260, y: base, view: v, pose: 'idle', expression: 'neutral', breathe: 0.25, uid: `cs${i}${j}` })).join('');
    const face = `<g transform="translate(1250 ${top + 210}) scale(1.35) translate(0 ${HEAD_CENTER_Y - 18})">${characterSvg(c.rig, { view: 'three', expression: 'happy', mouth: { shape: 'E', open: 0.4 }, uid: `csf${i}` })}</g>`;
    return `<rect x="16" y="${top}" width="${width - 32}" height="${rowH - 14}" rx="14" fill="#ffffff" stroke="#e2d9c8"/>${label(36, top + 38, c.name, 26, 'start', 700)}${views}<clipPath id="csc${i}"><rect x="1040" y="${top + 10}" width="420" height="${rowH - 34}" rx="10"/></clipPath><g clip-path="url(#csc${i})">${face}</g>`;
  }).join('');
  return svgDoc(width, height, `${label(24, 44, title ? `${title} · cast` : 'Cast', 28, 'start', 700)}${rows}`);
}

