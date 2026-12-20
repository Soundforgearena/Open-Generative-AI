import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { choreographyLines, danceStyleBrief, danceStyleFor, normalizeDanceStyle, readDanceStyle } from '../lib/music/dance-style.js';
import { beatDancePrompt } from '../lib/music/beat-dance.js';

const AMAPIANO = {
  genre: 'Amapiano', scene: 'Johannesburg township parties', confidence: 'high',
  moves: ['knees bent, slow side-to-side shuffle on the log drum', 'shoulder bounce with relaxed arms', 'heel-toe footwork low to the ground'],
  feel: 'laid-back and smooth', avoid: ['twerking', 'ballroom spins'],
};

test('the brief carries the track facts and asks for current, culture-true moves', () => {
  const b = danceStyleBrief({ trackName: '808-piston-grip.mp3', bpm: 112.4, lyrics: 'we outside', scenePrompt: 'crowd dancing' });
  assert.match(b, /808-piston-grip\.mp3/);
  assert.match(b, /112 BPM/);
  assert.match(b, /actually do today/);
  assert.match(b, /no mocking a culture/);
});

test('a style becomes choreography lines in the dance prompt', () => {
  const lines = choreographyLines(AMAPIANO);
  assert.match(lines, /^Choreography: Amapiano as danced in Johannesburg township parties, laid-back and smooth\./);
  assert.match(lines, /log drum/);
  assert.match(lines, /Not: twerking, ballroom spins\./);
  const p = beatDancePrompt({ scenePrompt: 'crowd dancing', bpm: 112, style: AMAPIANO });
  assert.match(p, /dance to @audio1/);
  assert.match(lines, /done cleanly in unison/);
  assert.match(p, /Choreography: Amapiano/);
  assert.ok(p.length <= 3900);
  assert.doesNotMatch(beatDancePrompt({ scenePrompt: 'crowd dancing' }), /Choreography/);
});

test('unusable answers are dropped', () => {
  assert.equal(normalizeDanceStyle(null), null);
  assert.equal(normalizeDanceStyle({ genre: 'x', moves: ['one'] }), null);
  assert.equal(normalizeDanceStyle({ ...AMAPIANO, moves: AMAPIANO.moves.map((m) => `${m}"`) }).moves[0].includes('"'), false);
});

test('read fails open and parses a structured answer', async () => {
  assert.equal(await readDanceStyle({}, { apiKey: '' }), null);
  assert.equal(await readDanceStyle({}, { apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 500 }) }), null);
  const ok = await readDanceStyle({}, { apiKey: 'k', fetchImpl: async () => ({ ok: true, json: async () => ({ output_text: JSON.stringify(AMAPIANO) }) }) });
  assert.equal(ok.genre, 'Amapiano');
});

test('one style per song, saved on the project so every dance shot agrees', async () => {
  const saved = [];
  let reads = 0;
  const read = async () => { reads += 1; return AMAPIANO; };
  const project = { id: 'p', title: 'T', visual_identity: { style: 'Music video' } };
  const style = await danceStyleFor({ project, song: { id: 's1', name: 'a.mp3' }, bpm: 112, read, updateRows: async (...a) => saved.push(a) });
  assert.equal(style.genre, 'Amapiano');
  assert.equal(saved[0][2].visual_identity.dance_style.song_id, 's1');
  assert.equal(saved[0][2].visual_identity.style, 'Music video');
  const again = await danceStyleFor({ project: { ...project, visual_identity: saved[0][2].visual_identity }, song: { id: 's1' }, read });
  assert.equal(again.genre, 'Amapiano');
  assert.equal(reads, 1);
  // A new song gets a new read.
  await danceStyleFor({ project: { ...project, visual_identity: saved[0][2].visual_identity }, song: { id: 's2' }, read });
  assert.equal(reads, 2);
});

test('the generate route reads the style only for beat dance shots', async () => {
  const gen = await readFile(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.match(gen, /danceStyle = await danceStyleFor\(\{/);
  assert.match(gen, /beatDancePrompt\(\{ scenePrompt: [^\n]*style: danceStyle \}\)/);
});

test('cool moves, but human ones; the Director plans spectacular music videos', async () => {
  const b = danceStyleBrief({});
  assert.match(b, /Taste matters more than tricks/);
  assert.doesNotMatch(b, /showstoppers|say "yo!"/);
  assert.match(b, /real weight and balance: no floating/);
  const p = beatDancePrompt({ scenePrompt: 'x'.repeat(5000), bpm: 112, style: AMAPIANO });
  assert.match(p, /Moves are human and physically real/);
  assert.ok(p.length <= 3900);
  const route = await readFile(new URL('../app/api/director/route.js', import.meta.url), 'utf8');
  assert.match(route, /performance shots are the spine/);
  assert.match(route, /show-stopper moment/);
  assert.match(route, /no two neighbouring scenes share a shot size or camera move/);
});
