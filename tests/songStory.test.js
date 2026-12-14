import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSongConcept, songConceptInput, editSongConcept } from '../lib/music/song-concept.js';
import { timelineToScenes, scenePrompt } from '../lib/music/lyrics.js';
import { batchProgress, friendlyDuration } from '../lib/studio/batch-progress.js';
import { maxDirectorCredits, typicalDirectorCredits } from '../lib/billing/director-pricing.js';

const cast = [
  { key: 'lead', label: 'Ishan', role: 'singer', description: '', face_asset_id: 'face-1' },
  { key: 'artist-2', label: 'Chief', role: 'singer', description: 'tall man in a black suit', face_asset_id: null },
];

test('the Director concept keeps only known artists and real shots', () => {
  const c = normalizeSongConcept({
    title: 'Bells', story: 'Two brothers at a funeral keep laughing.', setting: 'a small church at dusk', look: 'warm candlelight',
    artists: [{ key: 'lead', look: 'grey hoodie' }, { key: 'ghost', look: 'x' }],
    shots: [{ prompt: 'the artist lights a candle by the coffin', features: ['lead', 'ghost'] }, { prompt: '', features: [] }],
  }, cast);
  assert.equal(c.shots.length, 1);
  assert.deepEqual(c.shots[0].features, ['lead']);
  assert.deepEqual(c.artists.map((a) => a.key), ['lead']);
  assert.equal(normalizeSongConcept({ shots: [] }, cast), null);
  assert.equal(editSongConcept(c, { story: 'New story.' }, cast).story, 'New story.');
});

test('the Director reads the lyrics, the artists and the creator idea', () => {
  const t = songConceptInput({ lyrics: 'Funeral vibes', cast, title: 'Bells', notes: 'brothers' });
  assert.match(t, /key lead: Ishan/);
  assert.match(t, /tall man in a black suit/);
  assert.match(t, /Funeral vibes/);
  assert.match(t, /brothers/);
});

test('story shots star the artists and use their faces; no party fallback', () => {
  const concept = normalizeSongConcept({ title: '', story: 's', setting: 'a small church at dusk', look: '', artists: [{ key: 'lead', look: 'grey hoodie' }], shots: [{ prompt: 'the artist lights a candle', features: ['lead'] }] }, cast);
  const timeline = [
    { start_ms: 0, end_ms: 4000, lip_sync: false, section: 'Intro' },
    { start_ms: 4000, end_ms: 9000, lip_sync: true, vocalist: 'lead', lyric_text: 'Funeral vibes, we laughing' },
  ];
  const rows = timelineToScenes(timeline, { cast, concept });
  assert.deepEqual(rows[0].features, ['lead']);
  assert.match(rows[0].prompt, /lights a candle, featuring Ishan, grey hoodie, in a small church at dusk/);
  assert.match(rows[1].prompt, /in a small church at dusk like a seasoned artist with attitude and swagger/);
  assert.match(rows[1].prompt, /singing the words "Funeral vibes, we laughing"/);
  const plain = timelineToScenes(timeline, { cast });
  assert.match(plain[0].prompt, /what the words "Funeral vibes, we laughing" are about/);
  assert.doesNotMatch(plain[0].prompt, /dance|carnival/);
  assert.match(scenePrompt({ lip_sync: true, vocalist: 'artist-2', lyric_text: 'hey' }, { cast }), /tall man in a black suit/);
});

test('batch progress shows percent and time left from the real pace', () => {
  const start = 1_000_000;
  const p = batchProgress({ total: 4, done: 0, startedAt: start, itemStartedAt: start, estimateMs: 180_000 }, start + 90_000);
  assert.equal(p.percent, 13);
  assert.match(p.label, /minutes/);
  const later = batchProgress({ total: 4, done: 2, startedAt: start, itemStartedAt: start + 120_000, estimateMs: 180_000 }, start + 120_000);
  assert.equal(later.percent, 50);
  assert.equal(later.leftMs, 120_000);
  assert.equal(friendlyDuration(30_000), 'under a minute');
});

test('writing the story is priced like other Director work', () => {
  assert.ok(typicalDirectorCredits('song_concept', 'gpt-6.2-sol') < maxDirectorCredits('song_concept', 'gpt-6.2-sol'));
});

test('the story asks for dance shots in the song world and no signs', async () => {
  const { SONG_CONCEPT_BRIEF } = await import('../lib/music/song-concept.js');
  assert.match(SONG_CONCEPT_BRIEF, /two or three dance shots/);
  assert.match(SONG_CONCEPT_BRIEF, /no signs/);
});

test('saved runs survive a refresh and keep fixed keys per paid step', async () => {
  const { newRun, saveRun, loadRun, clearRun, runKey } = await import('../lib/studio/saved-run.js');
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const run = newRun({ projectId: 'p1', step: 'animate', ids: ['a', 'b'], parts: { a: { video: 41, lip: 0 }, b: { video: 41, lip: 9 } } });
  saveRun(run, store);
  const back = loadRun('p1', { store });
  assert.deepEqual(back.ids, ['a', 'b']);
  assert.equal(runKey(back, 'b', 'video'), runKey(run, 'b', 'video'));
  assert.notEqual(runKey(run, 'b', 'video'), runKey(run, 'b', 'lip'));
  back.done = ['a', 'b']; saveRun(back, store);
  assert.equal(loadRun('p1', { store }), null, 'a finished run is dropped');
  saveRun(run, store);
  assert.equal(loadRun('p1', { store, now: Date.now() + 25 * 3600 * 1000 }), null, 'a day-old run is dropped');
  clearRun('p1', store);
});

