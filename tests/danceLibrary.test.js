// Real-world dance library (owner 2026-12-20: "research real-world dances
// for all genres, including freestyle, pop and lock").
import test from 'node:test';
import assert from 'node:assert/strict';
import { DANCE_STYLES, STYLE_KEYS, isFreestyle, libraryText, movesFrom, styleByKey, styleForTempo, styleNamedIn } from '../lib/music/dance-library.js';
import { danceStyleBrief, danceStyleFor, choreographyLines, tempoStyle } from '../lib/music/dance-style.js';
import { beatDancePrompt } from '../lib/music/beat-dance.js';

test('every style is real, documented and performable', () => {
  for (const key of ['hiphop_freestyle', 'popping', 'locking', 'breaking', 'krump', 'house', 'waacking', 'vogue', 'dancehall', 'afrobeats', 'amapiano', 'drill', 'trap_rap', 'pop_choreo', 'rnb_smooth', 'reggaeton', 'jookin', 'performance']) {
    assert.ok(STYLE_KEYS.includes(key), key);
  }
  for (const s of DANCE_STYLES) {
    assert.ok(s.moves.length >= 3, `${s.key} has moves`);
    assert.ok(s.origin && s.music && s.feel && s.never.length, `${s.key} documented`);
    assert.ok(s.bpm[0] < s.bpm[1]);
    for (const mv of s.moves) {
      assert.ok(mv.body.split(' ').length >= 6, `${s.key}/${mv.name} says what the body does`);
      assert.doesNotMatch(`${mv.name} ${mv.body}`, /windmill|headspin|flip|split|death drop|twerk|clap(s|ping)? overhead/i, `${s.key}/${mv.name}`);
    }
  }
  const names = (k) => styleByKey(k).moves.map((mv) => mv.name);
  assert.ok(names('popping').includes('Fresno') && names('popping').includes('Tutting') && names('popping').includes('Boogaloo rolls'));
  assert.ok(names('locking').includes('The Lock') && names('locking').includes('Points') && names('locking').includes('Wrist rolls'));
  assert.match(styleByKey('drill').never.join(' '), /hand signs/);
});

test('the creator can name a style in their own words', () => {
  assert.equal(styleNamedIn('the crew does pop and lock under the bridge').key, 'popping');
  assert.equal(styleNamedIn('popping and locking battle').key, 'popping');
  assert.equal(styleNamedIn('old-school locking routine').key, 'locking');
  assert.equal(styleNamedIn('a freestyle cypher in the car park').key, 'hiphop_freestyle');
  assert.equal(styleNamedIn('b-boys toprock by the fire').key, 'breaking');
  assert.equal(styleNamedIn('crowd dancing'), null);
  // Setting words that only look like style names (Codex review on PR 139).
  assert.equal(styleNamedIn('The dancers groove on the beach with breaking waves behind them'), null);
  assert.equal(styleNamedIn('Dancers groove in a school hallway beside the lockers'), null);
  assert.equal(styleNamedIn('A party popper bursts as the crowd dances'), null);
  assert.equal(styleNamedIn('She reads Vogue on the train. Later the crew dances.'), null);
  assert.equal(styleNamedIn('the artist spits a freestyle rap'), null);
  assert.equal(styleNamedIn('a breaking battle in the plaza').key, 'breaking');
  assert.equal(styleNamedIn('a vogue battle on the runway').key, 'vogue');
});

test('moves are only ever taken from the chosen style', () => {
  const pop = styleByKey('popping');
  assert.deepEqual(movesFrom(pop, ['fresno', 'the sprinkler', 'Waving']).map((m) => m.name), ['Fresno', 'Waving']);
  assert.equal(movesFrom(pop, ['Bogle']).length, 3);
  assert.equal(styleForTempo(124).key, 'house');
  assert.equal(styleForTempo(140).key, 'trap_rap');
  assert.equal(styleForTempo(70).key, 'rnb_smooth');
});

test('the choreographer sees the whole library and must pick from it', () => {
  const b = danceStyleBrief({ bpm: 100 });
  assert.match(b, /Never invent moves/);
  assert.ok(b.includes(libraryText()));
  assert.match(libraryText(), /popping = Popping \(Fresno and Oakland/);
});

test('freestyle styles dance as a cypher; routines dance in unison', async () => {
  const pop = await danceStyleFor({ project: { id: 'p' }, song: { id: 's' }, scenePrompt: 'pop and lock under the bridge', read: async () => { throw new Error('not read'); } });
  assert.equal(pop.style, 'popping');
  assert.ok(isFreestyle('popping') && !isFreestyle('pop_choreo'));
  const free = beatDancePrompt({ bpm: 98, style: pop });
  assert.match(free, /freestyle to @audio1 like a cypher/);
  assert.match(free, /Fresno: side-to-side step/);
  const routine = beatDancePrompt({ bpm: 110, style: tempoStyle(122) && { ...tempoStyle(110), style: 'pop_choreo', moves: [] } });
  assert.match(routine, /dancers are trained and move as one/);
  assert.match(choreographyLines({ style: 'locking', moves: ['Points'] }), /each dancer freestyles|done cleanly in unison/);
  // No read available: real moves of the tempo's style, never generic dancing.
  const fallback = await danceStyleFor({ project: { id: 'p' }, song: { id: 's' }, bpm: 124, read: async () => null });
  assert.equal(fallback.style, 'house');
});
