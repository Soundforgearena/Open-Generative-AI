// CINEX ZERO audio: everything is synthesised or recorded locally.
//  - WAV read/write (16-bit PCM)
//  - toon voice (built-in, no dependencies) for machines without espeak-ng
//  - a small procedural score per scene mood
//  - mixing with dialogue ducking and a loudness-safe peak limit
// Pure JS (no Node APIs), so it can also run in a browser worker.

import { clamp, hash32, rng } from '../util.js';

export const SAMPLE_RATE = 44100;

export function encodeWav(samples, sampleRate = SAMPLE_RATE) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) v.setInt16(44 + i * 2, Math.round(clamp(samples[i], -1, 1) * 32767), true);
  return new Uint8Array(buf);
}

/** Decode a 16-bit PCM WAV (mono or stereo -> mono). */
export function decodeWav(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 12;
  let fmt = null;
  while (p + 8 <= u8.length) {
    const id = String.fromCharCode(...u8.slice(p, p + 4));
    let size = v.getUint32(p + 4, true);
    if (id === 'fmt ') fmt = { channels: v.getUint16(p + 10, true), rate: v.getUint32(p + 12, true), bits: v.getUint16(p + 22, true) };
    if (id === 'data') {
      if (!fmt || fmt.bits !== 16) throw new Error('Only 16-bit PCM WAV is supported.');
      // espeak-ng --stdout writes 0x7fffffff sizes when streaming.
      if (size === 0 || size > u8.length - p - 8) size = u8.length - p - 8;
      const frames = Math.floor(size / (2 * fmt.channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i += 1) {
        let s = 0;
        for (let c = 0; c < fmt.channels; c += 1) s += v.getInt16(p + 8 + (i * fmt.channels + c) * 2, true);
        out[i] = s / fmt.channels / 32768;
      }
      return { samples: out, sampleRate: fmt.rate };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error('WAV has no data chunk.');
}

export function resample(samples, from, to = SAMPLE_RATE) {
  if (from === to) return Float32Array.from(samples);
  const ratio = from / to;
  const n = Math.floor(samples.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const f = x - i0;
    out[i] = (samples[i0] || 0) * (1 - f) + (samples[i0 + 1] || 0) * f;
  }
  return out;
}

/** Trim leading/trailing near-silence. */
export function trimSilence(samples, threshold = 0.01, pad = 0.03, rate = SAMPLE_RATE) {
  let a = 0;
  let b = samples.length - 1;
  while (a < b && Math.abs(samples[a]) < threshold) a += 1;
  while (b > a && Math.abs(samples[b]) < threshold) b -= 1;
  const p = Math.round(pad * rate);
  return samples.slice(Math.max(0, a - p), Math.min(samples.length, b + p));
}

/** Mouth-opening envelope at 100 Hz (0..1), from the actual voice audio. */
export function envelope(samples, rate = SAMPLE_RATE) {
  const hop = Math.round(rate / 100);
  const out = [];
  let peak = 1e-6;
  for (let i = 0; i < samples.length; i += hop) {
    let s = 0;
    const end = Math.min(samples.length, i + hop);
    for (let j = i; j < end; j += 1) s += samples[j] * samples[j];
    const rms = Math.sqrt(s / Math.max(1, end - i));
    out.push(rms);
    peak = Math.max(peak, rms);
  }
  // Light smoothing so mouths don't chatter.
  return out.map((v, i) => Math.round(((v + (out[i - 1] ?? v) + (out[i + 1] ?? v)) / 3 / peak) * 1000) / 1000);
}

/**
 * Built-in toon voice: syllable "babble" with the character's pitch, rising
 * on questions. Used when no local TTS engine is installed.
 */
export function toonVoice(text, { pitch = 50, rate = 165, seed = 'v' } = {}) {
  const syllables = Math.max(1, (String(text).toLowerCase().match(/[aeiouy]+/g) || []).length);
  const sylDur = clamp(0.95 / (rate / 60), 0.11, 0.22);
  const f0 = 95 + pitch * 2.4;
  const question = /\?\s*$/.test(text);
  const r = rng(`${seed}:${hash32(text)}`);
  const n = Math.round((syllables * sylDur + 0.1) * SAMPLE_RATE);
  const out = new Float32Array(n);
  let phase = 0;
  for (let s = 0; s < syllables; s += 1) {
    const start = Math.round(s * sylDur * SAMPLE_RATE);
    const len = Math.round(sylDur * SAMPLE_RATE * 0.86);
    const prog = s / Math.max(1, syllables - 1);
    const contour = question ? 1 + prog * prog * 0.35 : 1 + 0.08 - prog * 0.16;
    const f = f0 * contour * (0.94 + r.next() * 0.12);
    const formant = 2 + r.next() * 2;
    for (let i = 0; i < len && start + i < n; i += 1) {
      const t = i / len;
      const env = Math.sin(Math.PI * Math.min(1, t * 1.15)) ** 0.7;
      phase += (2 * Math.PI * f) / SAMPLE_RATE;
      const v = Math.sin(phase) * 0.55 + Math.sin(phase * 2) * 0.25 + Math.sin(phase * formant) * 0.18 + Math.sin(phase * 3) * 0.08;
      out[start + i] += v * env * 0.5;
    }
  }
  return out;
}

const NOTE = (midi) => 440 * 2 ** ((midi - 69) / 12);
const MOODS = {
  worried: { key: 57, minor: true, bpm: 92, hats: true },
  neutral: { key: 60, minor: false, bpm: 100, hats: true },
  angry: { key: 52, minor: true, bpm: 118, hats: true },
  happy: { key: 62, minor: false, bpm: 112, hats: true },
  sad: { key: 55, minor: true, bpm: 76, hats: false },
};

/** Procedural score bed for `seconds` in a mood. */
export function scoreBed(seconds, mood = 'neutral', seed = 'score') {
  const m = MOODS[mood] || MOODS.neutral;
  const r = rng(`${seed}:${mood}`);
  const n = Math.round(seconds * SAMPLE_RATE);
  const out = new Float32Array(n);
  const prog = m.minor ? [[0, 3, 7], [-4, 0, 3], [-2, 2, 5], [-5, -1, 2]] : [[0, 4, 7], [-5, -1, 2], [-3, 0, 4], [-7, -3, 0]];
  const beat = 60 / m.bpm;
  const bar = beat * 4;
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const barIdx = Math.floor(t / bar) % prog.length;
    const chord = prog[barIdx];
    const inBar = (t % bar) / bar;
    const swell = 0.6 + 0.4 * Math.sin(Math.PI * inBar);
    let v = 0;
    for (const iv of chord) {
      const f = NOTE(m.key + iv);
      v += Math.sin(2 * Math.PI * f * t) * 0.05 + Math.sin(2 * Math.PI * f * 1.003 * t) * 0.04;
    }
    // Bass on each beat.
    const inBeat = (t % beat) / beat;
    v += Math.sin(2 * Math.PI * NOTE(m.key + chord[0] - 24) * t) * 0.16 * Math.exp(-inBeat * 3.5);
    // Plucked arpeggio, eighth notes.
    const eighth = beat / 2;
    const k = Math.floor(t / eighth);
    const inE = (t % eighth) / eighth;
    const arp = NOTE(m.key + chord[k % 3] + 12);
    v += Math.sin(2 * Math.PI * arp * t) * 0.07 * Math.exp(-inE * 6);
    out[i] = v * swell;
  }
  if (m.hats) {
    const step = Math.round((beat / 2) * SAMPLE_RATE);
    for (let s = step; s < n; s += step) {
      const len = Math.round(0.03 * SAMPLE_RATE);
      for (let j = 0; j < len && s + j < n; j += 1) out[s + j] += (r.next() * 2 - 1) * 0.05 * (1 - j / len);
    }
  }
  return out;
}

/** Mix voices over a bed with ducking. clips: [{ at (s), samples }]. */
export function mixDown(totalSeconds, beds, clips, { bedGain = 0.5, duckTo = 0.35 } = {}) {
  const n = Math.round(totalSeconds * SAMPLE_RATE) + SAMPLE_RATE;
  const out = new Float32Array(n);
  const talk = new Uint8Array(Math.ceil(n / 441));
  for (const c of clips) {
    const s0 = Math.round(c.at * SAMPLE_RATE);
    for (let i = 0; i < c.samples.length && s0 + i < n; i += 1) out[s0 + i] += c.samples[i];
    for (let k = Math.floor(s0 / 441); k < Math.min(talk.length, (s0 + c.samples.length) / 441); k += 1) talk[k] = 1;
  }
  let gain = bedGain;
  for (const b of beds) {
    const s0 = Math.round(b.at * SAMPLE_RATE);
    for (let i = 0; i < b.samples.length && s0 + i < n; i += 1) {
      const target = talk[Math.floor((s0 + i) / 441)] ? bedGain * duckTo : bedGain;
      gain += (target - gain) * 0.0004;
      out[s0 + i] += b.samples[i] * gain;
    }
  }
  let peak = 1e-6;
  for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(out[i]));
  const norm = peak > 0.89 ? 0.89 / peak : 1;
  for (let i = 0; i < n; i += 1) out[i] *= norm;
  return out.slice(0, Math.round(totalSeconds * SAMPLE_RATE));
}
