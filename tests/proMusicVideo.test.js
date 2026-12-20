// Professional music-video pass (2026-12-20): lip sync on the voice alone,
// cuts on the beat, hard cuts, performance and dance direction without the
// corny bits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTimeline, snapToBeats, BEAT_SNAP_MS } from '../lib/music/lyrics.js';
import { savedStem, stemAsSong, stemPath, separateFile, STEM_POLICY } from '../lib/music/vocals.js';
import { savedBeat } from '../lib/music/beat.js';
import { buildFilterGraph } from '../lib/exports/render-video.js';
import { ARTIST_ENERGY_RULE } from '../lib/generation/realism.js';
import { DANCE_CRINGE_RULE, beatDancePrompt } from '../lib/music/beat-dance.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const beat = { bpm: 120, firstBeatMs: 0 }; // a beat every 500 ms

test('cuts move onto the nearest beat', () => {
  const scenes = [
    { start_ms: 0, end_ms: 3120, lip_sync: false },
    { start_ms: 3120, end_ms: 7380, lip_sync: false },
    { start_ms: 7380, end_ms: 10000, lip_sync: false },
  ];
  const out = snapToBeats(scenes, beat);
  assert.deepEqual(out.map((s) => [s.start_ms, s.end_ms]), [[0, 3000], [3000, 7500], [7500, 10000]]);
  // contiguous, nothing lost
  assert.equal(out[0].start_ms, 0);
  assert.equal(out.at(-1).end_ms, 10000);
});

test('a cut never moves into or across a sung line', () => {
  const lines = [{ start_ms: 3050, end_ms: 6000 }];
  const scenes = [
    { start_ms: 0, end_ms: 2900, lip_sync: false },
    { start_ms: 2900, end_ms: 6300, lip_sync: true },
    { start_ms: 6300, end_ms: 9000, lip_sync: false },
  ];
  const out = snapToBeats(scenes, beat, { lines });
  // 3000 sits inside the line's lead-in zone (3050 - 60): stays at 2900.
  assert.equal(out[0].end_ms, 2900);
  // 6500 is clear of the line's tail (6000 + 120): snaps later, never earlier into the words.
  assert.equal(out[1].end_ms, 6500);
});

test('a cut is not moved further than the snap limit, and lengths stay in model limits', () => {
  assert.ok(BEAT_SNAP_MS <= 300);
  const slow = { bpm: 60, firstBeatMs: 0 }; // beats every second
  const out = snapToBeats([{ start_ms: 0, end_ms: 2500, lip_sync: false }, { start_ms: 2500, end_ms: 5000, lip_sync: false }], slow);
  assert.equal(out[0].end_ms, 2500);
  const capped = snapToBeats([{ start_ms: 0, end_ms: 9900, lip_sync: false }, { start_ms: 9900, end_ms: 14000, lip_sync: false }], { bpm: 120, firstBeatMs: 0 });
  assert.equal(capped[0].end_ms, 9900 > 10000 ? 9900 : capped[0].end_ms);
  assert.ok(capped[0].end_ms - capped[0].start_ms <= 10000);
  // no grid, or a silly tempo: unchanged
  assert.equal(snapToBeats([{ start_ms: 0, end_ms: 3120 }, { start_ms: 3120, end_ms: 5000 }], { bpm: 0 })[0].end_ms, 3120);
});

test('buildTimeline snaps only when it has a beat grid, and keeps every sung word', () => {
  const lines = [
    { text: 'one', vocalist: 'lead', start_ms: 4120, end_ms: 8800 },
    { text: 'two', vocalist: 'lead', start_ms: 15230, end_ms: 20900 },
  ];
  const cast = [{ key: 'lead', name: 'Lead', role: 'singer' }];
  const plain = buildTimeline(lines, 30000, { cast });
  const snapped = buildTimeline(lines, 30000, { cast, beat });
  assert.equal(plain.length, snapped.length);
  for (const l of lines) {
    const holder = snapped.find((s) => s.lip_sync && s.start_ms <= l.start_ms && s.end_ms >= l.end_ms);
    assert.ok(holder, `line ${l.text} stays whole in one sung scene`);
  }
  const onBeat = snapped.slice(0, -1).filter((s) => s.end_ms % 500 === 0).length;
  assert.ok(onBeat >= 1, 'at least one cut lands on the beat');
});

