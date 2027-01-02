// Animated lyrics on music videos: word timing, cards, safety and the cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { alignLyrics, parseLyrics, wordTimes } from '../lib/music/lyrics.js';
import { cleanLyricStyle, lineWords, lyricBand, lyricStretches, LYRIC_STYLES, planLyricCues, projectLyrics } from '../lib/music/lyric-video.js';
import { lyricPage, lyricSignature, lyricVideoReady } from '../lib/exports/lyric-overlay.js';
import { buildFilterGraph, renderFinishedVideo, run } from '../lib/exports/render-video.js';
import { cutFingerprint, shouldReplaceFinal } from '../lib/storage/final-cut.js';
import { lockState } from '../lib/exports/lock-state.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const wide = { width: 1920, height: 1080 };
const line = (text, start_ms, end_ms, extra = {}) => ({ text, start_ms, end_ms, ...extra });

test('timing keeps when each word is sung, and fills in words it missed', () => {
  const { lines } = parseLyrics("Don't stop the music\nHold on");
  const heard = [['dont', 1, 1.4], ['stop', 1.5, 1.9], ['music', 2.6, 3.2], ['hold', 5, 5.5], ['on', 5.6, 6]].map(([word, start, end]) => ({ word, start, end }));
  const [a, b] = alignLyrics(lines, heard, 8000);
  assert.deepEqual(a.words, [[1000, 1400], [1500, 1900], [1900, 2600], [2600, 3200]]);
  assert.deepEqual(a.words_span, [1000, 3200]);
  assert.deepEqual(b.words, [[5000, 5500], [5600, 6000]]);
  assert.deepEqual(lineWords(a).map((w) => w.text), ["Don't", 'stop', 'the', 'music']);
});

test('words follow a line the creator nudged, and older timing is shared out', () => {
  const timed = line('one two', 2000, 4000, { words: [[0, 400], [500, 1000]], words_span: [0, 1000] });
  assert.deepEqual(lineWords(timed).map((w) => [w.start, w.end]), [[2000, 2800], [3000, 4000]]);
  const old = lineWords(line('a wonderful day', 0, 3000));
  assert.equal(old[0].start, 0);
  assert.equal(old[2].end, 3000);
  assert.ok(old[1].end - old[1].start > old[0].end - old[0].start);
  for (let i = 1; i < 3; i += 1) assert.ok(old[i].start >= old[i - 1].end);
  assert.deepEqual(wordTimes('', [], 0, 10), []);
});

test('cards are short, in order, never overlap, and keep every word', () => {
  const lines = [
    line('We were raised in the fire, we do not fold, we do not break, we never run from the crowd', 1000, 7000),
    line('Right behind it 🔥', 7010, 8000),
    line('Much later', 30000, 31000),
  ];
  for (const { id: style } of LYRIC_STYLES.slice(1)) {
    for (const size of [wide, { width: 1080, height: 1920 }, { width: 1080, height: 1080 }]) {
      const cues = planLyricCues(lines, { style, size });
      assert.equal(cues.flatMap((c) => c.words.map((w) => w.text)).join(' '), 'We were raised in the fire, we do not fold, we do not break, we never run from the crowd Right behind it Much later');
      cues.forEach((c, i) => {
        assert.ok(c.words.map((w) => w.text).join(' ').length <= 42);
        if (i) assert.ok(c.start >= cues[i - 1].end);
        assert.ok(c.start <= c.words[0].start && c.end >= c.words.at(-1).end);
      });
    }
  }
  assert.ok(planLyricCues(lines, { totalMs: 8000 }).every((c) => c.end <= 8000));
});

test('only the sung parts of the song are drawn', () => {
  const cues = planLyricCues([line('Hello there', 1000, 2000), line('Much later', 60000, 61000)], {});
  const s = lyricStretches(cues);
  assert.equal(s.length, 2);
  assert.ok(s.reduce((n, x) => n + x.frames, 0) < 120);
  assert.ok(Math.abs(s[1].cues[0].words[0].start + (s[1].startFrame / 30) * 1000 - 60000) <= 1);
  const long = lyricStretches(planLyricCues(Array.from({ length: 60 }, (_, i) => line('la la la', i * 2000, i * 2000 + 1900)), {}));
  assert.ok(long.every((x) => x.frames <= 30 * 30 + 1));
});

test('the strip sits inside the frame, clear of phone app buttons on tall video', () => {
  for (const size of [wide, { width: 1080, height: 1920 }, { width: 1080, height: 1080 }, { width: 2582, height: 1080 }]) {
    const b = lyricBand(size);
    assert.ok(b.y > size.height / 3 && b.y + b.height <= size.height && b.height % 2 === 0);
  }
  assert.ok(lyricBand({ width: 1080, height: 1920 }).y + lyricBand({ width: 1080, height: 1920 }).height <= 1920 * 0.71);
});

test('lyrics can never become markup or links in the page', () => {
  const page = lyricPage('/*FONTS*/<script>var data = __DATA__;</script>', {
    style: 'impact', band: { width: 1920, height: 360 }, unit: 1080, seconds: 1,
    cues: [{ start: 0, end: 900, words: [{ text: `</script><img src=file:///etc/passwd> "\\ $& ' é`, start: 0, end: 800 }] }],
  });
  assert.equal(page.match(/<\/script>/g).length, 1);
  assert.doesNotMatch(page, /<img|file:\/\/|\$&/);
  const data = JSON.parse(page.match(/var data = (.*);<\/script>/)[1]);
  assert.equal(data.cues[0].words[0].text, `</script><img src=file:///etc/passwd> "\\ $& ' é`);
});

