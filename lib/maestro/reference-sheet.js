// Server only: the creator's own reference pictures for each character,
// composed into one labelled sheet. The Studio uses that sheet as the
// picture reference for every shot (visual_identity.cast_sheet), so each
// character keeps the face, hair and outfit the creator showed.

import { escapeXml } from './util.js';

export const REF_MAX_CHARACTERS = 6;
export const REF_MAX_PER_CHARACTER = 3;
export const REF_MAX_BYTES = 4 * 1024 * 1024;
const DATA_URL = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/;

/** Validated pictures: [{ name, images: Buffer[] }] (bad entries dropped). */
export function readReferences(input, castNames = []) {
  const allowed = new Set(castNames.map((n) => String(n || '').trim()).filter(Boolean));
  const out = [];
  for (const entry of Array.isArray(input) ? input.slice(0, REF_MAX_CHARACTERS) : []) {
    const name = String(entry?.name || '').trim().slice(0, 60);
    if (!name || (allowed.size && !allowed.has(name))) continue;
    if (entry?.rights !== true) continue; // the creator confirmed they own or made these
    const images = [];
    for (const url of Array.isArray(entry.images) ? entry.images.slice(0, REF_MAX_PER_CHARACTER) : []) {
      const m = DATA_URL.exec(String(url || ''));
      if (!m) continue;
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 0 && buf.length <= REF_MAX_BYTES) images.push(buf);
    }
    if (images.length) out.push({ name, images });
  }
  return out;
}

/** One PNG: a column per character, its pictures stacked, its name under them. */
export async function referenceSheetPng(entries, sharpImpl) {
  const sharp = sharpImpl || (await import('sharp')).default;
  const CELL = 512;
  const LABEL = 64;
  const rows = Math.max(...entries.map((e) => e.images.length));
  const width = CELL * entries.length;
  const height = CELL * rows + LABEL;
  const layers = [];
  for (let c = 0; c < entries.length; c += 1) {
    for (let r = 0; r < entries[c].images.length; r += 1) {
      const tile = await sharp(entries[c].images[r]).rotate().resize(CELL, CELL, { fit: 'contain', background: '#ffffff' }).png().toBuffer();
      layers.push({ input: tile, left: c * CELL, top: r * CELL });
    }
  }
  const labels = entries.map((e, c) => `<text x="${c * CELL + CELL / 2}" y="${CELL * rows + 44}" text-anchor="middle" font-family="Arial, sans-serif" font-size="34" font-weight="700" fill="#111">${escapeXml(e.name)}</text>`).join('');
  layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${labels}</svg>`), left: 0, top: 0 });
  return sharp({ create: { width, height, channels: 3, background: '#ffffff' } }).composite(layers).png().toBuffer();
}
