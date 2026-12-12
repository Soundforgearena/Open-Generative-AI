import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  SERIES_CONTEXT_MAX_CHARS,
  SERIES_SCHEMA,
  characterCard,
  episodeCount,
  lockCharacters,
  mergeBibleUpdates,
  normalizeCharacter,
  normalizeSeriesEpisodeFields,
  normalizeSeriesPlan,
  seriesContextText,
  seriesEpisodeSchema,
} from '../lib/director/series.js';
import { addEpisode, createSeries, listSeries, loadSeriesForEpisode, saveEpisodePlan } from '../lib/series-store.js';
import { maxDirectorCredits, typicalDirectorCredits } from '../lib/billing/director-pricing.js';
import { normalizeDirectorPlan } from '../lib/director/plan-normalize.js';

const MAYA = { name: 'Maya Cole', role: 'night nurse', look: 'Black woman in her late 20s, slim, close-cropped natural hair, small scar over left eyebrow', outfit: 'navy scrubs and a grey cardigan', voice: 'a low, calm alto with a soft Atlanta accent', personality: 'guarded', relationships: 'daughter of Victor' };
const VICTOR = { name: 'Victor Hale', role: 'billionaire patient', look: 'white man in his 60s, silver swept-back hair, gaunt', outfit: 'cream silk pyjamas', voice: 'a dry, rasping baritone', personality: 'charming liar', relationships: 'Maya\'s absent father' };

function rawSeries(n = 3) {
  return {
    title: 'Night Shift Inheritance',
    logline: 'A nurse discovers her patient is the father who left her.',
    tone: 'tense, glossy melodrama',
    characters: [MAYA, VICTOR, { ...MAYA, look: 'duplicate should be dropped' }],
    locations: [{ name: 'Hale penthouse', look: 'glass tower penthouse at night, amber lamps' }],
    plot_threads: [{ name: 'The will', setup: 'Victor is rewriting his will', payoff_episode: n }],
    episodes: Array.from({ length: n + 2 }, (_, i) => ({ number: n + 2 - i, title: `T${n + 2 - i}`, logline: `L${n + 2 - i}`, summary: `S${n + 2 - i}`, threads: ['The will'], cliffhanger: `C${n + 2 - i}` })),
  };
}

test('episode count stays within 2..12, default 6', () => {
  assert.equal(episodeCount(undefined), 6);
  assert.equal(episodeCount(1), 2);
  assert.equal(episodeCount(40), 12);
  assert.equal(episodeCount('8'), 8);
});

test('a series plan is cleaned: episodes in order, renumbered, capped; cast deduplicated', () => {
  const plan = normalizeSeriesPlan(rawSeries(3), { episodes: 3 });
  assert.deepEqual(plan.episodes.map((e) => e.number), [1, 2, 3]);
  assert.deepEqual(plan.episodes.map((e) => e.title), ['T1', 'T2', 'T3']);
  assert.equal(plan.bible.characters.length, 2);
  assert.equal(plan.bible.characters[0].look, MAYA.look);
  assert.equal(plan.bible.plot_threads[0].status, 'opened');
  assert.equal(normalizeSeriesPlan({ episodes: [] }), null);
  assert.equal(normalizeSeriesPlan(null), null);
});

test('the series schema is strict and the episode schema adds the series fields', () => {
  assert.equal(SERIES_SCHEMA.additionalProperties, false);
  const base = { type: 'object', additionalProperties: false, properties: { scenes: { type: 'array' } }, required: ['scenes'] };
  const s = seriesEpisodeSchema(base);
  for (const k of ['recap', 'episode_summary', 'new_characters', 'thread_updates']) {
    assert.ok(s.properties[k], k);
    assert.ok(s.required.includes(k), k);
  }
  assert.ok(s.required.includes('scenes'));
});

