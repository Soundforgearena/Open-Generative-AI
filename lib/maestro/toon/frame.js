// One Toon Studio frame as SVG. The browser shows it directly; CINEX ZERO
// rasterises it locally (sharp/librsvg) and pipes it to ffmpeg.

import { characterSvg, normalizeRig, OUTLINE } from '../characters.js';
import { escapeXml } from '../util.js';
import { DESIGN_H, DESIGN_W, locationLayers } from './locations.js';

const f2 = (v) => (Math.round(v * 100) / 100).toString();

function wrap(s, max = 46) {
  const words = String(s).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

/**
 * frameSvg(sample, { rigs: { [id]: rig }, names: { [id]: display }, width, height, subtitles })
 */
export function frameSvg(sample, { rigs = {}, names = {}, width = 1280, height = 720, subtitles = true, watermark = '' } = {}) {
  const L = locationLayers(sample.location, sample.set_seed);
  const { x: camX, y: camY, zoom } = sample.camera;
  const parts = [];
  parts.push(L.sky);
  for (const layer of L.layers) {
    const px = camX * layer.parallax;
    const z = 1 + (zoom - 1) * layer.parallax;
    parts.push(`<g transform="translate(${DESIGN_W / 2} ${DESIGN_H / 2}) scale(${f2(z)}) translate(${f2(-px)} ${f2(-camY)})">${layer.svg}</g>`);
  }
  // Actors, back to front by x distance from camera (stable order).
  const actors = [...sample.actors].sort((a, b) => Number(a.speaking) - Number(b.speaking));
  const drawn = actors
    .map((a) => {
      const rig = rigs[a.id] ? normalizeRig(rigs[a.id]) : normalizeRig({ name: a.id });
      return characterSvg(rig, { ...a, x: a.x, y: a.y });
    })
    .join('');
  parts.push(`<g transform="translate(${DESIGN_W / 2} ${DESIGN_H / 2}) scale(${f2(zoom)}) translate(${f2(-camX)} ${f2(-camY)})">${drawn}</g>`);
  if (L.tintOpacity) parts.push(`<rect width="${DESIGN_W}" height="${DESIGN_H}" fill="${L.tint}" opacity="${L.tintOpacity}"/>`);
  parts.push(`<rect width="${DESIGN_W}" height="${DESIGN_H}" fill="url(#vig)"/>`);

  if (sample.title && sample.title.alpha > 0) {
    parts.push(`<g opacity="${f2(sample.title.alpha)}"><rect x="0" y="250" width="${DESIGN_W}" height="200" fill="#000" opacity="0.55"/><text x="${DESIGN_W / 2}" y="345" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="64" fill="#ffffff">${escapeXml(sample.title.text)}</text>${sample.title.sub ? `<text x="${DESIGN_W / 2}" y="400" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" fill="#f3d36b">${escapeXml(sample.title.sub)}</text>` : ''}</g>`);
  }
  if (subtitles && sample.subtitle) {
    const rows = wrap(sample.subtitle.text);
    const name = names[sample.subtitle.speaker] || sample.subtitle.speaker;
    const baseY = DESIGN_H - 40 - (rows.length - 1) * 40;
    const textRows = rows
      .map((r, i) => `<text x="${DESIGN_W / 2}" y="${baseY + i * 40}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="32" fill="#ffffff" stroke="${OUTLINE}" stroke-width="6" paint-order="stroke" stroke-linejoin="round">${escapeXml(r)}</text>`)
      .join('');
    parts.push(`<text x="${DESIGN_W / 2}" y="${baseY - 42}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#f3d36b" stroke="${OUTLINE}" stroke-width="5" paint-order="stroke">${escapeXml(name)}</text>${textRows}`);
  }
  if (watermark) parts.push(`<text x="${DESIGN_W - 20}" y="36" text-anchor="end" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" fill="#ffffff" opacity="0.55">${escapeXml(watermark)}</text>`);
  if (sample.fade > 0) parts.push(`<rect width="${DESIGN_W}" height="${DESIGN_H}" fill="#000" opacity="${f2(sample.fade)}"/>`);
  const defs = `<defs><radialGradient id="vig" cx="0.5" cy="0.5" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.38"/></radialGradient></defs>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${DESIGN_W} ${DESIGN_H}" preserveAspectRatio="xMidYMid slice">${defs}${parts.join('')}</svg>`;
}
