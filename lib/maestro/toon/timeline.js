// Toon Studio timeline: turns a planned shot (who stands where, who says
// what, how the camera frames it) into a function of time. Everything here
// is deterministic, so the browser preview and the CINEX ZERO renderer show
// exactly the same frame for the same time.

import { arr, clamp, ease, hash32, lerp, text } from '../util.js';
import { GROUND_Y, LOCATION_IDS } from './locations.js';
import { EXPRESSIONS, HEAD_CENTER_Y, POSES } from '../characters.js';

export const MARKS = { off_left: -980, far_left: -430, left: -220, center: 0, right: 220, far_right: 430, off_right: 980 };
export const FRAMINGS = {
  wide: { zoom: 1.0, y: 360 },
  two: { zoom: 1.32, y: 392 },
  medium: { zoom: 1.85, y: 372 },
  close: { zoom: 2.6, y: null }, // centred on the speaker's head
  over: { zoom: 1.7, y: 360 },
};
export const MOVES = ['static', 'push', 'pull', 'pan', 'truck'];
const WALK_SPEED = 190; // design units per second
const LINE_GAP = 0.3;
const LEAD_IN = 0.45;
const TAIL = 0.55;

export function markX(mark) {
  if (typeof mark === 'number' && Number.isFinite(mark)) return clamp(mark, -1200, 1200);
  return MARKS[mark] ?? 0;
}

/**
 * Seconds a line takes when no recorded voice is available. Calibrated on
 * CINEX ZERO espeak-ng renders (2026-12-19: 77 words in 16 lines spoke in
 * about 2.8 words per second plus a short onset).
 */
export function estimateLineSeconds(line) {
  const words = String(line || '').split(/\s+/).filter(Boolean).length;
  return clamp(0.15 + words / 2.8, 0.7, 9);
}

/**
 * Compile one shot.
 * voice: optional { [lineId]: { duration, envelope: number[] (100 Hz, 0..1) } }
 */
export function compileShot(shotInput, { voice = {}, rigs = {} } = {}) {
  const shot = shotInput || {};
  const lines = [];
  let cursor = arr(shot.lines).length ? LEAD_IN : 0;
  for (const [i, raw] of arr(shot.lines).entries()) {
    const id = raw.id || `${shot.id || 'shot'}_l${i + 1}`;
    const rec = voice[id];
    const dur = rec?.duration ? Number(rec.duration) : estimateLineSeconds(raw.text);
    lines.push({
      id,
      speaker: raw.speaker,
      text: text(raw.text, 400),
      expression: EXPRESSIONS.includes(raw.expression) ? raw.expression : null,
      pose: POSES.includes(raw.pose) ? raw.pose : null,
      start: cursor,
      end: cursor + dur,
      envelope: Array.isArray(rec?.envelope) ? rec.envelope : null,
    });
    cursor += dur + LINE_GAP;
  }
  const minDur = Number(shot.duration) > 0 ? Number(shot.duration) : 3;
  const duration = Math.max(minDur, lines.length ? cursor - LINE_GAP + TAIL : 0);

  const actors = arr(shot.blocking).map((b, i) => {
    const x0 = markX(b.from ?? b.mark ?? 'center');
    const x1 = markX(b.to ?? b.from ?? b.mark ?? 'center');
    const start = clamp(Number(b.moveAt) || 0.15, 0, duration);
    const moveDur = Math.abs(x1 - x0) / WALK_SPEED;
    return {
      id: b.id,
      order: i,
      x0,
      x1,
      moveStart: start,
      moveEnd: start + moveDur,
      pose: POSES.includes(b.pose) ? b.pose : 'idle',
      expression: EXPRESSIONS.includes(b.expression) ? b.expression : 'neutral',
      heightScale: rigs[b.id]?.build?.height || 1,
      seed: parseInt(hash32(`${shot.id}:${b.id}`).slice(0, 6), 16),
    };
  });

  const framing = FRAMINGS[shot.framing] ? shot.framing : 'wide';
  const move = MOVES.includes(shot.move) ? shot.move : 'static';
  const focusIds = arr(shot.focus).length ? arr(shot.focus) : actors.map((a) => a.id);
  return {
    id: shot.id || 'shot',
    scene_id: shot.scene_id || null,
    location: LOCATION_IDS.includes(shot.location) ? shot.location : 'apartment',
    set_seed: shot.set_seed || shot.scene_id || 'set',
    duration,
    framing,
    move,
    focusIds,
    actors,
    lines,
    title: shot.title ? { text: text(shot.title.text, 80), sub: text(shot.title.sub, 120) } : null,
    fadeIn: Boolean(shot.fadeIn),
    fadeOut: Boolean(shot.fadeOut),
    action: text(shot.action, 300),
  };
}

function actorX(a, t) {
  if (t <= a.moveStart || a.x0 === a.x1) return a.x0;
  if (t >= a.moveEnd) return a.x1;
  return lerp(a.x0, a.x1, ease.inOut((t - a.moveStart) / (a.moveEnd - a.moveStart)));
}

const VOWEL_SHAPES = { a: 'A', i: 'E', e: 'E', o: 'O', u: 'U', y: 'E', w: 'U', m: 'M', b: 'M', p: 'M', f: 'F', v: 'F' };