test('plain-string characters from a single episode become cards', () => {
  assert.deepEqual(normalizeCharacter('Maya: Black woman, late 20s').name, 'Maya');
  assert.equal(normalizeCharacter('Maya: Black woman, late 20s').look, 'Black woman, late 20s');
  assert.equal(normalizeCharacter('Rex — tall man in a leather coat').name, 'Rex');
  assert.equal(normalizeCharacter(''), null);
});

test('every shot showing a character gets their exact look and outfit; speaking shots get their voice', () => {
  const plan = {
    characters: ['Maya: nurse', 'A doorman: old man in a cap'],
    scenes: [
      { prompt: 'Close-up: Maya checks the IV drip, eyes narrowing.', dialogue: 'You knew my mother.', shot_direction: '' },
      { prompt: 'Wide: the penthouse at night, rain on the glass.', dialogue: '', shot_direction: '' },
      { prompt: `Medium: ${characterCard(VICTOR)}, smiling in bed.`, dialogue: '', shot_direction: '' },
      { prompt: 'Over the shoulder of Mayan statue.', dialogue: '', shot_direction: '' },
    ],
  };
  const locked = lockCharacters(plan, { characters: [MAYA, VICTOR] });
  assert.ok(locked.scenes[0].prompt.includes(MAYA.look));
  assert.ok(locked.scenes[0].prompt.includes(MAYA.outfit));
  assert.ok(locked.scenes[0].prompt.includes(`Maya Cole speaks in ${MAYA.voice}`));
  assert.equal(locked.scenes[1].prompt, plan.scenes[1].prompt);
  // Already described: not repeated.
  assert.equal(locked.scenes[2].prompt.split(VICTOR.look).length, 2);
  // "Mayan" is not Maya.
  assert.equal(locked.scenes[3].prompt, plan.scenes[3].prompt);
  assert.ok(locked.characters.includes(characterCard(MAYA)));
  assert.ok(locked.characters.some((c) => c.startsWith('A doorman')));
  assert.ok(!locked.characters.includes('Maya: nurse'));
});

test('bible updates add new people and move threads, but never change a locked look', () => {
  const bible = normalizeSeriesPlan(rawSeries(3)).bible;
  const merged = mergeBibleUpdates(bible, {
    new_characters: [{ ...MAYA, look: 'someone else entirely' }, { name: 'Dr. Reyes', look: 'Latina woman in her 40s', outfit: 'white coat', voice: 'brisk', role: '', personality: '', relationships: '' }],
    thread_updates: [{ name: 'the will', status: 'advanced', note: 'Maya sees her name in it' }, { name: 'Missing pills', status: 'opened', note: 'Pills are disappearing' }],
  }, 2);
  assert.equal(merged.characters.find((c) => c.name === 'Maya Cole').look, MAYA.look);
  assert.ok(merged.characters.some((c) => c.name === 'Dr. Reyes'));
  const will = merged.plot_threads.find((t) => t.name === 'The will');
  assert.equal(will.status, 'advanced');
  assert.deepEqual(will.notes, ['Ep 2: Maya sees her name in it']);
  assert.ok(merged.plot_threads.some((t) => t.name === 'Missing pills'));
});

test('the episode context carries cast, threads, the story so far and what comes next, within budget', () => {
  const plan = normalizeSeriesPlan(rawSeries(4), { episodes: 4 });
  const episodes = plan.episodes.map((e) => ({ ...e, planned_summary: e.number === 1 ? 'Maya takes the job and finds the photo.' : '' }));
  const ctx = seriesContextText({ title: plan.title, logline: plan.logline, bible: plan.bible, episodes, episodeNumber: 2 });
  assert.match(ctx, /episode 2 of 4/);
  assert.ok(ctx.includes(MAYA.look) && ctx.includes(MAYA.voice) && ctx.includes(VICTOR.relationships));
  assert.match(ctx, /Episode 1 "T1": Maya takes the job and finds the photo\. Ends on: C1/);
  assert.match(ctx, /THIS EPISODE IN THE SERIES OUTLINE: "T2": S2/);
  assert.match(ctx, /COMING UP[\s\S]*Episode 3: L3/);
  assert.match(ctx, /The will \[opened, pays off in episode 4\]/);
  const first = seriesContextText({ title: 't', bible: plan.bible, episodes, episodeNumber: 1 });
  assert.match(first, /This is the first episode/);
  const huge = seriesContextText({ title: 't', bible: plan.bible, episodes: Array.from({ length: 12 }, (_, i) => ({ number: i + 1, title: 'x', summary: 'y'.repeat(1200), cliffhanger: 'z'.repeat(400) })), episodeNumber: 12 });
  assert.ok(huge.length <= SERIES_CONTEXT_MAX_CHARS);
});

