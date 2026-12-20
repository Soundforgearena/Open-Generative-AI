// Location kits for Toon Studio: parametric, layered backgrounds that pan
// with parallax. Everything is drawn in a 1280x720 design space with the
// ground line at GROUND_Y; the frame renderer scales to the output size.
//
// Signs and boards are deliberately left blank (owner rule: no writing in
// scenes unless the creator sets the words).

import { escapeXml, mixHex, rng } from '../util.js';
import { OUTLINE } from '../characters.js';

export const DESIGN_W = 1280;
export const DESIGN_H = 720;
export const GROUND_Y = 640;

export const LOCATION_KITS = {
  city_night: { label: 'City street at night', mood: 'night', palette: ['#0b1530', '#1f2f5c', '#f3a712', '#e4572e'] },
  apartment: { label: 'Small apartment', mood: 'warm', palette: ['#f1dcc0', '#c8553d', '#29335c', '#a1c181'] },
  rooftop_dusk: { label: 'Rooftop at dusk', mood: 'dusk', palette: ['#f08a5d', '#b83b5e', '#6a2c70', '#f9ed69'] },
  park_day: { label: 'Park in daylight', mood: 'day', palette: ['#8fd3fe', '#a1c181', '#4f772d', '#f2f4f3'] },
  cafe: { label: 'Corner cafe', mood: 'warm', palette: ['#5b3a29', '#e9d8a6', '#ca6702', '#94d2bd'] },
  studio_stage: { label: 'Sound stage', mood: 'stage', palette: ['#1d1a2b', '#7b4b94', '#f3a712', '#44bba4'] },
};

export const LOCATION_IDS = Object.keys(LOCATION_KITS);

/** Pick the kit that best matches free text ("a rainy street", "her flat"). */
export function matchLocationKit(description = '') {
  const d = String(description).toLowerCase();
  const rules = [
    [/\b(roofs?|rooftops?|skyline|ledge|terrace)\b/, 'rooftop_dusk'],
    [/\b(street|city|alley|road|downtown|station|bus|night)\b/, 'city_night'],
    [/\b(park|gardens?|forest|field|outdoors?|picnic|trees?|beach)\b/, 'park_day'],
    [/\b(cafe|café|coffee|diner|restaurant|bar|kitchen|shop|store|bakery)\b/, 'cafe'],
    [/\b(stage|studio|show|concert|club|gig|theater|theatre|arena)\b/, 'studio_stage'],
    [/\b(apartment|flat|room|home|house|bedroom|office|lab|living)\b/, 'apartment'],
  ];
  for (const [re, id] of rules) if (re.test(d)) return id;
  return 'apartment';
}

const f1 = (v) => (Math.round(v * 10) / 10).toString();
const stroke = `stroke="${OUTLINE}" stroke-width="3" stroke-linejoin="round"`;