/** Mouth for a speaker at time t inside a line. */
export function mouthAt(line, t) {
  if (!line || t < line.start || t > line.end) return { shape: 'rest', open: 0 };
  const p = (t - line.start) / Math.max(0.01, line.end - line.start);
  const letters = line.text.toLowerCase().replace(/[^a-z ]/g, '');
  const idx = Math.min(letters.length - 1, Math.floor(p * letters.length));
  let shape = 'E';
  for (let i = idx; i >= Math.max(0, idx - 3); i -= 1) {
    const s = VOWEL_SHAPES[letters[i]];
    if (s) {
      shape = s;
      break;
    }
    if (letters[i] === ' ') {
      shape = 'rest';
      break;
    }
  }
  let open;
  if (line.envelope?.length) {
    const e = line.envelope[Math.min(line.envelope.length - 1, Math.floor((t - line.start) * 100))] || 0;
    open = clamp(e * 1.6, 0, 1);
    if (open < 0.1) shape = 'M';
    else if (shape === 'rest') shape = 'E';
  } else {
    open = shape === 'rest' ? 0.05 : 0.35 + 0.55 * Math.abs(Math.sin(p * line.text.length * 0.9));
  }
  if (shape === 'M') open = Math.min(open, 0.06);
  return { shape, open };
}

function blinkAt(seed, t) {
  const period = 2.6 + (seed % 1000) / 600;
  const offset = (seed % 977) / 977 * period;
  const local = (t + offset) % period;
  if (local < 0.07) return local / 0.07;
  if (local < 0.14) return 1 - (local - 0.07) / 0.07;
  return 0;
}

/** Everything the renderer needs for one frame. */
export function sampleShot(c, t) {
  const time = clamp(t, 0, c.duration);
  const speaking = c.lines.find((l) => time >= l.start && time <= l.end) || null;
  const lastLineBefore = [...c.lines].reverse().find((l) => time > l.end) || null;

  const xs = Object.fromEntries(c.actors.map((a) => [a.id, actorX(a, time)]));
  const actors = c.actors.map((a) => {
    const x = xs[a.id];
    const moving = time > a.moveStart && time < a.moveEnd && a.x0 !== a.x1;
    const others = c.actors.filter((o) => o.id !== a.id);
    let facing = 1;
    if (moving) facing = a.x1 > a.x0 ? 1 : -1;
    else if (speaking && speaking.speaker !== a.id && xs[speaking.speaker] !== undefined) facing = xs[speaking.speaker] >= x ? 1 : -1;
    else if (others.length) facing = others.reduce((s, o) => s + xs[o.id], 0) / others.length >= x ? 1 : -1;
    else facing = x > 0 ? -1 : 1;
    const isSpeaker = speaking?.speaker === a.id;
    const myLine = isSpeaker ? speaking : null;
    let pose = moving ? 'walk' : a.pose;
    if (!moving && myLine) pose = myLine.pose || (a.pose === 'idle' ? 'talk' : a.pose);
    let expression = a.expression;
    const lastMine = [...c.lines].reverse().find((l) => l.speaker === a.id && time >= l.start);
    if (lastMine?.expression) expression = lastMine.expression;
    // Listeners react to the line just said.
    if (!isSpeaker && lastLineBefore && lastLineBefore.speaker !== a.id && time - lastLineBefore.end < 0.6 && lastLineBefore.expression === 'surprised') expression = 'surprised';
    return {
      id: a.id,
      x,
      y: GROUND_Y,
      facing,
      pose,
      expression,
      mouth: mouthAt(myLine, time),
      blink: blinkAt(a.seed, time),
      walkPhase: moving ? Math.abs(x - a.x0) / 150 : 0,
      gesture: time * 0.55 + (a.seed % 100) / 100,
      lookX: 0.6,
      breathe: time / 3.2 + (a.seed % 50) / 50,
      speaking: isSpeaker,
      heightScale: a.heightScale,
    };
  });

  // Camera.
  const f = FRAMINGS[c.framing];
  const focusActors = actors.filter((a) => c.focusIds.includes(a.id));
  const pool = focusActors.length ? focusActors : actors;
  let camX = pool.length ? pool.reduce((s, a) => s + a.x, 0) / pool.length : 0;
  let camY = f.y;
  if (c.framing === 'close') {
    const subject = pool[0];
    camY = GROUND_Y - (HEAD_CENTER_Y - 34) * (subject?.heightScale || 1);
    if (subject) camX = subject.x;
  }
  let zoom = f.zoom;
  if (c.framing !== 'close' && pool.length > 1) {
    // Keep everyone in the focus group in frame.
    const spread = Math.max(...pool.map((a) => a.x)) - Math.min(...pool.map((a) => a.x));
    zoom = Math.max(1, Math.min(zoom, (1280 * 0.78) / (spread + 260)));
    camY = lerp(360, f.y, (zoom - 1) / Math.max(0.01, f.zoom - 1));
  }
  const p =c.duration > 0 ? time / c.duration : 0;
  if (c.move === 'push') zoom *= lerp(0.9, 1.08, ease.inOut(p));
  if (c.move === 'pull') zoom *= lerp(1.12, 0.92, ease.inOut(p));
  if (c.move === 'pan') camX += lerp(-140, 140, ease.inOut(p));
  if (c.framing === 'over' && pool.length) camX += 60;

  let fade = 0;
  if (c.fadeIn && time < 0.6) fade = 1 - time / 0.6;
  if (c.fadeOut && time > c.duration - 0.8) fade = Math.max(fade, (time - (c.duration - 0.8)) / 0.8);

  return {
    t: time,
    location: c.location,
    set_seed: c.set_seed,
    camera: { x: camX, y: camY, zoom },
    actors,
    subtitle: speaking ? { speaker: speaking.speaker, text: speaking.text } : null,
    title: c.title ? { ...c.title, alpha: clamp(Math.min(time / 0.5, (c.duration - time) / 0.5), 0, 1) } : null,
    fade: clamp(fade, 0, 1),
  };
}
