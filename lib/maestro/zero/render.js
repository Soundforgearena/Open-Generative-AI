// CINEX ZERO renderer (Node only): plan -> voices -> frames -> MP4, entirely
// on the local machine. No network calls, no generation API, no credits.
//
// Requirements: ffmpeg on PATH (already in the production image) and sharp
// (ships with Next.js). Voices, best first: Kokoro (free open-source neural
// voices, `npm i kokoro-js`, model downloads once), espeak-ng, or the built-in
// toon voice.

import { spawn, spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { arr, hash32 } from '../util.js';
import { ACCENTS, normalizeRig } from '../characters.js';
import { KOKORO_MODEL, kokoroSpeed, kokoroVoiceFor } from '../voices.js';
import { compileShot, sampleShot } from '../toon/timeline.js';
import { frameSvg } from '../toon/frame.js';
import { buildBible, verifyContinuity } from '../production-bible.js';
import { decodeWav, encodeWav, envelope, mixDown, resample, SAMPLE_RATE, scoreBed, toonVoice, trimSilence } from './audio.js';

let kokoro = null;

/** Kokoro if installed and loadable (set CINEX_ZERO_VOICE=espeak to skip). */
export async function loadKokoro() {
  if (process.env.CINEX_ZERO_VOICE === 'espeak' || process.env.CINEX_ZERO_VOICE === 'toon') return null;
  if (kokoro) return kokoro;
  try {
    const { KokoroTTS } = await import('kokoro-js');
    kokoro = await KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype: 'q8', device: 'cpu' });
    return kokoro;
  } catch {
    return null;
  }
}

