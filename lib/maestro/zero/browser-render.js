// CINEX ZERO in the browser: plan -> MP4 on the creator's own phone or
// computer. No server, no generation API, no credits.
//
// Frames are drawn by the same frameSvg() as the local renderer and the
// preview, rasterised by the browser, encoded with WebCodecs (H.264) and
// muxed to MP4 with mp4-muxer. Voices are the free Kokoro model running in
// the browser (natural speech); if it cannot load, the built-in toon voice
// is used instead. Mixed with the procedural score; the mouths follow that
// audio exactly.

import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { arr } from '../util.js';
import { normalizeRig } from '../characters.js';
import { compileShot, sampleShot } from '../toon/timeline.js';
import { frameSvg } from '../toon/frame.js';
import { buildBible, verifyContinuity } from '../production-bible.js';
import { envelope, mixDown, resample, SAMPLE_RATE, scoreBed, toonVoice, trimSilence } from './audio.js';
import { kokoroSpeed, kokoroVoiceFor } from '../voices.js';
import { splitTurns } from '../cloud-voices.js';

const MOOD = { hook: 'worried', setup: 'neutral', complication: 'worried', turn: 'sad', climax: 'angry', cliffhanger: 'happy', finale: 'happy' };

/** Can this browser make an MP4? Resolves { ok, audioCodec, reason }. */
export async function browserRenderSupport({ width = 1280, height = 720, fps = 24 } = {}) {
  if (typeof window === 'undefined' || typeof window.VideoEncoder === 'undefined' || typeof window.AudioEncoder === 'undefined') {
    return { ok: false, reason: 'This browser cannot make videos yet. Use a recent Chrome, Edge or Safari.' };
  }
  const video = await VideoEncoder.isConfigSupported({ codec: 'avc1.42001f', width, height, bitrate: 4_000_000, framerate: fps }).catch(() => null);
  if (!video?.supported) return { ok: false, reason: 'This browser cannot encode H.264 video. Use a recent Chrome, Edge or Safari.' };
  const aac = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: SAMPLE_RATE, numberOfChannels: 1, bitrate: 128000 }).catch(() => null);
  if (aac?.supported) return { ok: true, audioCodec: 'aac' };
  const opus = await AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 128000 }).catch(() => null);
  if (opus?.supported) return { ok: true, audioCodec: 'opus' };
  return { ok: false, reason: 'This browser cannot encode audio for video.' };
}

function voiceEntry(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
  const gain = Math.min(4, 0.8 / Math.max(1e-4, peak));
  for (let i = 0; i < samples.length; i += 1) samples[i] *= gain;
  return { samples, duration: samples.length / SAMPLE_RATE, envelope: envelope(samples) };
}

/**
 * Records every line of an episode with a natural voice.
 * speak(text, { voice, speed }) resolves { samples, sampleRate }.
 */
export async function recordNaturalVoices(plan, episodeNumber, speak, { onProgress = () => {}, signal } = {}) {
  const ep = arr(plan.episodes).find((e) => e.number === episodeNumber);
  if (!ep) throw new Error(`Episode ${episodeNumber} is not in the plan.`);
  const castById = Object.fromEntries(plan.cast.map((c) => [c.id, c]));
  const lines = arr(ep.scenes).flatMap((sc) => arr(sc.lines));
  const voices = {};
  for (let i = 0; i < lines.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const l = lines[i];
    const member = castById[l.speaker];
    const rig = normalizeRig(member?.rig);
    const { samples, sampleRate } = await speak(l.text, { voice: kokoroVoiceFor(rig.voice, member?.name || l.speaker), speed: kokoroSpeed(rig.voice) });
    voices[l.id] = voiceEntry(trimSilence(resample(Float32Array.from(samples), sampleRate, SAMPLE_RATE), 0.01));
    onProgress({ done: i + 1, total: lines.length });
  }
  return voices;
}

/**
 * Final voices recorded on the server (one take per scene, all its lines in
 * order) cut back into one voice per line, at the pauses between speakers.
 * takes: [{ sceneId, samples (Float32Array, mono), sampleRate }].
 */
export function voicesFromSceneTakes(plan, episodeNumber, takes) {
  const ep = arr(plan.episodes).find((e) => e.number === episodeNumber);
  if (!ep) throw new Error(`Episode ${episodeNumber} is not in the plan.`);
  const voices = {};
  for (const take of arr(takes)) {
    const sc = arr(ep.scenes).find((s) => s.id === take.sceneId);
    if (!sc || !take.samples?.length) continue;
    const lines = arr(sc.lines).filter((l) => String(l.text || '').trim());
    const pcm = resample(Float32Array.from(take.samples), take.sampleRate, SAMPLE_RATE);
    const parts = splitTurns(pcm, SAMPLE_RATE, lines.map((l) => String(l.text).length));
    lines.forEach((l, i) => {
      const part = parts[i];
      if (part) voices[l.id] = voiceEntry(trimSilence(pcm.slice(part.start, part.end), 0.01));
    });
  }
  return voices;
}

