// Draws animated lyrics with HyperFrames (Apache 2.0, runs on this server, no
// fee per video) as see-through strips the finished-video render lays over
// the picture.
//
// HyperFrames, its browser and the lyric fonts live outside the app, in the
// image's /opt/lyrics folder (Dockerfile). Where they are missing (local
// development, tests) lyricVideoReady() is false and the option is hidden.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LYRIC_FPS, lyricBand, lyricStretches, planLyricCues, projectLyrics } from '../music/lyric-video.js';

const FONTS = {
  cinematic: { pkg: 'cormorant-garamond', file: '600-italic', weight: 600, style: 'italic' },
  singalong: { pkg: 'montserrat', file: '800-normal', weight: 800, style: 'normal' },
  impact: { pkg: 'anton', file: '400-normal', weight: 400, style: 'normal' },
};
const LATIN_EXT = 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF';

function setup(env = process.env) {
  const dir = env.LYRIC_RENDER_DIR || '/opt/lyrics';
  return {
    dir,
    cli: path.join(dir, 'node_modules/hyperframes/bin/hyperframes.mjs'),
    template: path.join(dir, 'template.html'),
    browser: env.LYRIC_RENDER_BROWSER || path.join(dir, 'chrome-headless-shell'),
  };
}

export function lyricVideoReady(env = process.env) {
  const s = setup(env);
  return existsSync(s.cli) && existsSync(s.template) && existsSync(s.browser);
}

/**
 * Names the lyrics in a cut (style, words and timing) for its fingerprint, or
 * null when the video has none. Editing a line's timing makes the saved
 * video out of date, just like remaking a scene.
 */
export function lyricSignature(project, songId, env = process.env) {
  const lyrics = lyricVideoReady(env) ? projectLyrics(project, songId) : null;
  if (!lyrics) return null;
  const text = JSON.stringify([lyrics.style, lyrics.lines.map((l) => [l.text, l.start_ms, l.end_ms])]);
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** The page for one stretch. Lyrics only ever enter it as escaped data. */
export function lyricPage(template, { style, band, unit, seconds, cues }) {
  const font = FONTS[style];
  const face = (subset, range) => `@font-face{font-family:"CX Lyrics";src:url("assets/${subset}.woff2") format("woff2");font-weight:${font.weight};font-style:${font.style};${range ? `unicode-range:${range};` : ''}}`;
  // Anything but plain characters is \u-escaped, so no lyric can close the
  // script or be read as markup or a link by the page or the renderer.
  const data = JSON.stringify({ style, unit, height: band.height, cues })
    .replace(/[^\w\s",:[\]{}.-]/g, (c) => (c === '\\' ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
  return template
    .replace('/*FONTS*/', () => `${face('latin-ext', LATIN_EXT)}${face('latin')}`)
    .replaceAll('__WIDTH__', String(band.width))
    .replaceAll('__HEIGHT__', String(band.height))
    .replaceAll('__SECONDS__', seconds.toFixed(4))
    .replace('__DATA__', () => data);
}

/**
 * Only what the renderer needs: none of the server's keys reach it, and its
 * usage reporting, update checks and self-installs are off.
 */
function rendererEnv(home, browser, env = process.env) {
  return {
    PATH: env.PATH,
    NODE_ENV: 'production',
    HOME: home,
    TMPDIR: home,
    HYPERFRAMES_CONFIG_DIR: path.join(home, 'config'),
    HYPERFRAMES_CACHE_DIR: path.join(home, 'cache'),
    HYPERFRAMES_BROWSER_PATH: browser,
    PRODUCER_HEADLESS_SHELL_PATH: browser,
    PRODUCER_RESTRICT_PAGE_NETWORK: 'true',
    HYPERFRAMES_RENDER_LOCK: 'off', // this server already limits renders
    HYPERFRAMES_NO_TELEMETRY: '1',
    DO_NOT_TRACK: '1',
    HYPERFRAMES_NO_UPDATE_CHECK: '1',
    HYPERFRAMES_SKIP_SKILLS: '1',
    HYPERFRAMES_NO_OPTIONAL_INSTALL: '1',
  };
}

/**
 * Draw the lyrics for a cut. Returns [{ file, startFrame, frames, x, y }] in
 * song order; empty when nothing is sung. `run` is the render's process
 * runner; all files go in `dir`, which the caller deletes.
 */
export async function renderLyricStrips({ lyrics, size, totalSeconds, dir, run, env = process.env, deadlineMs = 8 * 60_000 }) {
  const tools = setup(env);
  const band = lyricBand(size);
  const cues = planLyricCues(lyrics.lines, { style: lyrics.style, size, totalMs: totalSeconds * 1000 });
  const stretches = lyricStretches(cues);
  if (!stretches.length) return [];
  const until = Date.now() + deadlineMs;
  const template = await readFile(tools.template, 'utf8');
  const home = path.join(dir, 'lyrics');
  const font = FONTS[lyrics.style];
  const fontDir = path.join(tools.dir, 'node_modules/@fontsource', font.pkg, 'files');
  const strips = [];
  for (const [i, s] of stretches.entries()) {
    const left = until - Date.now();
    if (left < 5_000) throw new Error('lyrics took too long to draw');
    const project = path.join(home, `p${i}`);
    const frames = path.join(home, `f${i}`);
    await mkdir(path.join(project, 'assets'), { recursive: true });
    for (const subset of ['latin', 'latin-ext']) {
      await copyFile(path.join(fontDir, `${font.pkg}-${subset}-${font.file}.woff2`), path.join(project, 'assets', `${subset}.woff2`));
    }
    await writeFile(path.join(project, 'index.html'), lyricPage(template, {
      style: lyrics.style, band, unit: Math.min(size.width, size.height), seconds: s.frames / LYRIC_FPS, cues: s.cues,
    }));
    await run(process.execPath, [tools.cli, 'render', project, '-o', frames, '--format', 'png-sequence', '--fps', String(LYRIC_FPS),
      '--workers', String(Number(env.RENDER_THREADS) || 2), '--sdr', '--refuse-outside-files', '--no-best-effort', '--quiet'],
    { timeoutMs: left, group: true, env: rendererEnv(home, tools.browser, env) });
    const drawn = readdirSync(frames).filter((f) => /^frame_\d+\.png$/.test(f)).length;
    if (drawn < s.frames) throw new Error(`lyrics incomplete: ${drawn} of ${s.frames} frames`);
    const file = path.join(dir, `lyrics-${i}.mov`);
    await run('ffmpeg', ['-v', 'error', '-y', '-framerate', String(LYRIC_FPS), '-i', path.join(frames, 'frame_%06d.png'), '-frames:v', String(s.frames), '-c:v', 'qtrle', file], { timeoutMs: 120_000 });
    // One stretch of loose frames on disk at a time.
    await Promise.all([rm(frames, { recursive: true, force: true }), rm(project, { recursive: true, force: true })]);
    strips.push({ file, startFrame: s.startFrame, frames: s.frames, x: band.x, y: band.y });
  }
  await rm(home, { recursive: true, force: true });
  return strips;
}
