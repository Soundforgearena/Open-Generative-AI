import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildFilterGraph, DUCKING, LOUDNESS, VOICE_LOUDNESS, MUSIC_BED_LOUDNESS, LIMITER } from '../lib/exports/render-video.js';

const clips = [
  { duration: 3, hasAudio: true },
  { duration: 3, hasAudio: false },
];
const size = { width: 320, height: 180 };

test('episodes keep scene sound and duck the music under it', () => {
  const graph = buildFilterGraph({ clips, size, soundtrackIndex: 3, silenceIndexes: { 1: 2 }, watermark: false, audioMix: 'duck' });
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(graph, new RegExp(`\\[clipaudio\\]${esc(VOICE_LOUDNESS)},asplit=2\\[voice\\]\\[key\\]`));
  assert.match(graph, new RegExp(`${esc(MUSIC_BED_LOUDNESS)}\\[bed\\]`));
  assert.match(graph, new RegExp(`\\[bed\\]\\[key\\]sidechaincompress=${DUCKING}\\[ducked\\]`));
  assert.match(graph, new RegExp(`\\[voice\\]\\[ducked\\]amix=inputs=2:duration=first:normalize=0,${esc(LIMITER)}\\[aout\\]`));
  assert.doesNotMatch(graph, /anullsink/);
});

test('music videos still use the song as the whole soundtrack', () => {
  const graph = buildFilterGraph({ clips, size, soundtrackIndex: 3, silenceIndexes: { 1: 2 }, watermark: false });
  assert.match(graph, /\[clipaudio\]anullsink/);
  assert.doesNotMatch(graph, /sidechaincompress|loudnorm/);
});

test('episodes without music are loudness-matched', () => {
  const graph = buildFilterGraph({ clips, size, silenceIndexes: { 1: 2 }, watermark: false, audioMix: 'duck' });
  assert.match(graph, new RegExp(`\\[clipaudio\\]${LOUDNESS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\[aout\\]`));
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

// Real render: scene 1 "speaks" (1 kHz tone), scene 2 is silent, music is a
// 110 Hz tone. The music must be clearly quieter while the scene speaks.
test('real ffmpeg render: music dips while a scene speaks, then returns', { skip: !hasFfmpeg && 'ffmpeg not installed' }, (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'duck-'));
  try {
    const f = (name) => path.join(dir, name);
    const ff = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
    ff('-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=3:r=24', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:d=3',
      '-filter:a', 'volume=0.03', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', f('speak.mp4'));
    ff('-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=3:r=24', '-c:v', 'libx264', '-an', f('quiet.mp4'));
    ff('-f', 'lavfi', '-i', 'sine=frequency=110:sample_rate=48000:d=8', '-filter:a', 'volume=0.9', f('music.wav'));
    const graph = buildFilterGraph({ clips, size, soundtrackIndex: 3, silenceIndexes: { 1: 2 }, watermark: false, audioMix: 'duck' });
    ff('-i', f('speak.mp4'), '-i', f('quiet.mp4'), '-f', 'lavfi', '-t', '3', '-i', 'anullsrc=r=48000:cl=stereo', '-i', f('music.wav'),
      '-filter_complex', graph, '-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-c:a', 'aac', f('out.mp4'));
    // Level of the music band (around 110 Hz) in each scene, in dB.
    const bandLevel = (start) => {
      const out = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(start), '-t', '1.5', '-i', f('out.mp4'),
        '-af', 'lowpass=f=200,lowpass=f=200,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
      return Number(/mean_volume: (-?[\d.]+) dB/.exec(out)[1]);
    };
    const duringSpeech = bandLevel(1);
    const afterSpeech = bandLevel(4.2);
    t.diagnostic(`music ducked ${(afterSpeech - duringSpeech).toFixed(1)} dB under scene sound`);
    assert.ok(afterSpeech - duringSpeech >= 8, `music only ducked ${(afterSpeech - duringSpeech).toFixed(1)} dB`);
    // The speaking scene's own sound is still in the mix.
    const speech = spawnSync('ffmpeg', ['-hide_banner', '-ss', '1', '-t', '1.5', '-i', f('out.mp4'),
      '-af', 'highpass=f=800,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const speechLevel = Number(/mean_volume: (-?[\d.]+) dB/.exec(speech)[1]);
    assert.ok(speechLevel > -30);
    // A quiet take and a loud master: the voice still sits well above the music.
    t.diagnostic(`voice ${(speechLevel - duringSpeech).toFixed(1)} dB over the music while speaking`);
    assert.ok(speechLevel - duringSpeech >= 12, `voice only ${(speechLevel - duringSpeech).toFixed(1)} dB over music`);
    // With nobody speaking the bed stays a bed, not a full-level master.
    assert.ok(afterSpeech < -26, `music bed at ${afterSpeech} dB`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every audio chain ends pinned to 48 kHz stereo (ffmpeg 5.1 loses the layout after loudnorm)', async () => {
  const { PIN_STEREO } = await import('../lib/exports/render-video.js');
  for (const chain of [VOICE_LOUDNESS, MUSIC_BED_LOUDNESS, LIMITER, LOUDNESS]) assert.ok(chain.endsWith(PIN_STEREO));
  const clips = [{ hasAudio: true, duration: 5 }, { hasAudio: false, duration: 5 }];
  for (const audioMix of ['duck', 'replace']) {
    const graph = buildFilterGraph({ clips, size: { width: 1920, height: 1080 }, silenceIndexes: { 1: 2 }, logoIndex: 3, wordmarkIndex: 4, audioMix });
    assert.match(graph, /(channel_layouts=stereo|afade=t=out:st=[\d.]+:d=[\d.]+)\[aout\]$|channel_layouts=stereo\[aout\]/);
  }
});