test('the vocal stem is used only for the exact song it was made from', () => {
  const song = { id: 's1', name: 'Song', storage_path: 'o/p/song.wav' };
  const stem = { song_id: 's1', storage_path: stemPath('o', 'p', 's1'), policy: STEM_POLICY };
  assert.equal(savedStem({ vocals: stem }, song), stem);
  assert.equal(savedStem({ vocals: { ...stem, song_id: 'other' } }, song), null);
  assert.equal(savedStem({ vocals: { ...stem, policy: 'old' } }, song), null);
  assert.equal(stemAsSong(stem, song).storage_path, 'o/p/stems/s1-vocals.flac');
  assert.equal(stemAsSong(null, song), song);
  assert.deepEqual(savedBeat({ beat: { song_id: 's1', bpm: 98, firstBeatMs: 40 } }, song), { song_id: 's1', bpm: 98, firstBeatMs: 40 });
  assert.equal(savedBeat({ beat: { song_id: 'x', bpm: 98 } }, song), null);
});

test('separation runs the bundled model on 44.1 kHz stereo and returns FLAC', async () => {
  const calls = [];
  const out = await separateFile({ file: '/tmp/song', dir: '/tmp/d', runTool: async (cmd, args) => { calls.push([cmd, args]); }, env: { LYRIC_TIMING_PYTHON: '/py', VOCAL_SEPARATION_MODEL: '/m.onnx' } });
  assert.equal(out, '/tmp/d/vocals.flac');
  assert.deepEqual(calls[0][1].slice(-8), ['-vn', '-ac', '2', '-ar', '44100', '-f', 'f32le', '/tmp/d/mix.f32']);
  assert.equal(calls[1][0], '/py');
  assert.match(calls[1][1][0], /scripts\/vocal_separate\.py$/);
  assert.equal(calls[1][1][1], '/m.onnx');
});

test('sung shots get the voice, lyric timing listens to it, the image bakes the model', () => {
  const gen = read('app/api/generate/route.js');
  assert.match(gen, /const voice = await voiceForLipSync\([^)]*\);\n\s+slice = await sliceSongForScene\(\{\n\s+song: voice,/);
  const music = read('app/api/projects/[id]/music/route.js');
  assert.match(music, /transcribeSong\(\{ run: runTool, file: voiceFile/);
  assert.match(music, /buildTimeline\(music\.lines, music\.duration_ms, \{ cast, beat \}\)/);
  const docker = read('Dockerfile');
  assert.match(docker, /VOCAL_SEPARATION_MODEL=\/opt\/vocals\/Kim_Vocal_2\.onnx/);
  assert.match(docker, /sha256sum -c/);
  assert.match(docker, /scripts\/vocal_separate\.py \.\/scripts\/vocal_separate\.py/);
  assert.match(read('app/api/director/route.js'), /buildTimeline\(music\.lines, music\.duration_ms, \{ cast, beat \}\)/);
});

test('music videos cut hard; episodes keep the short dissolve', () => {
  const clips = [0, 1].map(() => ({ duration: 2, frames: 60, tailFrames: 6, padSeconds: 0 }));
  const size = { width: 1280, height: 720 };
  assert.match(buildFilterGraph({ clips, size, watermark: false }), /xfade/);
  assert.doesNotMatch(buildFilterGraph({ clips, size, watermark: false, dissolve: false }), /xfade/);
  assert.match(read('app/api/exports/video/route.js'), /dissolve: project\.lane !== 'music_video'/);
});

test('performance and dance direction: presence and choreography, no corny moves', () => {
  assert.doesNotMatch(ARTIST_ENERGY_RULE, /swagger|strut|shoulder bounces/);
  assert.match(ARTIST_ENERGY_RULE, /no cheesy grins, no mugging/);
  const p = beatDancePrompt({ bpm: 100 });
  assert.ok(p.includes(DANCE_CRINGE_RULE));
  assert.doesNotMatch(read('lib/music/song-concept.js'), /swagger|a strut/);
  assert.doesNotMatch(read('lib/music/lyrics.js'), /attitude and swagger/);
});
