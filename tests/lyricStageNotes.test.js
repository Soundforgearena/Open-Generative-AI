import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLyrics } from '../lib/music/lyrics.js';

test('production notes in brackets are not singers', () => {
  const { lines, cast } = parseLyrics([
    '[Intro]',
    '[low church bell tolls, atmospheric synth pad]',
    '[male voice] Ishan on the beat',
    '[vocalizing] It\'s the battle',
    '[Verse 1]',
    '[trap drums enter, heavy 808 bass, rapid hi-hats]',
    'Yo, funeral vibes, we laughing on the coffin',
    '[church bell continues on downbeats]',
    '[drums fade out, church bell tolls, piano motif lingers]',
  ].join('\n'));
  assert.deepEqual(cast.map((c) => c.key), ['lead']);
  assert.deepEqual(lines.map((l) => l.text), ['Ishan on the beat', 'It\'s the battle', 'Yo, funeral vibes, we laughing on the coffin']);
  assert.ok(lines.every((l) => l.vocalist === 'lead'));
});

test('real vocalist tags still work', () => {
  const { lines, cast } = parseLyrics('[Afro-Canadian]\nline one here\n[ Jamaican | authentic cadence ]\nline two here\n[Both — chant]\nline three');
  assert.deepEqual(cast.map((c) => c.key), ['afro-canadian', 'jamaican']);
  assert.deepEqual(lines.map((l) => l.vocalist), ['afro-canadian', 'jamaican', 'both']);
});
