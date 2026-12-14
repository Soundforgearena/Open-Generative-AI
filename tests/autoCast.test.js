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
