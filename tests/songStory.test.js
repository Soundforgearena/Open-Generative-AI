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
  assert.match(rows[1].prompt, /in a small church at dusk, singing/);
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
