import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pickMusicSection } from '../lib/music/sections.js';
import { buildFilterGraph, chooseMusicSection } from '../lib/exports/render-video.js';

// Loudness every 100 ms: quiet intro 0-30 s, loud chorus 30-60 s, medium verse 60-90 s.
const song = () => {
  const c = new Float32Array(900);
  for (let i = 0; i < 900; i += 1) c[i] = i < 300 ? -40 + (i % 7) * 0.1 : i < 600 ? -8 + (i % 5) * 0.1 : -22 + (i % 3) * 0.1;
  return c;
};

test('big scenes get the loud part of the track', () => {
  const r = pickMusicSection({ curve: song(), songMs: 90_000, scenes: [{ seconds: 8, intensity: 9 }, { seconds: 8, intensity: 10 }] });
  assert.equal(r.used, 'section');
  assert.ok(r.startMs >= 29_000 && r.endMs <= 61_000, JSON.stringify(r));
});

test('calm scenes get the quiet part, not the chorus', () => {
  const r = pickMusicSection({ curve: song(), songMs: 90_000, scenes: [{ seconds: 6, intensity: 1 }, { seconds: 6, intensity: 2 }] });
  assert.ok(r.endMs <= 30_500, JSON.stringify(r));
});

test('a build from quiet to big starts just before the chorus hits', () => {
  const scenes = [{ seconds: 6, intensity: 2 }, { seconds: 6, intensity: 3 }, { seconds: 6, intensity: 10 }, { seconds: 6, intensity: 10 }];
  const r = pickMusicSection({ curve: song(), songMs: 90_000, scenes });
  // Chorus (30 s) should land on scene 3, which starts 12 s in.
  assert.ok(Math.abs(r.startMs + 12_000 - 30_000) <= 1_500, JSON.stringify(r));
});

test('a song shorter than the episode plays from the top', () => {
  const r = pickMusicSection({ curve: song(), songMs: 90_000, scenes: [{ seconds: 95, intensity: 6 }] });
  assert.deepEqual([r.startMs, r.used], [0, 'whole']);
});

test('the start lands on the beat grid when the tempo is known', () => {
  const beat = { bpm: 120, firstBeatMs: 130 };
  const r = pickMusicSection({ curve: song(), songMs: 90_000, scenes: [{ seconds: 8, intensity: 10 }], beat });
  assert.equal((r.startMs - 130) % 500 < 2 || (r.startMs - 130) % 500 > 498, true, String(r.startMs));
});

test('the export starts the music at the chosen section with a short fade-in', () => {
  const clips = [{ duration: 3, hasAudio: true }];
  const graph = buildFilterGraph({ clips, size: { width: 320, height: 180 }, soundtrackIndex: 1, watermark: false, audioMix: 'duck', musicStartSeconds: 31.5 });
  assert.match(graph, /\[1:a\]atrim=start=31\.500,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0\.3,aresample/);
  const fromTop = buildFilterGraph({ clips, size: { width: 320, height: 180 }, soundtrackIndex: 1, watermark: false, audioMix: 'duck' });
  assert.doesNotMatch(fromTop, /atrim=start/);
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test('real audio: an intense episode skips a quiet 20 s intro', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'section-'));
  try {
    const file = path.join(dir, 'song.wav');
    // 20 s of near-silence, then 20 s of a loud pulsing tone at 120 BPM.
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:d=20', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:d=20',
      '-filter_complex', "[0:a]volume=0.005[q];[1:a]volume='0.3+0.3*lt(mod(t,0.5),0.15)':eval=frame[l];[q][l]concat=n=2:v=0:a=1[a]",
      '-map', '[a]', file]);
    const r = await chooseMusicSection(file, dir, [{ seconds: 5, intensity: 9 }, { seconds: 5, intensity: 10 }]);
    t.diagnostic(`picked ${r.startMs} ms`);
    assert.ok(r.startMs >= 19_000 && r.startMs <= 30_000, JSON.stringify(r));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
