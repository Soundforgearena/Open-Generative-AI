// Server only: turns recorded scene voices into per-line audio and an
// episode's dialogue track (the "song" each lip-synced scene is cut from).
// Uses ffmpeg, already in the production image.

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../exports/render-video.js';
import { splitTurns } from './cloud-voices.js';
import { dialogueLayout } from './studio-handoff.js';

export const TRACK_RATE = 24000;

async function withTemp(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'maestro-voice-'));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

/** Any audio file (mp3/wav) -> mono Float32 PCM at TRACK_RATE. */
export async function decodeAudio(buffer) {
  return withTemp(async (dir) => {
    const input = path.join(dir, 'in');
    const out = path.join(dir, 'out.raw');
    await writeFile(input, buffer);
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-ac', '1', '-ar', String(TRACK_RATE), '-f', 'f32le', out], { timeoutMs: 60_000 });
    const raw = await readFile(out);
    return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4)).slice();
  });
}

function trim(samples, floor = 0.01) {
  let a = 0;
  let b = samples.length;
  while (a < b && Math.abs(samples[a]) < floor) a += 1;
  while (b > a && Math.abs(samples[b - 1]) < floor) b -= 1;
  const pad = Math.round(TRACK_RATE * 0.03);
  return samples.slice(Math.max(0, a - pad), Math.min(samples.length, b + pad));
}

/**
 * Recorded scenes -> { [lineId]: Float32Array }.
 * scenes: [{ lines: [{ id, chars }], pcm: Float32Array }].
 */
export function linesFromScenes(scenes) {
  const out = {};
  for (const sc of scenes) {
    const parts = splitTurns(sc.pcm, TRACK_RATE, sc.lines.map((l) => l.chars));
    sc.lines.forEach((l, i) => { if (parts[i]) out[l.id] = trim(sc.pcm.slice(parts[i].start, parts[i].end)); });
  }
  return out;
}

export const lineSecondsOf = (lines) => Object.fromEntries(Object.entries(lines).map(([id, pcm]) => [id, pcm.length / TRACK_RATE]));

/** The episode's dialogue track as MP3, every line at its scene's place. */
export async function dialogueTrackMp3(windows, lines, totalMs) {
  const seconds = lineSecondsOf(lines);
  const track = new Float32Array(Math.ceil((totalMs / 1000 + 0.5) * TRACK_RATE));
  for (const { lineId, atMs } of dialogueLayout(windows, seconds)) {
    const pcm = lines[lineId];
    if (!pcm) continue;
    const at = Math.round((atMs / 1000) * TRACK_RATE);
    for (let i = 0; i < pcm.length && at + i < track.length; i += 1) track[at + i] += pcm[i];
  }
  for (let i = 0; i < track.length; i += 1) track[i] = Math.max(-1, Math.min(1, track[i]));
  return withTemp(async (dir) => {
    const raw = path.join(dir, 'track.raw');
    const out = path.join(dir, 'track.mp3');
    await writeFile(raw, Buffer.from(track.buffer));
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', String(TRACK_RATE), '-ac', '1', '-i', raw, '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '192k', out], { timeoutMs: 120_000 });
    return readFile(out);
  });
}
