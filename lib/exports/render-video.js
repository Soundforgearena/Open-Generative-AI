// Finished-video renderer.
//
// Joins each scene's chosen take in order, lays the project's soundtrack under
// it when one was uploaded, and burns in the CineXVideo watermark: the logo in
// the top-right corner and the app name in the bottom-right corner. The result
// is a single MP4 (H.264 + AAC, fast-start) that plays everywhere and uploads
// cleanly to TikTok, YouTube, Instagram and Reels.
//
// Files live in a private temp folder only while the render runs and the
// download streams; nothing is kept in cloud storage.

import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, statfs, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { openPublicMedia } from './public-media.js';
import { estimateTempo, TEMPO_SAMPLE_RATE } from '../music/beat.js';
import { loudnessCurve } from '../music/energy.js';
import { renderLyricStrips } from './lyric-overlay.js';
import { pickMusicSection } from '../music/sections.js';
export { isFetchableMediaUrl } from './public-media.js';

const MAX_INPUT_BYTES = 600 * 1024 * 1024;
const MAX_TOTAL_SECONDS = 15 * 60;
const RENDER_TIMEOUT_MS = 12 * 60 * 1000;
const ROOT = path.join(tmpdir(), 'cinex-renders');
// Never let renders fill the server disk: refuse to start below this much
// free space, and every render deletes its files as soon as it is delivered.
const MIN_FREE_BYTES = (Number(process.env.RENDER_MIN_FREE_MB) || 2048) * 1024 * 1024;

export class RenderDiskError extends Error {}

async function freeBytes(dir) {
  try {
    const s = await statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Infinity; // statfs unsupported: rely on the other limits
  }
}

/* --------------------------------------------------------- concurrency */

// Rendering is CPU heavy. Each server runs a few at a time and queues the
// rest, so a rush of exports slows down gracefully instead of crashing.
const MAX_CONCURRENT = Math.max(1, Number(process.env.RENDER_CONCURRENCY) || 2);
const MAX_QUEUED = Math.max(1, Number(process.env.RENDER_QUEUE_LIMIT) || 12);
let running = 0;
const waiting = [];

export function renderQueueState() {
  return { running, queued: waiting.length, capacity: MAX_CONCURRENT, queueLimit: MAX_QUEUED };
}

export class RenderBusyError extends Error {}

async function acquire() {
  if (running < MAX_CONCURRENT) { running += 1; return; }
  if (waiting.length >= MAX_QUEUED) throw new RenderBusyError('The render queue is full.');
  await new Promise((resolve) => waiting.push(resolve));
  running += 1;
}

function release() {
  running -= 1;
  const next = waiting.shift();
  if (next) next();
}

/* -------------------------------------------------------------- helpers */

export function safeFileName(title, ext = 'mp4') {
  const base = String(title || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100) || 'CineXVideo';
  return `${base}.${ext}`;
}