const project = (over = {}) => ({
  lane: 'music_video',
  visual_identity: { lyric_style: 'impact' },
  director_plan: { music: { song_id: 'song', confirmed: true, lines: [line('Hi', 0, 500)] } },
  ...over,
});

test('lyrics need a style, a music video, confirmed timing and the same song', () => {
  assert.equal(projectLyrics(project(), 'song').style, 'impact');
  assert.equal(projectLyrics(project(), 'new-song'), null);
  assert.equal(projectLyrics(project({ lane: 'episode' }), 'song'), null);
  assert.equal(projectLyrics(project({ visual_identity: {} }), 'song'), null);
  assert.equal(projectLyrics(project({ director_plan: { music: { song_id: 'song', confirmed: false, lines: [line('Hi', 0, 1)] } } }), 'song'), null);
  assert.equal(cleanLyricStyle('<b>'), 'off');
  assert.equal(lyricSignature(project(), 'song', { LYRIC_RENDER_DIR: '/nowhere' }), null);
});

test('switching lyrics makes the saved video out of date but never replaces a paid copy', () => {
  const takes = [{ version_id: 'a' }];
  const plain = cutFingerprint(takes);
  const sung = cutFingerprint(takes, 'abc');
  assert.match(plain, /^[0-9a-f]{32}$/);
  assert.notEqual(plain, sung);
  assert.equal(shouldReplaceFinal({ ref: 'x', clean: true, cut: plain }, { clean: false, cut: sung }), false);
  assert.equal(shouldReplaceFinal({ ref: 'x', clean: true, cut: plain }, { clean: true, cut: sung }), true);
  assert.equal(shouldReplaceFinal({ ref: 'x', clean: true, cut: null }, { clean: false, cut: sung }), true);
  const state = lockState([{ id: 's', position: 1 }], [{ id: 'a', scene_id: 's', version: 1, status: 'completed', output_url: 'u' }], { lyrics: 'abc' });
  assert.equal(state.cut, sung);
});

test('lyrics go under the watermark, each strip at its own moment', () => {
  const base = { clips: [{ duration: 3, hasAudio: true }], size: wide, soundtrackIndex: 1, logoIndex: 3, wordmarkIndex: 4 };
  const graph = buildFilterGraph({ ...base, lyricStrips: [{ index: 2, startFrame: 45, x: 0, y: 626 }] });
  assert.match(graph, /\[2:v\]format=argb,setpts=PTS-STARTPTS\+45\/30\/TB\[ly0\]/);
  assert.ok(graph.indexOf('[lit0]') < graph.indexOf('[logo]'));
  assert.doesNotMatch(buildFilterGraph(base), /\[ly0\]/);
});

test('the renderer gets none of the server keys, and its reporting is off', () => {
  const src = read('lib/exports/lyric-overlay.js');
  assert.match(src, /HYPERFRAMES_NO_TELEMETRY: '1'/);
  assert.doesNotMatch(src, /\.\.\.process\.env|\.\.\.env\b/);
  const docker = read('Dockerfile');
  assert.match(docker, /npm ci --omit=dev --ignore-scripts/);
  assert.match(read('THIRD_PARTY_NOTICES.md'), /HyperFrames/);
});

// Real ffmpeg (and, where installed, real HyperFrames).
async function film({ lyrics }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'lyric-test-'));
  try {
    const clip = path.join(dir, 'clip.mp4'); const song = path.join(dir, 'song.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x304050:s=640x360:r=30:d=4', '-pix_fmt', 'yuv420p', clip]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=4', song]);
    const r = await renderFinishedVideo({ takes: [{ localFile: clip }], soundtrackFile: song, watermark: false, editorPass: false, lyrics });
    const brightest = async (t) => {
      const out = await run('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', r.file, '-frames:v', '1', '-vf', 'crop=iw:ih/2:0:ih/2,signalstats,metadata=print:file=-', '-f', 'null', '-']);
      return Number(/YMAX=(\d+)/.exec(out)[1]);
    };
    const levels = [await brightest(0.2), await brightest(1.8), await brightest(3.7)];
    await r.cleanup();
    return { ...r, levels };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const sung = { style: 'singalong', lines: [line('Sing it loud', 1000, 2400)] };

test('if the lyrics cannot be drawn the video is still made, and says so', { skip: lyricVideoReady() }, async () => {
  const r = await film({ lyrics: sung });
  assert.equal(r.lyricsDrawn, false);
  assert.ok(r.size > 0);
  assert.ok(Math.max(...r.levels) < 120);
});

test('the words are on screen while they are sung, and gone after', { skip: !lyricVideoReady() }, async () => {
  const r = await film({ lyrics: sung });
  assert.equal(r.lyricsDrawn, true);
  assert.ok(r.levels[1] > 180, `no words drawn: ${r.levels}`);
  assert.ok(r.levels[0] < 120 && r.levels[2] < 120, `words at the wrong time: ${r.levels}`);
  assert.ok(!existsSync(path.dirname(r.file)));
});
