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

test('lines over comms cut to the speaker at their own station and keep their lip sync', async () => {
  const { normalizeTreatment, planFromTreatment } = await import('../lib/maestro/treatment.js');
  const { partsPlan, studioVoicedEpisodePlan } = await import('../lib/maestro/studio-handoff.js');
  const t = normalizeTreatment({
    title: 'Comms test', genre: 'scifi', episode_minutes: 1,
    cast: [{ name: 'Kato Nsubuga', role: 'hero', appearance: 'locs' }, { name: 'Amara Sanyu', role: 'engineer', appearance: 'braids' }, { name: 'The Woman in White', role: 'assassin', appearance: 'silver hair' }],
    episode: { number: 1, title: 'One', scenes: [{ heading: 'EXT. ROOF, NIGHT', location: 'Roof', summary: 'x', purpose: 'hook', beats: [
      { kind: 'action', text: 'Kato stands on the roof.' },
      { kind: 'line', speaker: 'Amara Sanyu (over comms)', text: 'That train weighs two hundred tonnes.', emotion: 'worried' },
      { kind: 'line', speaker: 'The Woman in White', text: 'Subject Seven.', emotion: 'neutral' },
    ] }] },
  });
  assert.equal(t.episode.scenes[0].beats[1].speaker, 'Amara Sanyu');
  assert.equal(t.episode.scenes[0].beats[1].offscreen, true);
  const plan = planFromTreatment(t);
  assert.equal(plan.cast.find((c) => c.name === 'The Woman in White').short, 'Woman');
  const v = studioVoicedEpisodePlan(partsPlan(plan), 1);
  const comms = v.plan.scenes.find((s) => /over comms/.test(s.prompt));
  assert.ok(comms && /Amara Sanyu/.test(comms.prompt) && !/Kato/.test(comms.prompt));
  assert.ok(v.windows.find((w) => w.lipSync));
});

test('a name on a screen is not in the room, "he" is the last one named, title cards have nobody', async () => {
  const { normalizeTreatment, planFromTreatment } = await import('../lib/maestro/treatment.js');
  const { partsPlan, studioVoicedEpisodePlan } = await import('../lib/maestro/studio-handoff.js');
  const t = normalizeTreatment({
    title: 'Screen test', genre: 'scifi', episode_minutes: 1,
    cast: [{ name: 'Kato Nsubuga', role: 'hero', appearance: 'locs' }, { name: 'Dr. Damba Kiros', role: 'villain', appearance: 'grey beard' }],
    episode: { number: 1, title: 'One', scenes: [{ heading: 'INT. LAB, NIGHT', location: 'Lab', summary: 'x', purpose: 'hook', beats: [
      { kind: 'action', text: 'Damba stands before a machine.' },
      { kind: 'line', speaker: 'Dr. Damba Kiros', text: 'Perhaps liberation was the mistake.', emotion: 'smug' },
      { kind: 'action', text: 'He turns to a glowing surveillance image of Kato.' },
      { kind: 'line', speaker: 'Dr. Damba Kiros', text: 'Let us see what one man can carry.', emotion: 'smug' },
      { kind: 'action', text: 'Title card: RIFTWARD.' },
    ] }] },
  });
  const v = studioVoicedEpisodePlan(partsPlan(planFromTreatment(t)), 1);
  const text = v.plan.scenes.map((s) => s.prompt).join('\n');
  assert.ok(!/Kato Nsubuga listening/.test(text));
  assert.ok(/surveillance image of Kato\. On screen: Dr\. Damba Kiros\./.test(text));
  assert.ok(/Title card on black: RIFTWARD\.$/m.test(text) || !/RIFTWARD\. On screen/.test(text));
});

test('a new place is a cut: nobody from the last place is carried into the next shot', async () => {
  const { normalizeTreatment, planFromTreatment } = await import('../lib/maestro/treatment.js');
  const { partsPlan, studioVoicedEpisodePlan } = await import('../lib/maestro/studio-handoff.js');
  const { sceneRows } = await import('../lib/director/plan-rows.js');
  const t = normalizeTreatment({
    title: 'Cut test', genre: 'scifi', episode_minutes: 1,
    cast: [{ name: 'Kato Nsubuga', role: 'hero', appearance: 'locs' }, { name: 'Dr. Damba Kiros', role: 'villain', appearance: 'grey beard' }],
    episode: { number: 1, title: 'One', scenes: [
      { heading: 'EXT. PLATFORM, NIGHT', location: 'Platform', summary: 'a', purpose: 'hook', beats: [
        { kind: 'action', text: 'Kato lands on the platform.' },
        { kind: 'line', speaker: 'Kato Nsubuga', text: 'Not a superhero.', emotion: 'sarcastic' },
      ] },
      { heading: 'INT. LAB, NIGHT', location: 'Lab', summary: 'b', purpose: 'setup', beats: [
        { kind: 'action', text: 'Damba stands before a machine.' },
        { kind: 'line', speaker: 'Dr. Damba Kiros', text: 'Perhaps liberation was the mistake.', emotion: 'smug' },
      ] },
    ] },
  });
  const v = studioVoicedEpisodePlan(partsPlan(planFromTreatment(t)), 1);
  const flows = v.plan.scenes.map((s) => s.flow);
  assert.equal(flows[0], 'cut');
  const firstLab = v.plan.scenes.findIndex((s) => /Lab/.test(s.prompt));
  assert.ok(firstLab > 0);
  assert.equal(flows[firstLab], 'cut');
  assert.ok(flows.slice(1, firstLab).every((f) => f === 'continue'));
  const rows = sceneRows(v.plan, 'p', 'episode');
  assert.match(rows[firstLab].shot_direction, /"flow":"cut"/);
});