// Each layer: { parallax, svg } — svg is drawn in world space where x=0 is the
// middle of the set; sets are 3200 wide so cameras can pan.
function cityNight(seed) {
  const r = rng(`city:${seed}`);
  const stars = Array.from({ length: 70 }, () => `<circle cx="${f1(r.next() * DESIGN_W)}" cy="${f1(r.next() * 300)}" r="${f1(0.8 + r.next() * 1.6)}" fill="#ffffff" opacity="${f1(0.4 + r.next() * 0.6)}"/>`).join('');
  const sky = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#070d22"/><stop offset="1" stop-color="#2a3a6e"/></linearGradient></defs><rect width="${DESIGN_W}" height="${DESIGN_H}" fill="url(#sky)"/>${stars}<circle cx="1040" cy="110" r="46" fill="#f6f1d5"/><circle cx="1058" cy="100" r="44" fill="#0e1631" opacity="0.18"/>`;
  const far = [];
  for (let x = -1600; x < 1600; x += 90 + r.int(0, 60)) {
    const h = 180 + r.int(0, 200);
    far.push(`<rect x="${x}" y="${GROUND_Y - 60 - h}" width="${80 + r.int(0, 50)}" height="${h + 60}" fill="#18244a"/>`);
  }
  const near = [];
  for (let x = -1700; x < 1700; x += 210 + r.int(0, 80)) {
    const w = 180 + r.int(0, 60);
    const h = 260 + r.int(0, 170);
    const body = r.pick(['#24335f', '#2b2f52', '#1f3b57', '#33294f']);
    near.push(`<rect x="${x}" y="${GROUND_Y - 40 - h}" width="${w}" height="${h + 40}" fill="${body}" ${stroke}/>`);
    for (let wy = GROUND_Y - 20 - h; wy < GROUND_Y - 90; wy += 46) {
      for (let wx = x + 18; wx < x + w - 30; wx += 40) {
        const lit = r.chance(0.45);
        near.push(`<rect x="${wx}" y="${wy}" width="24" height="28" rx="3" fill="${lit ? r.pick(['#f3d36b', '#f3a712', '#ffe8a3']) : '#16203f'}" ${lit ? '' : 'opacity="0.9"'}/>`);
      }
    }
  }
  const street = [];
  street.push(`<rect x="-2000" y="${GROUND_Y - 40}" width="4000" height="60" fill="#3d4566" ${stroke}/>`);
  street.push(`<rect x="-2000" y="${GROUND_Y + 20}" width="4000" height="120" fill="#22263b"/>`);
  for (let x = -1900; x < 1900; x += 160) street.push(`<rect x="${x}" y="${GROUND_Y + 70}" width="80" height="8" fill="#f3d36b" opacity="0.8"/>`);
  for (let x = -1500; x < 1600; x += 620) {
    street.push(`<rect x="${x}" y="${GROUND_Y - 300}" width="12" height="262" fill="#3a3f5c" ${stroke}/><path d="M${x + 6} ${GROUND_Y - 300} q0 -24 40 -24 h10" fill="none" stroke="#3a3f5c" stroke-width="10"/><ellipse cx="${x + 56}" cy="${GROUND_Y - 318}" rx="22" ry="9" fill="#ffe8a3" ${stroke}/><path d="M${x + 36} ${GROUND_Y - 312} L${x - 40} ${GROUND_Y - 40} L${x + 150} ${GROUND_Y - 40} L${x + 76} ${GROUND_Y - 312} Z" fill="#ffe8a3" opacity="0.10"/>`);
  }
  return { sky, layers: [{ parallax: 0.25, svg: far.join('') }, { parallax: 0.6, svg: near.join('') }, { parallax: 1, svg: street.join('') }], tint: '#1b2a5a', tintOpacity: 0.16 };
}

function apartment(seed) {
  const r = rng(`apt:${seed}`);
  const wall = r.pick(['#f1dcc0', '#e3d5ca', '#d8e2dc', '#f4e1d2']);
  const sky = `<rect width="${DESIGN_W}" height="${DESIGN_H}" fill="${wall}"/>`;
  const room = [];
  room.push(`<rect x="-2000" y="0" width="4000" height="${GROUND_Y}" fill="${wall}"/>`);
  for (let x = -2000; x < 2000; x += 64) room.push(`<rect x="${x}" y="0" width="32" height="${GROUND_Y}" fill="${mixHex(wall, '#ffffff', 0.25)}" opacity="0.5"/>`);
  room.push(`<rect x="-2000" y="${GROUND_Y - 30}" width="4000" height="30" fill="${mixHex(wall, OUTLINE, 0.25)}"/>`);
  // Window with the city outside.
  room.push(`<rect x="-520" y="120" width="300" height="250" fill="#1f2f5c" ${stroke}/><circle cx="-300" cy="170" r="20" fill="#f6f1d5"/>`);
  for (let i = 0; i < 6; i += 1) room.push(`<rect x="${-510 + i * 48}" y="${260 - r.int(0, 80)}" width="40" height="${120 + r.int(0, 80)}" fill="#16203f"/>`);
  room.push(`<path d="M-370 120 V370 M-520 245 H-220" stroke="${OUTLINE}" stroke-width="8"/><rect x="-540" y="100" width="40" height="290" fill="#c8553d" ${stroke}/><rect x="-240" y="100" width="40" height="290" fill="#c8553d" ${stroke}/>`);
  // Framed pictures (abstract shapes, no writing).
  room.push(`<rect x="120" y="170" width="150" height="110" fill="#f2f4f3" ${stroke}/><path d="M135 265 L180 200 L215 245 L240 215 L258 265 Z" fill="#44bba4"/><circle cx="235" cy="195" r="12" fill="#f3a712"/>`);
  room.push(`<rect x="320" y="200" width="80" height="100" fill="#29335c" ${stroke}/><circle cx="360" cy="250" r="24" fill="#e4572e"/>`);
  // Shelf + plant.
  room.push(`<rect x="560" y="250" width="220" height="14" fill="#6a3e1f" ${stroke}/>${[0, 1, 2, 3, 4].map((i) => `<rect x="${575 + i * 26}" y="${196 + (i % 2) * 8}" width="20" height="${54 - (i % 2) * 8}" fill="${r.pick(['#e4572e', '#2e86ab', '#f3a712', '#7b4b94', '#44bba4'])}" ${stroke}/>`).join('')}<path d="M720 250 q-30 -60 0 -80 q30 20 0 80" fill="#4f772d" ${stroke}/><rect x="705" y="230" width="30" height="22" fill="#c8553d" ${stroke}/>`);
  // Floor.
  room.push(`<rect x="-2000" y="${GROUND_Y}" width="4000" height="120" fill="#9c6644"/>`);
  for (let x = -2000; x < 2000; x += 120) room.push(`<path d="M${x} ${GROUND_Y} L${x - 60} ${DESIGN_H + 40}" stroke="#7f5539" stroke-width="3"/>`);
  const props = [];
  // Couch and lamp, in front of the wall.
  props.push(`<rect x="-120" y="${GROUND_Y - 150}" width="340" height="90" rx="22" fill="#29335c" ${stroke}/><rect x="-150" y="${GROUND_Y - 100}" width="400" height="80" rx="18" fill="#3f4c82" ${stroke}/><rect x="-140" y="${GROUND_Y - 20}" width="14" height="20" fill="${OUTLINE}"/><rect x="226" y="${GROUND_Y - 20}" width="14" height="20" fill="${OUTLINE}"/>`);
  props.push(`<rect x="-330" y="${GROUND_Y - 250}" width="10" height="250" fill="${OUTLINE}"/><path d="M-370 ${GROUND_Y - 250} L-280 ${GROUND_Y - 250} L-300 ${GROUND_Y - 310} L-350 ${GROUND_Y - 310} Z" fill="#f3d36b" ${stroke}/>`);
  return { sky, layers: [{ parallax: 0.85, svg: room.join('') }, { parallax: 1, svg: props.join('') }], tint: '#f3a712', tintOpacity: 0.05 };
}