export function run(cmd, args, { timeoutMs = RENDER_TIMEOUT_MS, env = process.env, group = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env, detached: group });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    // `group`: a tool that starts its own helpers (a browser) is stopped with them.
    const stop = () => { try { if (group) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* already gone */ } };
    const timer = setTimeout(stop, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} exited ${code}: ${err.split('\n').slice(-6).join(' | ')}`));
    });
  });
}

export async function download(url, file) {
  const res = await openPublicMedia(url);
  const length = Number(res.headers['content-length'] || 0);
  if (length > MAX_INPUT_BYTES) { res.destroy(); throw new Error('media file too large'); }
  let seen = 0;
  const limited = res.on('data', (chunk) => {
    seen += chunk.length;
    if (seen > MAX_INPUT_BYTES) limited.destroy(new Error('media file too large'));
  });
  await pipeline(limited, createWriteStream(file));
}

export async function probe(file) {
  const json = JSON.parse(await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { timeoutMs: 60_000 }));
  const video = json.streams?.find((s) => s.codec_type === 'video');
  const audio = json.streams?.find((s) => s.codec_type === 'audio');
  const duration = Number(json.format?.duration || video?.duration || 0);
  return { width: Number(video?.width || 0), height: Number(video?.height || 0), duration, hasVideo: Boolean(video), hasAudio: Boolean(audio) };
}

const FPS = 30;
// Editor pass: a 6-frame (0.2 s) dissolve at each cut where the outgoing
// take has spare footage, so scenes flow into each other instead of jumping.
export const XFADE_FRAMES = 6;
// Editor pass: gentle, slow exposure and colour matching across the whole
// cut, so takes from different models and lighting sit together as one film.
export const MATCH_GRADE = 'normalize=blackpt=black:whitept=white:smoothing=45:independence=0.6:strength=0.3';

// Editor pass: a take shorter than its slot in the song is first slowed
// down (music-video slow motion, up to this much) so the picture keeps
// moving; only what is still missing after that is held, and the held part
// gets a slow push-in instead of a dead freeze frame. Lip-synced takes are
// never slowed, or the mouth would drift off the words.
export const MAX_STRETCH = 1.45;
export const HOLD_PUSH_PER_FRAME = 0.0012; // ~3.6% zoom per second of hold
export const HOLD_PUSH_MAX = 1.12;

/**
 * Exact length of each clip in the cut. Takes with song positions (start_ms /
 * end_ms) get frame counts from rounded absolute boundaries; takes with a
 * target duration are trimmed or held to it; otherwise the clip plays in full.
 */
export function planClipTiming(takes, probes) {
  return takes.map((take, i) => {
    const probed = Number(probes[i]?.duration) || 0;
    const hasWindow = Number.isFinite(take.start_ms) && Number.isFinite(take.end_ms) && take.end_ms > take.start_ms;
    // Spare footage past the cut point lets the editor pass dissolve into
    // the next scene without moving anything off the song.
    const tail = (duration) => (probed >= duration + XFADE_FRAMES / FPS + 0.05 ? XFADE_FRAMES : 0);
    const fill = (frames) => {
      const duration = frames / FPS;
      const short = probed > 0 && probed < duration;
      const stretch = short && !take.lipSync ? Math.min(MAX_STRETCH, duration / probed) : 1;
      const padSeconds = Math.max(0, duration - probed * stretch);
      return {
        duration,
        frames,
        padSeconds: padSeconds < 0.5 / FPS ? 0 : padSeconds,
        tailFrames: tail(duration),
        ...(stretch > 1.001 ? { stretch: Number(stretch.toFixed(4)) } : {}),
      };
    };
    if (hasWindow) {
      return fill(Math.max(1, Math.round((take.end_ms / 1000) * FPS) - Math.round((take.start_ms / 1000) * FPS)));
    }
    const target = Number(take.duration) > 0 && take.exact ? Number(take.duration) : 0;
    if (target) return fill(Math.max(1, Math.round(target * FPS)));
    return { duration: probed, frames: null, padSeconds: 0 };
  });
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Output frame size: always full HD (1080 on the short side), in the shape of
 * the first clip, so a 720p take never drags the whole video down to 720p.
 * Common shapes snap to their exact HD frame (16:9 -> 1920x1080, 9:16 -> 1080x1920).
 */
export const OUTPUT_SHORT_SIDE = 1080;
export function outputSize(clips) {
  const first = clips.find((c) => c.width && c.height) || { width: 1920, height: 1080 };
  const ratio = first.width / first.height;
  const SNAP = [[16 / 9, 1920, 1080], [9 / 16, 1080, 1920], [1, 1080, 1080], [4 / 3, 1440, 1080], [3 / 4, 1080, 1440], [2.39, 2582, 1080], [4 / 5, 1080, 1350]];
  const snap = SNAP.find(([r]) => Math.abs(ratio - r) / r < 0.03);
  if (snap) return { width: snap[1], height: snap[2] };
  const scale = OUTPUT_SHORT_SIDE / Math.min(first.width, first.height);
  return { width: even(first.width * scale), height: even(first.height * scale) };
}

/** Watermark placement in pixels for a given frame size. */
export function watermarkLayout({ width, height }) {
  const short = Math.min(width, height);
  const margin = even(short * 0.035);
  // Sized to read clearly on a phone yet stay small enough, and translucent
  // enough, that it never competes with the picture: corner placement keeps
  // faces and action (which sit centre frame) completely clear.
  return {
    margin,
    logoHeight: even(short * 0.075),
    wordmarkWidth: even(Math.min(width * 0.2, short * 0.34)),
    opacity: 0.82,
  };
}

/** Builds the ffmpeg filter graph. Exported for tests. */
// Episode mix, three layers (tested with real ffmpeg in
// tests/exportMusicDucking.test.js):
//  1. Scene sound (dialogue, effects) is levelled to VOICE_LOUDNESS so every
//     take speaks at the same, clear level whichever model made it.
//  2. The music is levelled to MUSIC_BED_LOUDNESS, a quiet background bed
//     about 14 dB under the voice even when nobody speaks (owner: "just
//     background music"), so a loud master never
//     overpowers the scenes, then ducks a further ~10 dB while a scene speaks.
//  3. A limiter keeps peaks under -1.5 dBTP.
// Every loudness and limiter stage ends by pinning the format to 48 kHz
// stereo. Debian's ffmpeg 5.1 (the production image) leaves loudnorm's output
// with no channel layout, and the AAC encoder then refuses the graph
// ("Cannot select channel layout ... format_out"), which failed every
// episode export (seen 2026-12-14 00:12Z).
export const PIN_STEREO = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo';
export const VOICE_LOUDNESS = `loudnorm=I=-16:TP=-2:LRA=11,aresample=48000,${PIN_STEREO}`;
export const MUSIC_BED_LOUDNESS = `loudnorm=I=-30:TP=-8:LRA=11,aresample=48000,${PIN_STEREO}`;
export const DUCKING = 'threshold=0.005:ratio=20:attack=20:release=400:level_sc=4';
export const LIMITER = `alimiter=limit=0.84:level=disabled,aresample=48000,${PIN_STEREO}`;
// Episodes with no music: even out loudness between scenes (streaming target).
export const LOUDNESS = `loudnorm=I=-14:TP=-1.5:LRA=20,aresample=48000,${PIN_STEREO}`;

export function buildFilterGraph({ clips, size, soundtrackIndex = null, logoIndex, wordmarkIndex, silenceIndexes = {}, watermark = true, audioMix = 'replace', musicStartSeconds = 0, editorPass = true, dissolve = true, lyricStrips = [] }) {
  const { width: W, height: H } = size;
  const total = clips.reduce((sum, c) => sum + c.duration, 0);
  const lay = watermarkLayout(size);
  const parts = [];
  // Dissolve out of clip i only when it has spare footage and isn't last.
  // Music videos cut hard on the beat (dissolve = false), as editors do.
  const dissolves = clips.map((c, i) => editorPass && dissolve && i < clips.length - 1 && !(c.padSeconds > 0) && Number(c.tailFrames) >= XFADE_FRAMES);
  clips.forEach((clip, i) => {
    // Song-timed scenes are cut on exact frame counts derived from their
    // absolute song position, so 30 scenes never drift off the beat. A clip
    // shorter than its scene holds its last frame.
    // A short take plays in slow motion first (editor pass); any remainder
    // holds the last frame with a slow push-in so the shot never goes dead.
    const slow = editorPass && clip.stretch > 1 ? `setpts=${Number(clip.stretch).toFixed(4)}*PTS,` : '';
    let hold = '';
    if (clip.padSeconds > 0) {
      hold = `,tpad=stop_mode=clone:stop_duration=${(clip.padSeconds + 0.1).toFixed(3)}`;
      if (editorPass && clip.padSeconds >= 0.3 && Number.isInteger(clip.frames)) {
        const from = Math.max(0, clip.frames - Math.round(clip.padSeconds * FPS));
        hold += `,zoompan=z='if(gte(on,${from}),min(1+(on-${from})*${HOLD_PUSH_PER_FRAME},${HOLD_PUSH_MAX}),1)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS}`;
      }
    }
    const tail = dissolves[i] ? XFADE_FRAMES : 0;
    const cut = Number.isInteger(clip.frames) ? `trim=end_frame=${clip.frames + tail}` : `trim=duration=${(clip.duration + tail / FPS).toFixed(3)}`;
    // settb pins every clip (and every join below) to the same 1/30 clock:
    // xfade refuses inputs whose time bases differ, and a plain concat join
    // outputs 1/1000000, which failed every cut that mixed a held take with
    // a dissolve ("First input link main timebase ... do not match").
    parts.push(
      `[${i}:v]${slow}scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${FPS},setsar=1,format=yuv420p${hold},${cut},setpts=PTS-STARTPTS,settb=1/${FPS}[v${i}]`
    );
    const audioIn = clip.hasAudio ? `[${i}:a]` : `[${silenceIndexes[i]}:a]`;
    parts.push(`${audioIn}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${clip.duration.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
  });
  if (!editorPass || !dissolves.some(Boolean)) {
    parts.push(`${clips.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${clips.length}:v=1:a=1[cut][clipaudio]`);
  } else {
    // Sound is cut exactly as before; only the picture overlaps at a dissolve.
    parts.push(`${clips.map((_, i) => `[a${i}]`).join('')}concat=n=${clips.length}:v=0:a=1[clipaudio]`);
    let prev = 'v0';
    let at = 0;
    for (let i = 1; i < clips.length; i += 1) {
      at += clips[i - 1].duration;
      const out = i === clips.length - 1 ? 'cut' : `j${i}`;
      parts.push(dissolves[i - 1]
        ? `[${prev}][v${i}]xfade=transition=fade:duration=${(XFADE_FRAMES / FPS).toFixed(3)}:offset=${at.toFixed(3)}[${out}]`
        : `[${prev}][v${i}]concat=n=2:v=1:a=0,fps=${FPS},settb=1/${FPS}[${out}]`);
      prev = out;
    }
    if (clips.length === 1) parts.push('[v0]null[cut]');
  }
  parts.push(editorPass ? `[cut]${MATCH_GRADE}[graded]` : '[cut]null[graded]');
  // Animated lyrics go over the graded picture and under the watermark. Each
  // strip ({ index, startFrame, x, y }) plays from its own moment in the song.
  let under = 'graded';
  lyricStrips.forEach((strip, i) => {
    parts.push(`[${strip.index}:v]format=argb,setpts=PTS-STARTPTS+${strip.startFrame}/${FPS}/TB[ly${i}]`);
    parts.push(`[${under}][ly${i}]overlay=x=${strip.x}:y=${strip.y}:eof_action=pass:repeatlast=0:format=auto[lit${i}]`);
    under = `lit${i}`;
  });
  parts.push(`[${under}]null[base]`);
  if (!watermark) {
    parts.push('[base]format=yuv420p[vout]');
  } else {
  parts.push(`[${logoIndex}:v]scale=-2:${lay.logoHeight}:flags=lanczos,format=rgba,colorchannelmixer=aa=${lay.opacity}[logo]`);
  parts.push(`[${wordmarkIndex}:v]scale=${lay.wordmarkWidth}:-2:flags=lanczos,format=rgba,colorchannelmixer=aa=${lay.opacity}[word]`);
  parts.push(`[base][logo]overlay=x=W-w-${lay.margin}:y=${lay.margin}[v1]`);
  parts.push(`[v1][word]overlay=x=W-w-${lay.margin}:y=H-h-${lay.margin},format=yuv420p[vout]`);
  }
  const music = (label) => {
    const fade = Math.min(2, total / 4);
    // Episodes can start the music part-way into the track (the section that
    // best fits the scenes); a short fade-in hides the cut.
    const start = Number(musicStartSeconds) > 0 ? Number(musicStartSeconds) : 0;
    const enter = start > 0 ? `atrim=start=${start.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.3,` : '';
    return `[${soundtrackIndex}:a]${enter}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${total.toFixed(3)},afade=t=out:st=${Math.max(0, total - fade).toFixed(3)}:d=${fade.toFixed(3)}${label}`;
  };
  if (soundtrackIndex !== null && audioMix === 'duck') {
    // Episodes: the scenes' own sound (dialogue, effects) stays on top and the
    // music automatically dips whenever a scene makes sound, then comes back.
    parts.push(`[clipaudio]${VOICE_LOUDNESS},asplit=2[voice][key]`);
    parts.push(music(`,${MUSIC_BED_LOUDNESS}[bed]`));
    parts.push(`[bed][key]sidechaincompress=${DUCKING}[ducked]`);
    parts.push(`[voice][ducked]amix=inputs=2:duration=first:normalize=0,${LIMITER}[aout]`);
  } else if (soundtrackIndex !== null) {
    // Music videos: the song is the soundtrack and the takes are cut to it.
    parts.push(music('[aout]'));
    parts.push('[clipaudio]anullsink');
  } else if (audioMix === 'duck' && clips.some((c) => c.hasAudio)) {
    // No music: even out loudness between scenes made by different models.
    // (All silent: loudnorm on pure silence outputs NaN and AAC refuses it,
    // which failed silent single-scene downloads, so silence passes as is.)
    parts.push(`[clipaudio]${LOUDNESS}[aout]`);
  } else {
    parts.push(`[clipaudio]${PIN_STEREO}[aout]`);
  }
  return parts.join(';');
}

/** Decode the song once and pick the section that fits these scenes. */
export async function chooseMusicSection(soundtrack, dir, scenes) {
  const pcmPath = path.join(dir, 'music.f32');
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', soundtrack, '-vn', '-ac', '1', '-ar', String(TEMPO_SAMPLE_RATE), '-t', '900', '-f', 'f32le', pcmPath], { timeoutMs: 120_000 });
  const raw = await readFile(pcmPath);
  await unlink(pcmPath).catch(() => {});
  const pcm = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  const songMs = Math.round((pcm.length / TEMPO_SAMPLE_RATE) * 1000);
  return pickMusicSection({ curve: loudnessCurve(pcm, TEMPO_SAMPLE_RATE), songMs, scenes, beat: estimateTempo(pcm) });
}

async function sweepStale() {
  try {
    const entries = await readdir(ROOT);
    const cutoff = Date.now() - 60 * 60 * 1000;
    await Promise.all(entries.map(async (name) => {
      const dir = path.join(ROOT, name);
      const info = await stat(dir).catch(() => null);
      if (info && info.mtimeMs < cutoff) await rm(dir, { recursive: true, force: true });
    }));
  } catch { /* first run */ }
}

/**
 * Render the finished video. Returns { file, size, cleanup }.
 * `takes` = [{ url }] in scene order; `soundtrackUrl` optional. `lyrics`
 * ({ style, lines }, music videos) puts the words on screen as they are sung;
 * if they can't be drawn the video is still made, with `lyricsDrawn` false.
 */
export async function renderFinishedVideo({ takes, soundtrackUrl = null, watermark = true, audioMix = 'replace', intensities = null, editorPass = true, dissolve = true, lyrics = null, soundtrackFile = null, assetsDir = path.join(process.cwd(), 'public', 'watermark') }) {
  if (!takes?.length) throw new Error('no takes to render');
  await acquire();
  let dir;
  try {
    await mkdir(ROOT, { recursive: true });
    await sweepStale();
    if ((await freeBytes(ROOT)) < MIN_FREE_BYTES) throw new RenderDiskError('Not enough free disk space to render right now.');
    dir = await mkdtemp(path.join(ROOT, 'job-'));
  } catch (error) {
    release();
    throw error;
  }
  const cleanup = () => rm(dir, { recursive: true, force: true }).catch(() => {});
  try {
    const clips = [];
    for (let i = 0; i < takes.length; i += 1) {
      let file = path.join(dir, `clip-${i}`);
      // `localFile` is only used by tests; real takes are always fetched.
      if (takes[i].localFile) file = takes[i].localFile;
      else await download(takes[i].url, file);
      const info = await probe(file);
      if (!info.hasVideo || !(info.duration > 0)) throw new Error(`scene ${i + 1} has no playable video`);
      clips.push({ file, ...info });
    }
    planClipTiming(takes, clips).forEach((timing, i) => Object.assign(clips[i], timing));
    const total = clips.reduce((sum, c) => sum + c.duration, 0);
    if (total > MAX_TOTAL_SECONDS) throw new Error('video is too long to render');

    let soundtrack = soundtrackFile; // a local file is only used by tests
    if (soundtrackUrl) {
      soundtrack = path.join(dir, 'soundtrack');
      try { await download(soundtrackUrl, soundtrack); } catch { soundtrack = null; }
    }
    // Episodes: use the part of the track that best fits the scenes.
    let musicSection = null;
    if (soundtrack && audioMix === 'duck') {
      musicSection = await chooseMusicSection(soundtrack, dir, clips.map((c, i) => ({ seconds: c.duration, intensity: intensities?.[i] })))
        .catch((error) => { console.warn('music section pick skipped', error?.message); return null; });
    }

    const size = outputSize(clips);
    let lyricStrips = [];
    let lyricsDrawn = false;
    // The words are timed to the song, so without it there is nothing to follow.
    if (lyrics && soundtrack) {
      try {
        lyricStrips = await renderLyricStrips({ lyrics, size, totalSeconds: total, dir, run });
        lyricsDrawn = true;
      } catch (error) {
        console.error('lyrics could not be drawn', error?.message);
        await rm(path.join(dir, 'lyrics'), { recursive: true, force: true }).catch(() => {});
      }
    }
    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    // One decoder thread per clip: by default every input starts a thread per
    // CPU core, and 20+ scenes on a many-core server hit the container's
    // thread limit ("Resource temporarily unavailable"), failing the render.
    clips.forEach((clip) => args.push('-threads', '1', '-i', clip.file));
    let next = clips.length;
    const silenceIndexes = {};
    clips.forEach((clip, i) => {
      if (!clip.hasAudio) {
        args.push('-f', 'lavfi', '-t', clip.duration.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo');
        silenceIndexes[i] = next; next += 1;
      }
    });
    let soundtrackIndex = null;
    if (soundtrack) { args.push('-i', soundtrack); soundtrackIndex = next; next += 1; }
    let logoIndex = null;
    let wordmarkIndex = null;
    if (watermark) {
      args.push('-i', path.join(assetsDir, 'logo.png')); logoIndex = next; next += 1;
      args.push('-i', path.join(assetsDir, 'wordmark.png')); wordmarkIndex = next; next += 1;
    }

    const strips = lyricStrips.map((strip) => {
      args.push('-threads', '1', '-i', strip.file);
      next += 1;
      return { ...strip, index: next - 1 };
    });

    const graph = buildFilterGraph({ lyricStrips: strips, clips, size, soundtrackIndex, logoIndex, wordmarkIndex, silenceIndexes, watermark, musicStartSeconds: (musicSection?.startMs || 0) / 1000, audioMix, editorPass, dissolve });
    const output = path.join(dir, 'final.mp4');
    args.push(
      '-filter_complex_threads', '2',
      '-filter_complex', graph,
      '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k',
      '-movflags', '+faststart',
      '-metadata', 'comment=Made with CineXVideo',
      '-metadata', 'title=CineXVideo',
      '-threads', String(Number(process.env.RENDER_THREADS) || 2),
      output
    );
    await run('ffmpeg', args);
    // Free the inputs right away; only the finished file waits for download.
    await Promise.all([
      ...clips.filter((c) => c.file.startsWith(dir)).map((c) => unlink(c.file).catch(() => {})),
      ...lyricStrips.map((strip) => unlink(strip.file).catch(() => {})),
      soundtrack?.startsWith(dir) ? unlink(soundtrack).catch(() => {}) : null,
    ]);
    const info = await stat(output);
    return { file: output, size: info.size, duration: total, width: size.width, height: size.height, musicSection, lyricsDrawn, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  } finally {
    release();
  }
}