test('series fields on an episode plan are cleaned', () => {
  const p = normalizeSeriesEpisodeFields({ recap: '  x  ', thread_updates: [{ name: 'a', status: 'bogus' }, { status: 'opened' }], new_characters: ['Ana: tall'] });
  assert.equal(p.recap, 'x');
  assert.deepEqual(p.thread_updates, [{ name: 'a', status: 'advanced', note: '' }]);
  assert.equal(p.new_characters[0].name, 'Ana');
});

test('series Director calls are priced up front and stay small', () => {
  for (const kind of ['series', 'series_episode']) {
    const max = maxDirectorCredits(kind, 'gpt-6.2-sol');
    assert.ok(max > maxDirectorCredits('assist', 'gpt-6.2-sol'), kind);
    assert.ok(max <= 50, `${kind} max ${max}`);
    assert.ok(typicalDirectorCredits(kind, 'gpt-6.2-sol') < max, kind);
  }
});

// In-memory stand-in for the Supabase REST helpers.
function fakeDb() {
  const tables = { projects: [], scenes: [], project_assets: [] };
  let n = 0;
  const get = (row, path) => path.split('->').reduce((v, k) => (v == null ? v : v[k.replace(/^>/, '')]), row);
  const matches = (row, filters) => Object.entries(filters).every(([key, cond]) => {
    if (['order', 'limit', 'select'].includes(key)) return true;
    const value = key.includes('->') ? get(row, key.replace('->>', '->')) : row[key];
    if (cond === 'not.is.null') return value != null;
    return String(value) === String(cond).replace(/^eq\./, '');
  });
  return {
    tables,
    async selectRows(table, filters) { return tables[table].filter((r) => matches(r, filters)).slice(0, filters.limit || 1000).map((r) => structuredClone(r)); },
    async selectOne(table, filters) { return (await this.selectRows(table, filters))[0] || null; },
    async insertRows(table, payload) {
      const rows = (Array.isArray(payload) ? payload : [payload]).map((r) => ({ id: `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`, updated_at: new Date(2026, 0, 1, 0, 0, n).toISOString(), ...structuredClone(r) }));
      tables[table].push(...rows);
      return { ok: true, data: rows };
    },
    async updateRows(table, filters, patch) {
      const rows = tables[table].filter((r) => matches(r, filters));
      rows.forEach((r) => Object.assign(r, structuredClone(patch), { updated_at: new Date(2026, 0, 2, 0, 0, ++n).toISOString() }));
      return { ok: true, data: rows };
    },
  };
}

const USER = 'user-1';

test('a planned series is saved as one draft episode per outlined episode, sharing one bible', async () => {
  const db = fakeDb();
  const result = await createSeries(db, USER, rawSeries(3), { style: 'Cinematic', aspect_ratio: '9:16', duration: 60, video_tier: 'budget' });
  assert.equal(result.episodes.length, 5); // no episode cap on save beyond the 12 max
  const rows = db.tables.projects;
  assert.ok(rows.every((r) => r.visual_identity.series.id === result.series_id && r.status === 'draft' && r.lane === 'episode'));
  assert.deepEqual(rows.map((r) => r.visual_identity.series.episode_number), [1, 2, 3, 4, 5]);
  assert.equal(rows[0].visual_identity.video_tier, 'budget');
  assert.equal(rows[0].director_plan.series.bible.characters[0].name, 'Maya Cole');
  const [listed] = await listSeries(db, USER);
  assert.equal(listed.title, 'Night Shift Inheritance');
  assert.equal(listed.episodes.length, 5);
  assert.deepEqual(await listSeries(db, 'someone-else'), []);
});