function rooftopDusk(seed) {
  const r = rng(`roof:${seed}`);
  const sky = `<defs><linearGradient id="dusk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3d2c6e"/><stop offset="0.55" stop-color="#b83b5e"/><stop offset="1" stop-color="#f6a35b"/></linearGradient></defs><rect width="${DESIGN_W}" height="${DESIGN_H}" fill="url(#dusk)"/><circle cx="300" cy="470" r="90" fill="#ffd27f" opacity="0.95"/>`;
  const sky2 = [];
  for (let x = -1800; x < 1800; x += 70 + r.int(0, 50)) {
    const h = 120 + r.int(0, 240);
    sky2.push(`<rect x="${x}" y="${GROUND_Y - 110 - h}" width="${60 + r.int(0, 50)}" height="${h + 60}" fill="#4a2656" opacity="0.85"/>`);
  }
  const roof = [];
  roof.push(`<rect x="-2000" y="${GROUND_Y - 70}" width="4000" height="70" fill="#7a6c7d" ${stroke}/><rect x="-2000" y="${GROUND_Y}" width="4000" height="120" fill="#5c4f60"/>`);
  roof.push(`<rect x="520" y="${GROUND_Y - 330}" width="170" height="200" rx="10" fill="#8d6e63" ${stroke}/><path d="M510 ${GROUND_Y - 330} L605 ${GROUND_Y - 390} L700 ${GROUND_Y - 330} Z" fill="#6d4c41" ${stroke}/>${[540, 600, 660].map((x) => `<rect x="${x}" y="${GROUND_Y - 130}" width="10" height="60" fill="${OUTLINE}"/>`).join('')}`);
  const bulbs = [];
  for (let x = -900; x < 900; x += 60) {
    const y = GROUND_Y - 330 + Math.sin(((x + 900) / 1800) * Math.PI) * 50;
    bulbs.push(`<circle cx="${x}" cy="${f1(y + 8)}" r="7" fill="#f9ed69" ${stroke}/>`);
  }
  roof.push(`<path d="M-900 ${GROUND_Y - 330} Q0 ${GROUND_Y - 230} 900 ${GROUND_Y - 330}" fill="none" stroke="${OUTLINE}" stroke-width="2"/>${bulbs.join('')}`);
  return { sky, layers: [{ parallax: 0.3, svg: sky2.join('') }, { parallax: 1, svg: roof.join('') }], tint: '#f08a5d', tintOpacity: 0.08 };
}

