// Animated lyrics for music videos: which words are on screen when.
//
// Pure functions (browser, server and tests). The words are the creator's
// lyrics and the timing is Song Sync's; lib/exports/lyric-overlay.js draws
// them with HyperFrames and the finished-video render lays them on top.

import { wordTimes } from './lyrics.js';

export const LYRIC_FPS = 30; // same as the finished video

export const LYRIC_STYLES = [
  { id: 'off', label: 'Off', hint: 'No words on screen' },
  { id: 'cinematic', label: 'Cinematic', hint: 'Elegant lettering that fades in word by word' },
  { id: 'singalong', label: 'Sing-along', hint: 'Each word fills with gold as it is sung' },
  { id: 'impact', label: 'Impact', hint: 'Big bold words that land on the vocal' },
];

/** A known style id; anything else is "off". */
export function cleanLyricStyle(value) {
  return LYRIC_STYLES.some((s) => s.id === value) ? value : 'off';
}

/**
 * The lyrics to put on this project's finished video, or null. Needs a style,
 * timing the creator has confirmed, and that timing must belong to the song
 * now on the project (a replaced song makes the old timing wrong).
 */
export function projectLyrics(project, songId) {
  const style = cleanLyricStyle(project?.visual_identity?.lyric_style);
  return style !== 'off' && lyricsTimed(project, songId) ? { style, lines: project.director_plan.music.lines } : null;
}

/** True once this music video has confirmed timing for its current song. */
export function lyricsTimed(project, songId) {
  const music = project?.director_plan?.music;
  return Boolean(project?.lane === 'music_video' && music?.confirmed && music.lines?.length && songId && music.song_id === songId);
}

/** Words as they can be drawn: no emoji, control characters or stray space. */
function cleanText(text) {
  return String(text || '').normalize('NFC')
    .replace(/[\p{Extended_Pictographic}\p{Cc}\p{Cf}\uFE0F]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** [{ text, start, end }] for one line, following any edits to its timing. */
export function lineWords(line) {
  const from = Number(line.start_ms); const to = Number(line.end_ms);
  const raw = String(line.text || '').split(/\s+/).filter(Boolean);
  let times = line.words;
  const span = line.words_span;
  if (!Array.isArray(times) || times.length !== raw.length || !(span?.[1] > span?.[0])) {
    times = wordTimes(line.text, [], from, to); // timed before words were kept
  } else if (span[0] !== from || span[1] !== to) {
    // The creator nudged the line: its words move and stretch with it.
    const scale = (to - from) / (span[1] - span[0]);
    times = times.map(([s, e]) => [from + (s - span[0]) * scale, from + (e - span[0]) * scale]);
  }
  return raw
    .map((w, i) => ({ text: cleanText(w), start: Math.round(times[i][0]), end: Math.round(times[i][1]) }))
    .filter((w) => w.text);
}

const LEAD_MS = 150; // on screen just before the first word
const HOLD_MS = 600; // and for a moment after the last
const PAUSE_MS = 900; // a breath this long inside a line starts a new card
const CHARS = { cinematic: 42, singalong: 38, impact: 28 };

/** Cut one line into cards short enough to read at a glance. */
function cards(words, limit) {
  const runs = [[]];
  words.forEach((w, i) => {
    if (i && w.start - words[i - 1].end >= PAUSE_MS) runs.push([]);
    runs[runs.length - 1].push(w);
  });
  return runs.flatMap((run) => {
    const length = (list) => list.reduce((n, w) => n + w.text.length + 1, -1);
    const parts = Math.ceil(length(run) / limit);
    if (parts <= 1) return [run];
    // Even cards, breaking after a comma or full stop when one is close.
    const target = length(run) / parts;
    const out = [[]];
    run.forEach((w, i) => {
      const card = out[out.length - 1];
      card.push(w);
      const n = length(card);
      const left = run.length - i - 1;
      const next = left ? n + 1 + run[i + 1].text.length : 0;
      if (left > 1 && (n >= target || next > limit || (/[,.;:!?]$/.test(w.text) && n >= target * 0.65))) out.push([]);
    });
    return out;
  });
}

/** Cards in song order: [{ start, end, words: [{ text, start, end }] }] (ms). */
export function planLyricCues(lines, { style = 'cinematic', size = { width: 1920, height: 1080 }, totalMs = Infinity } = {}) {
  const ratio = size.width / size.height;
  const limit = Math.round((CHARS[style] || 38) * (ratio >= 1.3 ? 1 : ratio >= 0.9 ? 0.8 : 0.6));
  const cues = lines
    .flatMap((line) => cards(lineWords(line), limit))
    .filter((words) => words.length)
    .map((words) => ({ start: Math.max(0, words[0].start - LEAD_MS), end: words[words.length - 1].end + HOLD_MS, words }));
  for (let i = 0; i < cues.length - 1; i += 1) {
    const a = cues[i]; const b = cues[i + 1];
    const sung = a.words[a.words.length - 1].end;
    // One card at a time: the next may not arrive before this one is sung.
    b.start = Math.max(b.start, Math.min(sung, b.words[0].start), a.start + 1);
    a.end = Math.min(a.end, b.start);
  }
  return cues
    .map((c) => ({ ...c, end: Math.min(c.end, totalMs) }))
    .filter((c) => c.end - c.start >= 80);
}

/**
 * Group cards into short stretches to draw. Parts of the song with nobody
 * singing are never drawn, which is most of the saving on server time.
 * Returns [{ startFrame, frames, cues }] with cue times relative to startFrame.
 */
export function lyricStretches(cues, { maxMs = 30_000, gapMs = 1_500 } = {}) {
  const groups = [];
  for (const cue of cues) {
    const g = groups[groups.length - 1];
    if (g && cue.start - g[g.length - 1].end <= gapMs && cue.end - g[0].start <= maxMs) g.push(cue);
    else groups.push([cue]);
  }
  return groups.map((g) => {
    const startFrame = Math.floor((g[0].start / 1000) * LYRIC_FPS);
    const endFrame = Math.ceil((g[g.length - 1].end / 1000) * LYRIC_FPS);
    const zero = (startFrame / LYRIC_FPS) * 1000;
    const rel = (ms) => Math.round(ms - zero);
    return {
      startFrame,
      frames: Math.max(1, endFrame - startFrame),
      cues: g.map((c) => ({ start: rel(c.start), end: rel(c.end), words: c.words.map((w) => ({ text: w.text, start: rel(w.start), end: rel(w.end) })) })),
    };
  });
}

const even = (n) => Math.round(n / 2) * 2;

/**
 * The strip of the picture the lyrics live in. Wide video: low in the frame,
 * above the corner watermark. Tall video: higher, clear of the buttons and
 * captions TikTok, Reels and Shorts lay over the bottom.
 */
export function lyricBand({ width, height }) {
  const short = Math.min(width, height);
  const bottom = height > width * 1.1 ? height * 0.7 : height * 0.92;
  const h = even(short * 0.34);
  return { x: 0, y: even(bottom - h), width: even(width), height: h };
}
