import test from 'node:test';
import assert from 'node:assert/strict';
import { autoCastFromPhotos, artistNameFromPhoto } from '../lib/music/cast.js';

const faces = [{ id: 'a', name: 'Ishywal5 - lead singer' }, { id: 'b', name: 'Nyarko XO - harmony' }];

test('photos become the artists when none has a photo', () => {
  const cast = autoCastFromPhotos([{ key: 'lead', role: 'singer', label: 'Lead artist', face_asset_id: null }], faces);
  assert.deepEqual(cast.map((c) => [c.key, c.label, c.face_asset_id]), [['lead', 'Ishywal5', 'a'], ['artist-2', 'Nyarko XO', 'b']]);
});

test('the creator\'s own choices win', () => {
  const given = [{ key: 'lead', role: 'singer', label: 'Ishan', face_asset_id: 'b' }];
  assert.deepEqual(autoCastFromPhotos(given, faces), given);
  assert.deepEqual(autoCastFromPhotos(given, []), given);
});

test('names come from the photo name', () => {
  assert.equal(artistNameFromPhoto('Chief (producer).jpg'), 'Chief');
  assert.equal(artistNameFromPhoto(''), 'Artist');
});

import { artistKeyForScene, healProjectFaces } from '../lib/music/cast.js';

test('a scene shows its singer, or the artist its words name', () => {
  const cast = [{ key: 'lead', role: 'singer' }, { key: 'artist-2', role: 'singer' }];
  assert.equal(artistKeyForScene({ lip_sync: true, vocalist: 'artist-2' }, cast), 'artist-2');
  assert.equal(artistKeyForScene({ prompt: 'the second artist walks in the rain' }, cast), 'artist-2');
  assert.equal(artistKeyForScene({ prompt: 'wide shot, the artist on a rooftop' }, cast), 'lead');
  assert.equal(artistKeyForScene({ prompt: 'empty chapel at dawn' }, cast), null);
});

function fakeDb({ lane = 'music_video', linked = false } = {}) {
  const updates = [];
  const scenes = [
    { id: 's1', prompt: 'x', lip_sync: true, vocalist: 'lead', character_asset_id: linked ? 'a' : null },
    { id: 's2', prompt: 'the second artist dancing', lip_sync: false, vocalist: null, character_asset_id: null },
    { id: 's3', prompt: 'empty chapel', lip_sync: false, vocalist: null, character_asset_id: null },
  ];
  return {
    updates,
    selectOne: async (t) => (t === 'scenes' ? { id: 's1', project_id: 'p' } : { id: 'p', lane, director_plan: { music: { cast: [{ key: 'lead', role: 'singer', label: 'Lead artist', face_asset_id: null }] } } }),
    selectRows: async (t) => (t === 'scenes' ? scenes : [{ id: 'a', name: 'Ishywal5 - lead singer' }, { id: 'b', name: 'Nyarko XO - harmony' }]),
    updateRows: async (t, f, patch) => { updates.push({ t, f, patch }); return { ok: true }; },
  };
}

test('photos added after the build are linked to the artists\' scenes the first time a picture is made', async () => {
  const db = fakeDb();
  assert.equal(await healProjectFaces(db, 's1'), 'a');
  const linked = db.updates.filter((u) => u.t === 'scenes').map((u) => [u.f.id, u.patch.character_asset_id]);
  assert.deepEqual(linked, [['eq.s1', 'a'], ['eq.s2', 'b']]);
  const cast = db.updates.find((u) => u.t === 'projects').patch.director_plan.music.cast;
  assert.deepEqual(cast.map((c) => c.label), ['Ishywal5', 'Nyarko XO']);
});

test('never overrides the creator\'s choices or touches episodes', async () => {
  assert.equal(await healProjectFaces(fakeDb({ linked: true }), 's2'), null);
  assert.equal(await healProjectFaces(fakeDb({ lane: 'episode' }), 's1'), null);
});