test('saving an episode plan writes its scenes and shares bible changes with every episode', async () => {
  const db = fakeDb();
  const { episodes } = await createSeries(db, USER, rawSeries(3), {});
  const ep2 = episodes[1].project_id;
  const loaded = await loadSeriesForEpisode(db, USER, ep2);
  assert.equal(loaded.episodeNumber, 2);
  assert.equal(await loadSeriesForEpisode(db, 'someone-else', ep2), null);

  const plan = normalizeSeriesEpisodeFields(normalizeDirectorPlan({
    creative_title: 'T2',
    scenes: [{ title: 'Hook', prompt: 'Maya opens the drawer.', duration_seconds: 5, dialogue: 'Who are you?' }],
    characters: ['Maya Cole: x'],
    recap: 'Maya found a photo.',
    episode_summary: 'Maya confronts Victor.',
    new_characters: [{ name: 'Dr. Reyes', look: 'Latina woman in her 40s' }],
    thread_updates: [{ name: 'The will', status: 'advanced', note: 'Maya sees it' }],
  }));
  const saved = await saveEpisodePlan(db, USER, ep2, plan);
  assert.ok(!saved.error, saved.error);
  assert.equal(db.tables.scenes.length, 1);
  assert.equal(db.tables.scenes[0].project_id, ep2);
  for (const p of db.tables.projects) assert.ok(p.director_plan.series.bible.characters.some((c) => c.name === 'Dr. Reyes'), p.id);
  const series = (await listSeries(db, USER))[0];
  assert.equal(series.episodes[1].planned_summary, 'Maya confronts Victor.');
  assert.equal(series.episodes[1].scene_count, 1);
  // Planned once: a second save does not stack scenes.
  assert.equal((await saveEpisodePlan(db, USER, ep2, plan)).status, 409);
});

test('an existing single episode can become episode 1 of a series, and episodes can be added', async () => {
  const db = fakeDb();
  const [solo] = (await db.insertRows('projects', { owner_id: USER, lane: 'episode', title: 'Blood Moon', logline: 'A hunter returns.', visual_identity: { aspect_ratio: '9:16', video_tier: 'standard' }, director_plan: { characters: ['Rex: tall man in a leather coat'], scenes: [{ prompt: 'x' }] } })).data;
  const started = await addEpisode(db, USER, { projectId: solo.id });
  assert.ok(!started.error, started.error);
  assert.equal(started.number, 2);
  const series = (await listSeries(db, USER))[0];
  assert.equal(series.episodes.length, 2);
  assert.equal(series.bible.characters[0].name, 'Rex');
  assert.equal(series.episodes[0].project_id, solo.id);
  const third = await addEpisode(db, USER, { seriesId: series.id });
  assert.equal(third.number, 3);
  assert.ok((await addEpisode(db, 'someone-else', { seriesId: series.id })).error);
});

test('the Director route plans series and series episodes through the paid, priced path', async () => {
  const src = await readFile(new URL('../app/api/director/route.js', import.meta.url), 'utf8');
  assert.match(src, /body\.mode === 'series'\) return await once\(\(\) => charge\('series'/);
  assert.match(src, /charge\(kind, idempotencyKey/);
  assert.match(src, /lockCharacters\(plan, mergeBibleUpdates\(series\.bible/);
  assert.match(src, /series: price\('series'\)/);
  // The series is loaded before anything is reserved.
  assert.ok(src.indexOf('loadSeriesForEpisode({') < src.indexOf("const kind = series ? 'series_episode' : 'plan'"));
});
