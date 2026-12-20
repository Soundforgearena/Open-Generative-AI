// Visual Production Bible: the single source of truth for how a production
// looks — cast (locked character assets), sets, palette and the continuity
// rules — and a check that every planned shot still matches it.

import { arr, escapeXml, hash32 } from './util.js';
import { characterSvg, normalizeRig, OUTLINE, rigHash } from './characters.js';
import { LOCATION_KITS, locationThumbSvg } from './toon/locations.js';
import { SKILL_RULES } from './showrunner.js';

export const BIBLE_VERSION = 1;

export function buildBible(plan) {
  const characters = arr(plan?.cast).map((c) => {
    const rig = normalizeRig(c.rig);
    return { id: c.id, name: c.name, role: c.role, goal: c.goal, flaw: c.flaw, asset_id: c.asset_id, asset_version: c.asset_version, hash: rigHash(rig), rig };
  });
  const locations = arr(plan?.locations).map((l) => ({ id: l.id, kit: l.kit, name: l.name, mood: LOCATION_KITS[l.kit]?.mood || 'neutral', palette: LOCATION_KITS[l.kit]?.palette || [] }));
  const palette = [...new Set(characters.flatMap((c) => [c.rig.outfit.top.color, c.rig.outfit.bottom.color]).concat(locations.flatMap((l) => l.palette.slice(0, 2))))].slice(0, 12);
  const bible = {
    kind: 'cinex.production_bible',
    version: BIBLE_VERSION,
    plan_id: plan?.id || null,
    series: { title: plan?.series?.title || '', logline: plan?.series?.logline || '', genre: plan?.series?.genre || '', style: 'Flat 2D toon, bold 3.5px ink outline, soft vignette, no on-screen writing except subtitles and titles.' },
    characters,
    locations,
    palette,
    locked: Object.fromEntries(characters.map((c) => [c.id, c.hash])),
    rules: [
      'A character is drawn only from their locked asset; a look change makes a new asset version and must be approved in the Bible.',
      'Sets are reused by kit and seed so the same place looks the same in every episode.',
      'Signs and boards stay blank unless the creator sets the words.',
      ...SKILL_RULES.map((r) => r.rule),
    ],
  };
  bible.id = `bible_${hash32({ c: bible.locked, l: locations.map((l) => l.id) })}`;
  return bible;
}

/** Every mismatch between the plan's shots/cast and the Bible. Empty = continuity holds. */
export function verifyContinuity(bible, plan) {
  const issues = [];
  const locked = bible?.locked || {};
  for (const c of arr(plan?.cast)) {
    const h = rigHash(c.rig);
    if (!locked[c.id]) issues.push({ type: 'not_in_bible', character: c.id, message: `${c.name} is not in the Production Bible.` });
    else if (locked[c.id] !== h) issues.push({ type: 'look_changed', character: c.id, message: `${c.name}'s look changed since the Bible was locked (${locked[c.id]} -> ${h}).` });
  }
  for (const ep of arr(plan?.episodes)) for (const sc of arr(ep.scenes)) for (const sh of arr(sc.shots)) {
    for (const b of arr(sh.blocking)) if (!locked[b.id]) issues.push({ type: 'unknown_character', shot: sh.id, character: b.id, message: `Shot ${sh.id} uses ${b.id}, who is not in the Bible.` });
    for (const l of arr(sh.lines)) if (!arr(sh.blocking).some((b) => b.id === l.speaker)) issues.push({ type: 'offscreen_speaker', shot: sh.id, character: l.speaker, message: `In ${sh.id}, ${l.speaker} speaks but is not on screen.` });
  }
  return issues;
}

const nested = (svg, x, y, w, h) => svg.replace(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="\d+" height="\d+"/, `<svg x="${x}" y="${y}" width="${w}" height="${h}"`);

/** One-page visual Bible sheet (1600x1000 SVG). */
export function bibleSheetSvg(bible) {
  const W = 1600;
  const H = 1000;
  const parts = [`<rect width="${W}" height="${H}" fill="#f7f3ea"/>`];
  parts.push(`<text x="40" y="64" font-family="DejaVu Sans, Arial, sans-serif" font-size="40" font-weight="700" fill="${OUTLINE}">${escapeXml(bible.series.title)} — Production Bible</text>`);
  parts.push(`<text x="40" y="100" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" fill="#444">${escapeXml(bible.series.logline.slice(0, 140))}</text>`);
  parts.push(`<text x="40" y="150" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="${OUTLINE}">Cast (locked assets)</text>`);
  const n = Math.max(1, bible.characters.length);
  const cellW = Math.min(300, (W - 80) / n);
  bible.characters.forEach((c, i) => {
    const cx = 40 + cellW * i + cellW / 2;
    parts.push(`<rect x="${40 + cellW * i + 6}" y="165" width="${cellW - 12}" height="440" rx="14" fill="#ffffff" stroke="#e0d8c8" stroke-width="2"/>`);
    parts.push(characterSvg(c.rig, { x: cx, y: 545, scale: 0.92, expression: 'happy', pose: 'idle', mouth: { shape: 'rest', open: 0 }, breathe: 0.25 }));
    parts.push(`<text x="${cx}" y="580" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="700" fill="${OUTLINE}">${escapeXml(c.name)}</text>`);
    parts.push(`<text x="${cx}" y="598" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" fill="#666">${escapeXml(c.role)} · v${c.asset_version} · ${c.hash}</text>`);
  });
  parts.push(`<text x="40" y="655" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="${OUTLINE}">Sets</text>`);
  bible.locations.slice(0, 4).forEach((l, i) => {
    parts.push(nested(locationThumbSvg(l.kit, l.kit, { width: 320, height: 180, label: l.name }), 40 + i * 340, 670, 320, 180));
  });
  parts.push(`<text x="40" y="895" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="${OUTLINE}">Palette</text>`);
  bible.palette.forEach((c, i) => parts.push(`<rect x="${40 + i * 52}" y="910" width="44" height="44" rx="8" fill="${c}" stroke="${OUTLINE}" stroke-width="2"/>`));
  parts.push(`<text x="${W - 40}" y="${H - 24}" text-anchor="end" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" fill="#888">${escapeXml(bible.id)} · style: flat 2D toon</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
}