test('scene and run time estimates read naturally', async () => {
  const { sceneProgress, runEstimate } = await import('../lib/studio/batch-progress.js');
  const t = 1_000_000;
  assert.match(sceneProgress({ done: 0, startedAt: t, itemStartedAt: t, estimateMs: 180_000 }, t + 60_000).label, /about 2 minutes left for this scene/);
  assert.equal(sceneProgress({ done: 0, startedAt: t, itemStartedAt: t, estimateMs: 180_000 }, t + 179_000).label, 'almost done');
  assert.equal(runEstimate({ step: 'animate', count: 10, lipCount: 0 }), 'about 30 minutes');
});

test('Director takeover directs each slot: close-ups, epic wides without lip sync, dance', async () => {
  const { normalizeSongConcept, timelineSignature, TAKEOVER_BRIEF } = await import('../lib/music/song-concept.js');
  const { timelineToScenes } = await import('../lib/music/lyrics.js');
  const { parseShotDirection } = await import('../lib/studio/studio-model.js');
  const timeline = [
    { start_ms: 0, end_ms: 6000, lip_sync: true, vocalist: 'lead', lyric_text: 'Funeral vibes' },
    { start_ms: 6000, end_ms: 12000, lip_sync: true, vocalist: 'lead', lyric_text: 'We carry on strong' },
    { start_ms: 12000, end_ms: 18000, lip_sync: false, section: 'Hook' },
  ];
  const concept = normalizeSongConcept({
    title: 't', story: 's', setting: 'a cemetery at dawn', look: '', artists: [], shots: [], slot_sig: timelineSignature(timeline),
    slots: [
      { index: 0, shot: 'close', location: 'a rain-soaked cemetery at dawn', camera: 'close-up, 85mm, slow push-in', prompt: 'rain on his shoulders', features: [] },
      { index: 1, shot: 'wide', location: 'a rooftop above the city at night', camera: 'drone reveal, wide', prompt: 'the artist alone on the edge of the roof', features: [] },
      { index: 2, shot: 'dance', location: 'beside the hearse', camera: 'low angle, slow motion', prompt: 'mourners dance in step behind the hearse', features: ['lead'] },
    ],
  }, cast);
  const rows = timelineToScenes(timeline, { cast, concept });
  assert.equal(rows[0].lip_sync, true);
  assert.match(rows[0].prompt, /close-up like a seasoned artist with attitude and swagger, mid-move, hands gesturing below the chin, rain on his shoulders, in a rain-soaked cemetery at dawn, close-up, 85mm, slow push-in/);
  assert.equal(rows[1].lip_sync, false, 'an epic wide is not lip-synced');
  assert.deepEqual(rows[1].features, ['lead'], 'the singer still stars in the wide');
  assert.match(rows[1].prompt, /^epic wide shot of the artist performing/);
  assert.match(rows[1].title, /Wide/);
  assert.match(rows[2].prompt, /dance/);
  assert.match(rows[2].title, /Dance/);
  assert.equal(parseShotDirection(rows[1].shot_direction).movement !== undefined, true);
  // A different cut (re-timed song) ignores the old slot directions.
  const other = timelineToScenes([{ ...timeline[0], end_ms: 7000 }, ...timeline.slice(1)], { cast, concept });
  assert.equal(other[1].lip_sync, true);
  assert.match(TAKEOVER_BRIEF, /at least half of the sung slots close or medium/);
});

test('make everything: video can be priced before the picture exists, but never started', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!quoteOnly && \(!sc\.keyframe_url \|\| sc\.keyframe_approved !== true\)\)/);
  const studio = readFileSync(new URL('../components/studio/Studio.js', import.meta.url), 'utf8');
  assert.match(studio, /Ask me to approve each picture before it moves/);
  assert.match(studio, /await updateScene\(id, \{ keyframe_approved: true \}\)/);
  const { runEstimate } = await import('../lib/studio/batch-progress.js');
  assert.equal(runEstimate({ step: 'full', count: 10, pictures: 10 }), 'about 37 minutes');
});

test('camera coverage: reveal moves between sung shots and in the prompt', async () => {
  const { coverageFor } = await import('../lib/music/lyrics.js');
  const { buildProviderPrompt, cameraFromText, MOVEMENTS } = await import('../lib/studio/studio-model.js');
  assert.equal(coverageFor(0).movement, 'Drone Reveal');
  assert.equal(coverageFor(2).movement, '360 Orbit');
  for (const m of ['Pull Back Reveal', '360 Orbit', 'Drone Reveal']) assert.ok(MOVEMENTS.includes(m));
  assert.equal(cameraFromText('Wide, 360 orbit around the artist').movement, '360 Orbit');
  assert.equal(cameraFromText('Close-up, pull back to reveal the cathedral').movement, 'Pull Back Reveal');
  assert.equal(cameraFromText('Aerial drone reveal of the city').movement, 'Drone Reveal');
  const p = buildProviderPrompt({ prompt: 'The artist on a rooftop', controls: { movement: '360 Orbit' } });
  assert.match(p, /full 360-degree orbit around the subject/);
});

test('every tier take carries the moving-camera rule; remakes do not', async () => {
  const { tierVideoPayload } = await import('../lib/generation/video-tiers.js');
  const { STANDARD_VIDEO_MODEL } = await import('../lib/generation/video-tiers.js');
  const a = tierVideoPayload(STANDARD_VIDEO_MODEL, { prompt: 'x', image: 'https://a/b.png', duration: 5, episode: true });
  assert.match(a.prompt, /Never a frozen face/);
  const b = tierVideoPayload(STANDARD_VIDEO_MODEL, { prompt: 'x', image: 'https://a/b.png', duration: 5, fix: 'FIX' });
  assert.doesNotMatch(b.prompt, /Never a frozen face/);
});
