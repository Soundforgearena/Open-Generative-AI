import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeTreatment, normalizeTreatment, planFromTreatment, shortName, treatmentPrompt } from '../lib/maestro/treatment.js';
import { partsPlan, studioSeriesPlan, studioVoicedEpisodePlan } from '../lib/maestro/studio-handoff.js';

const member = (name, extra = {}) => ({ name, alias: '', role: 'character', age: '', personality: '', goal: '', flaw: '', powers: '', weakness: '', appearance: '', costume: '', voice: '', relationships: '', continuity: '', look: {}, ...extra });
const raw = (beats) => ({
  title: 'Riftward', tagline: 'Every power comes with a price.', logline: 'An engineer fused with kinetic tech protects his city.', genre: 'scifi', genre_words: 'Afro-futurism', setting: 'Namaru, 2186', rating: '14+', tone: 'epic', music: 'percussion', episode_minutes: 13,
  cast: [member('Kato Nsubuga', { alias: 'Riftward', appearance: 'long dark locs, short beard', costume: 'steel armour with gold trim', powers: 'absorbs kinetic energy' }), member('Dr. Damba Kiros'), member('Amara Sanyu', { look: { presents: 'feminine' } })],
  locations: [{ name: 'Namaru Metropolis', description: 'futuristic city at night' }],
  season: [{ number: 1, title: 'When the City Stopped', story: 'Riftward meets the Stillmaker.' }],
  episode: { number: 1, title: 'When the City Stopped', logline: '', scenes: [{ heading: 'EXT. NAMARU METROPOLIS - NIGHT', location: 'Namaru Metropolis', time_of_day: 'night', summary: 'A train falls.', purpose: 'hook', beats }] },
  continuity_rules: ['Kato\u2019s armour flashes red near capacity.'],
});

test('treatment: pasted image links are dropped before sending', () => {
  const out = treatmentPrompt('Kato [GIRL Art](https://images.openai.com/x?purpose=inline) fights. [turion.ai](https://turion.ai/a) https://x.y/z');
  assert.doesNotMatch(out, /https?:|images\.openai/);
  assert.match(out, /Kato\s+fights/);
  assert.equal(looksLikeTreatment('short idea'), false);
});

test('treatment: titles are skipped in short names', () => {
  assert.equal(shortName('Dr. Damba Kiros'), 'Damba');
  assert.equal(shortName('Commander Okello'), 'Okello');
});

test('treatment: lines and action keep the written order and words', () => {
  const t = normalizeTreatment(raw([
    { kind: 'action', speaker: '', text: 'Thunder rolls across the mountains.', emotion: 'neutral' },
    { kind: 'line', speaker: 'AMARA', text: 'Kato, that train weighs two hundred tonnes.', emotion: 'worried' },
    { kind: 'line', speaker: 'Kato', text: 'Wonderful.', emotion: 'sarcastic' },
    { kind: 'line', speaker: 'GIRL', text: 'Are you a superhero?', emotion: 'happy' },
  ]));
  const plan = planFromTreatment(t);
  const sc = plan.episodes[0].scenes[0];
  assert.deepEqual(sc.sequence.map((x) => x.kind), ['action', 'line', 'line', 'action']);
  assert.equal(sc.lines[0].text, 'Kato, that train weighs two hundred tonnes.');
  assert.equal(sc.lines[0].speaker, 'amara');
  assert.match(sc.sequence[3].text, /GIRL: "Are you a superhero\?"/);
  const card = studioSeriesPlan(plan).characters[0];
  assert.match(card.look, /long dark locs/);
  assert.match(card.look, /absorbs kinetic energy/);
  assert.equal(card.outfit, 'steel armour with gold trim');
  assert.match(studioSeriesPlan(plan).plot_threads.map((p) => p.name).join(' '), /Continuity/);
});

test('treatment: a long episode is made in parts without losing a line', () => {
  const beats = [];
  for (let i = 0; i < 38; i += 1) {
    beats.push({ kind: 'action', speaker: '', text: `Kato smashes drone ${i} into a wall as energy erupts across the street.`, emotion: 'neutral' });
    beats.push({ kind: 'line', speaker: i % 2 ? 'Kato' : 'Amara', text: `Line ${i}: keep moving, we are nearly there!`, emotion: 'determined' });
  }
  const plan = planFromTreatment(normalizeTreatment(raw(beats)));
  const parts = partsPlan(plan);
  assert.ok(parts.episodes.length > 1);
  let kept = 0;
  for (const e of parts.episodes) {
    const v = studioVoicedEpisodePlan(parts, e.number);
    assert.ok(v.plan.scenes.length <= 12);
    assert.equal(v.dropped, 0);
    kept += v.windows.reduce((a, w) => a + w.lineIds.length, 0);
  }
  assert.equal(kept, 38);
  assert.match(parts.episodes[1].title, /part 2/);
});

test('treatment: plans that fit are left as they are', () => {
  const plan = planFromTreatment(normalizeTreatment(raw([{ kind: 'line', speaker: 'Kato', text: 'Hello.', emotion: 'neutral' }])));
  assert.equal(partsPlan(plan), plan);
});