/**
 * Voices, shot timings and the audio mix for one episode (pure, no DOM).
 * recorded: final voices (voicesFromSceneTakes). Lines without one stay silent
 * (subtitles only) unless silent is false; their timing still comes from a
 * guide voice so pacing and mouth movement match a spoken line.
 */
export function buildEpisodeTimeline(plan, episodeNumber, recorded = {}, { silent = true } = {}) {
  const ep = arr(plan.episodes).find((e) => e.number === episodeNumber);
  if (!ep) throw new Error(`Episode ${episodeNumber} is not in the plan.`);
  const castById = Object.fromEntries(plan.cast.map((c) => [c.id, c]));
  const rigs = Object.fromEntries(plan.cast.map((c) => [c.id, c.rig]));
  const voices = {};
  for (const sc of arr(ep.scenes)) for (const l of arr(sc.lines)) {
    if (recorded[l.id]) { voices[l.id] = recorded[l.id]; continue; }
    const rig = normalizeRig(castById[l.speaker]?.rig);
    voices[l.id] = { ...voiceEntry(toonVoice(l.text, { pitch: rig.voice.pitch, rate: rig.voice.rate, seed: l.speaker })), mute: silent };
  }
  const shots = [];
  let t = 0;
  for (const sc of ep.scenes) for (const sh of sc.shots) {
    const c = compileShot(sh, { voice: voices, rigs });
    shots.push({ scene: sc, compiled: c, start: t });
    t += c.duration;
  }
  const total = t;
  const beds = [];
  let sceneStart = 0;
  for (const sc of ep.scenes) {
    const dur = shots.filter((s) => s.scene === sc).reduce((a, s) => a + s.compiled.duration, 0);
    beds.push({ at: sceneStart, samples: scoreBed(dur + 0.05, MOOD[sc.purpose] || 'neutral', `${plan.seed}:${sc.id}`) });
    sceneStart += dur;
  }
  const clips = [];
  for (const s of shots) for (const l of s.compiled.lines) if (voices[l.id] && !voices[l.id].mute) clips.push({ at: s.start + l.start, samples: voices[l.id].samples });
  return { ep, rigs, shots, total, mix: mixDown(total, beds, clips) };
}

function loadSvg(svg) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('A frame could not be drawn.'));
    };
    img.src = url;
  });
}

/**
 * Render one episode to an MP4 Blob in the browser.
 * onProgress({ stage, done, total }) · signal: AbortSignal to cancel ·
 * voices: lines recorded with recordNaturalVoices (others use the toon voice).
 */
export async function renderEpisodeInBrowser(plan, { episode = 1, width = 1280, height = 720, fps = 24, onProgress = () => {}, signal, watermark = '', voices: recorded = {} } = {}) {
  const support = await browserRenderSupport({ width, height, fps });
  if (!support.ok) throw new Error(support.reason);
  const bible = buildBible(plan);
  const issues = verifyContinuity(bible, plan);
  if (issues.length) throw new Error(`Continuity check failed: ${issues.map((i) => i.message).join(' ')}`);

  const { rigs, shots, total, mix } = buildEpisodeTimeline(plan, episode, recorded);
  const names = Object.fromEntries(plan.cast.map((c) => [c.id, c.short || c.name]));
  const frames = Math.max(1, Math.round(total * fps));

  const audioRate = support.audioCodec === 'aac' ? SAMPLE_RATE : 48000;
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height, frameRate: fps },
    audio: { codec: support.audioCodec, sampleRate: audioRate, numberOfChannels: 1 },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });
  let failure = null;
  const videoEncoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failure = e; } });
  videoEncoder.configure({ codec: 'avc1.42001f', width, height, bitrate: 4_000_000, framerate: fps });
  const audioEncoder = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => { failure = e; } });
  audioEncoder.configure({ codec: support.audioCodec === 'aac' ? 'mp4a.40.2' : 'opus', sampleRate: audioRate, numberOfChannels: 1, bitrate: 128000 });

  // Audio: the whole mix, in one-second blocks.
  const pcm = audioRate === SAMPLE_RATE ? mix : resample(mix, SAMPLE_RATE, audioRate);
  for (let i = 0; i < pcm.length; i += audioRate) {
    const block = pcm.subarray(i, Math.min(pcm.length, i + audioRate));
    const data = new AudioData({ format: 'f32', sampleRate: audioRate, numberOfFrames: block.length, numberOfChannels: 1, timestamp: Math.round((i / audioRate) * 1e6), data: block });
    audioEncoder.encode(data);
    data.close();
  }

  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < frames; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (failure) throw failure;
    const time = i / fps;
    let s = shots.findIndex((x) => time < x.start + x.compiled.duration);
    if (s < 0) s = shots.length - 1;
    const shot = shots[s];
    const svg = frameSvg(sampleShot(shot.compiled, time - shot.start), { rigs, names, width, height, watermark });
    const { img, url } = await loadSvg(svg);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    videoEncoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    while (videoEncoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 4));
    if (i % 6 === 0) onProgress({ stage: 'frames', done: i, total: frames });
  }
  await videoEncoder.flush();
  await audioEncoder.flush();
  if (failure) throw failure;
  muxer.finalize();
  onProgress({ stage: 'done', done: frames, total: frames });
  return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), seconds: total, frames };
}