/** Records every line with Kokoro; same shape as recordVoices. */
export async function recordKokoroVoices(episode, castById, tts) {
  const out = {};
  for (const sc of arr(episode.scenes)) for (const l of arr(sc.lines)) {
    const member = castById[l.speaker];
    const rig = normalizeRig(member?.rig);
    const audio = await tts.generate(String(l.text || '').slice(0, 500), { voice: kokoroVoiceFor(rig.voice, member?.name || l.speaker), speed: kokoroSpeed(rig.voice) });
    const samples = trimSilence(resample(Float32Array.from(audio.audio), audio.sampling_rate, SAMPLE_RATE), 0.01);
    const gain = 0.8 / Math.max(1e-4, samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    for (let i = 0; i < samples.length; i += 1) samples[i] *= Math.min(gain, 4);
    out[l.id] = { samples, duration: samples.length / SAMPLE_RATE, envelope: envelope(samples) };
  }
  return out;
}

export function detectVoiceEngine() {
  if (process.env.CINEX_ZERO_VOICE === 'toon') return { engine: 'toon-voice', version: 'built-in' };
  const r = spawnSync('espeak-ng', ['--version'], { encoding: 'utf8' });
  return r.status === 0 ? { engine: 'espeak-ng', version: (r.stdout || '').trim().split('\n')[0] } : { engine: 'toon-voice', version: 'built-in' };
}

function espeak(text, voice) {
  const lang = ACCENTS[voice.accent] || 'en-us';
  const args = ['--stdout', '-v', `${lang}+${voice.variant || 'm3'}`, '-p', String(voice.pitch ?? 50), '-s', String(voice.rate ?? 165), text];
  const r = spawnSync('espeak-ng', args, { maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`espeak-ng failed: ${r.stderr}`);
  const { samples, sampleRate } = decodeWav(r.stdout);
  return trimSilence(resample(samples, sampleRate, SAMPLE_RATE), 0.012);
}

/** Record every line of an episode; returns { [lineId]: { samples, duration, envelope } }. */
export function recordVoices(episode, castById, engine) {
  const out = {};
  for (const sc of arr(episode.scenes)) for (const l of arr(sc.lines)) {
    const rig = normalizeRig(castById[l.speaker]?.rig);
    let samples;
    if (engine === 'espeak-ng') samples = espeak(l.text, rig.voice);
    else samples = toonVoice(l.text, { pitch: rig.voice.pitch, rate: rig.voice.rate, seed: l.speaker });
    const gain = 0.8 / Math.max(1e-4, samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    for (let i = 0; i < samples.length; i += 1) samples[i] *= Math.min(gain, 4);
    out[l.id] = { samples, duration: samples.length / SAMPLE_RATE, envelope: envelope(samples) };
  }
  return out;
}

function sceneMood(scene) {
  return { hook: 'worried', setup: 'neutral', complication: 'worried', turn: 'sad', climax: 'angry', cliffhanger: 'happy', finale: 'happy' }[scene.purpose] || 'neutral';
}

function parseBench(stderr) {
  const m = /bench: utime=([\d.]+)s stime=([\d.]+)s rtime=([\d.]+)s/.exec(stderr || '');
  return m ? { utime: Number(m[1]), stime: Number(m[2]), rtime: Number(m[3]) } : null;
}

/**
 * renderEpisode(plan, { episode, outDir, width, height, fps, sharp, onProgress })
 * Returns the manifest (also written next to the video).
 */
export async function renderEpisode(plan, { episode = 1, outDir, width = 1280, height = 720, fps = 24, sharp, onProgress = () => {}, watermark = 'CINEX ZERO', crf = 20 } = {}) {
  if (!sharp) throw new Error('renderEpisode needs sharp (pass the module in).');
  const ep = arr(plan.episodes).find((e) => e.number === episode);
  if (!ep) throw new Error(`Episode ${episode} is not in the plan.`);
  await mkdir(outDir, { recursive: true });
  const started = Date.now();
  const cpu0 = process.cpuUsage();

  const bible = buildBible(plan);
  const continuity = verifyContinuity(bible, plan);
  if (continuity.length) throw new Error(`Continuity check failed: ${continuity.map((c) => c.message).join(' ')}`);
  const castById = Object.fromEntries(plan.cast.map((c) => [c.id, c]));
  const rigs = Object.fromEntries(plan.cast.map((c) => [c.id, c.rig]));
  const names = Object.fromEntries(plan.cast.map((c) => [c.id, c.short || c.name]));

  const tts = await loadKokoro();
  const voiceEngine = tts ? { engine: 'kokoro', version: KOKORO_MODEL } : detectVoiceEngine();
  onProgress({ stage: 'voices', engine: voiceEngine.engine });
  const voices = tts ? await recordKokoroVoices(ep, castById, tts) : recordVoices(ep, castById, voiceEngine.engine);

  // Compile shots against the real voice timings.
  const shots = [];
  let t = 0;
  for (const sc of ep.scenes) for (const sh of sc.shots) {
    const c = compileShot(sh, { voice: voices, rigs });
    shots.push({ scene: sc, compiled: c, start: t });
    t += c.duration;
  }
  const total = t;
  const frames = Math.round(total * fps);

  // Audio first (fast), then stream video frames into ffmpeg.
  onProgress({ stage: 'audio', seconds: total });
  const beds = [];
  let sceneStart = 0;
  for (const sc of ep.scenes) {
    const dur = shots.filter((s) => s.scene === sc).reduce((a, s) => a + s.compiled.duration, 0);
    beds.push({ at: sceneStart, samples: scoreBed(dur + 0.05, sceneMood(sc), `${plan.seed}:${sc.id}`) });
    sceneStart += dur;
  }
  const clips = [];
  for (const s of shots) for (const l of s.compiled.lines) if (voices[l.id]) clips.push({ at: s.start + l.start, samples: voices[l.id].samples });
  const mix = mixDown(total, beds, clips);
  const wavPath = path.join(outDir, `episode-${episode}.wav`);
  await writeFile(wavPath, encodeWav(mix));

  const mp4Path = path.join(outDir, `episode-${episode}.mp4`);
  const ff = spawn('ffmpeg', ['-y', '-benchmark', '-hide_banner', '-loglevel', 'info', '-nostats', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-', '-i', wavPath, '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', mp4Path], { stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = '';
  ff.stderr.on('data', (d) => {
    ffErr = (ffErr + d).slice(-20000);
  });
  const done = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${ffErr.slice(-500)}`))));
  });

  const svgAt = (i) => {
    const time = i / fps;
    let s = shots.findIndex((x) => time < x.start + x.compiled.duration);
    if (s < 0) s = shots.length - 1;
    const shot = shots[s];
    return frameSvg(sampleShot(shot.compiled, time - shot.start), { rigs, names, width, height, watermark });
  };
  const BATCH = 6;
  for (let i = 0; i < frames; i += BATCH) {
    const idx = Array.from({ length: Math.min(BATCH, frames - i) }, (_, k) => i + k);
    const bufs = await Promise.all(idx.map((k) => sharp(Buffer.from(svgAt(k))).removeAlpha().raw().toBuffer()));
    for (const b of bufs) if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r));
    if (i % (fps * 5) < BATCH) onProgress({ stage: 'frames', done: i, total: frames });
  }
  ff.stdin.end();
  await done;

  // Poster frame from the middle of the first dialogue shot.
  const posterIdx = Math.round((shots.find((s) => s.compiled.lines.length)?.start ?? 0) * fps + fps * 1.2);
  await sharp(Buffer.from(svgAt(Math.min(frames - 1, posterIdx)))).png().toFile(path.join(outDir, `episode-${episode}-poster.png`));

  const cpu = process.cpuUsage(cpu0);
  const bench = parseBench(ffErr);
  const manifest = {
    kind: 'cinex.zero.render',
    plan_id: plan.id,
    bible_id: bible.id,
    series: plan.series.title,
    episode: { number: ep.number, title: ep.title, target_seconds: ep.target_seconds },
    output: { video: path.basename(mp4Path), audio: path.basename(wavPath), width, height, fps, frames, seconds: Math.round(total * 100) / 100 },
    shots: shots.map((s) => ({ id: s.compiled.id, start: Math.round(s.start * 100) / 100, duration: Math.round(s.compiled.duration * 100) / 100, framing: s.compiled.framing, move: s.compiled.move, lines: s.compiled.lines.map((l) => l.id) })),
    cast_assets: plan.cast.map((c) => ({ id: c.id, asset_id: c.asset_id, version: c.asset_version, hash: c.asset_hash })),
    continuity_issues: continuity,
    voice_engine: voiceEngine,
    external_api_calls: 0,
    external_cost_cents: 0,
    credits_charged: 0,
    metering: {
      wall_seconds: Math.round((Date.now() - started) / 100) / 10,
      node_cpu_seconds: Math.round(((cpu.user + cpu.system) / 1e6) * 10) / 10,
      ffmpeg_cpu_seconds: bench ? Math.round((bench.utime + bench.stime) * 10) / 10 : null,
      seconds_per_output_minute: Math.round(((Date.now() - started) / 1000 / (total / 60)) * 10) / 10,
    },
    checksum: hash32(`${plan.id}:${frames}:${total}`),
  };
  await writeFile(path.join(outDir, `episode-${episode}.manifest.json`), JSON.stringify(manifest, null, 2));
  return manifest;
}