function parkDay(seed) {
  const r = rng(`park:${seed}`);
  const clouds = Array.from({ length: 5 }, (_, i) => {
    const x = 80 + i * 260 + r.int(-40, 40);
    const y = 70 + r.int(0, 90);
    return `<g opacity="0.95"><ellipse cx="${x}" cy="${y}" rx="70" ry="28" fill="#ffffff"/><ellipse cx="${x + 40}" cy="${y - 16}" rx="44" ry="26" fill="#ffffff"/><ellipse cx="${x - 36}" cy="${y - 8}" rx="34" ry="20" fill="#ffffff"/></g>`;
  }).join('');
  const sky = `<defs><linearGradient id="day" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5fb4f1"/><stop offset="1" stop-color="#c9ecff"/></linearGradient></defs><rect width="${DESIGN_W}" height="${DESIGN_H}" fill="url(#day)"/><circle cx="1120" cy="90" r="50" fill="#fff4b0"/>${clouds}`;
  const hills = `<path d="M-2000 ${GROUND_Y - 120} Q-1500 ${GROUND_Y - 300} -1000 ${GROUND_Y - 140} T0 ${GROUND_Y - 160} T1000 ${GROUND_Y - 130} T2000 ${GROUND_Y - 150} V${GROUND_Y + 100} H-2000 Z" fill="#7fb069"/>`;
  const trees = [];
  for (let x = -1700; x < 1700; x += 260 + r.int(0, 140)) {
    const h = 150 + r.int(0, 90);
    trees.push(`<rect x="${x - 12}" y="${GROUND_Y - 40 - h}" width="24" height="${h}" fill="#6a3e1f" ${stroke}/><circle cx="${x}" cy="${GROUND_Y - 60 - h}" r="${70 + r.int(0, 30)}" fill="${r.pick(['#4f772d', '#5a8f3b', '#3f6b2a'])}" ${stroke}/>`);
  }
  const ground = `<rect x="-2000" y="${GROUND_Y - 40}" width="4000" height="200" fill="#a1c181"/><path d="M-2000 ${GROUND_Y + 10} Q0 ${GROUND_Y - 30} 2000 ${GROUND_Y + 10} V${GROUND_Y + 60} Q0 ${GROUND_Y + 20} -2000 ${GROUND_Y + 60} Z" fill="#e9d8a6"/><rect x="380" y="${GROUND_Y - 110}" width="200" height="16" fill="#8d6e63" ${stroke}/><rect x="380" y="${GROUND_Y - 80}" width="200" height="16" fill="#8d6e63" ${stroke}/><rect x="395" y="${GROUND_Y - 64}" width="12" height="40" fill="${OUTLINE}"/><rect x="553" y="${GROUND_Y - 64}" width="12" height="40" fill="${OUTLINE}"/>`;
  return { sky, layers: [{ parallax: 0.3, svg: hills }, { parallax: 0.65, svg: trees.join('') }, { parallax: 1, svg: ground }], tint: '#ffffff', tintOpacity: 0 };
}

function cafe(seed) {
  const r = rng(`cafe:${seed}`);
  const sky = `<rect width="${DESIGN_W}" height="${DESIGN_H}" fill="#5b3a29"/>`;
  const room = [];
  room.push(`<rect x="-2000" y="0" width="4000" height="${GROUND_Y}" fill="#7f5539"/>`);
  for (let x = -2000; x < 2000; x += 40) room.push(`<rect x="${x}" y="${GROUND_Y - 260}" width="20" height="230" fill="#6b4530"/>`);
  room.push(`<rect x="-2000" y="${GROUND_Y - 280}" width="4000" height="20" fill="#4a2f22"/>`);
  // Blank menu boards.
  room.push(`<rect x="-260" y="70" width="240" height="150" rx="6" fill="#2b2d2f" stroke="#c9a66b" stroke-width="8"/><rect x="20" y="70" width="240" height="150" rx="6" fill="#2b2d2f" stroke="#c9a66b" stroke-width="8"/>`);
  // Pendant lamps.
  for (let x = -900; x <= 900; x += 300) room.push(`<path d="M${x} 0 V120" stroke="${OUTLINE}" stroke-width="3"/><path d="M${x - 34} 150 L${x + 34} 150 L${x + 18} 118 L${x - 18} 118 Z" fill="#ca6702" ${stroke}/><ellipse cx="${x}" cy="152" rx="20" ry="6" fill="#ffe8a3"/>`);
  room.push(`<rect x="-2000" y="${GROUND_Y}" width="4000" height="120" fill="#3a2a22"/>`);
  for (let x = -2000; x < 2000; x += 80) room.push(`<rect x="${x}" y="${GROUND_Y}" width="40" height="40" fill="#e9d8a6" opacity="0.18"/><rect x="${x + 40}" y="${GROUND_Y + 40}" width="40" height="40" fill="#e9d8a6" opacity="0.18"/>`);
  const props = [];
  props.push(`<rect x="420" y="${GROUND_Y - 190}" width="520" height="190" fill="#94d2bd" ${stroke}/><rect x="400" y="${GROUND_Y - 210}" width="560" height="26" fill="#e9d8a6" ${stroke}/><rect x="760" y="${GROUND_Y - 290}" width="90" height="80" rx="8" fill="#c9c3bd" ${stroke}/><rect x="780" y="${GROUND_Y - 270}" width="50" height="10" fill="${OUTLINE}"/>`);
  for (const x of [-620, -380]) props.push(`<ellipse cx="${x}" cy="${GROUND_Y - 150}" rx="80" ry="14" fill="#e9d8a6" ${stroke}/><rect x="${x - 6}" y="${GROUND_Y - 150}" width="12" height="150" fill="${OUTLINE}"/><rect x="${x - 22}" y="${GROUND_Y - 186}" width="22" height="30" rx="4" fill="#f2f4f3" ${stroke}/>`);
  void r;
  return { sky, layers: [{ parallax: 0.85, svg: room.join('') }, { parallax: 1, svg: props.join('') }], tint: '#ca6702', tintOpacity: 0.07 };
}

function studioStage(seed) {
  const r = rng(`stage:${seed}`);
  const sky = `<rect width="${DESIGN_W}" height="${DESIGN_H}" fill="#120f1e"/>`;
  const back = [];
  for (let x = -2000; x < 2000; x += 60) back.push(`<path d="M${x} 0 Q${x + 30} ${GROUND_Y / 2} ${x} ${GROUND_Y}" stroke="#4a1f5c" stroke-width="40" fill="none"/>`);
  for (let i = 0; i < 6; i += 1) {
    const x = -750 + i * 300;
    back.push(`<path d="M${x} -20 L${x - 160 + r.int(-40, 40)} ${GROUND_Y} L${x + 160 + r.int(-40, 40)} ${GROUND_Y} Z" fill="${r.pick(['#f3a712', '#44bba4', '#e4572e', '#7b4b94'])}" opacity="0.13"/>`);
  }
  const floor = `<rect x="-2000" y="${GROUND_Y - 30}" width="4000" height="200" fill="#2b2240"/><ellipse cx="0" cy="${GROUND_Y + 10}" rx="620" ry="60" fill="#f3a712" opacity="0.18"/><rect x="-2000" y="${GROUND_Y - 30}" width="4000" height="10" fill="#f3a712" opacity="0.5"/>`;
  return { sky, layers: [{ parallax: 0.5, svg: back.join('') }, { parallax: 1, svg: floor }], tint: '#7b4b94', tintOpacity: 0.08 };
}

const BUILDERS = { city_night: cityNight, apartment, rooftop_dusk: rooftopDusk, park_day: parkDay, cafe, studio_stage: studioStage };

const cache = new Map();
/** Layers for a kit (cached: sets never change between frames). */
export function locationLayers(kitId, seed = 'set') {
  const id = BUILDERS[kitId] ? kitId : 'apartment';
  const key = `${id}:${seed}`;
  if (!cache.has(key)) {
    if (cache.size > 64) cache.clear();
    cache.set(key, BUILDERS[id](seed));
  }
  return cache.get(key);
}

/** Small thumbnail of a set, used by the Production Bible. */
export function locationThumbSvg(kitId, seed = 'set', { width = 320, height = 180, label } = {}) {
  const L = locationLayers(kitId, seed);
  const layers = L.layers.map((l) => `<g transform="translate(${DESIGN_W / 2} 0)">${l.svg}</g>`).join('');
  const name = label || LOCATION_KITS[kitId]?.label || kitId;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${DESIGN_W} ${DESIGN_H}">${L.sky}${layers}<rect x="0" y="${DESIGN_H - 70}" width="${DESIGN_W}" height="70" fill="#000" opacity="0.55"/><text x="24" y="${DESIGN_H - 24}" font-family="DejaVu Sans, Arial, sans-serif" font-size="40" fill="#fff">${escapeXml(name)}</text></svg>`;
}
