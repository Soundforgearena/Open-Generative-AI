import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { characterSvg, createCharacterAsset, generateRig, normalizeRig, rigHash } from '../lib/maestro/characters.js';
import { compileShot, mouthAt, sampleShot, estimateLineSeconds } from '../lib/maestro/toon/timeline.js';
import { frameSvg } from '../lib/maestro/toon/frame.js';
import { matchLocationKit } from '../lib/maestro/toon/locations.js';
import { leadGender, planProduction, premiseObject, reviewPlan, toDirectorBrief } from '../lib/maestro/showrunner.js';
import { emptyMemory, levelFor, recordEvent, createMemoryStore, normalizeMemory } from '../lib/maestro/skill-memory.js';
import { allLessons, gradeLesson, academyProgress } from '../lib/maestro/academy.js';
import { checkSpend, creditsForNewItem, quoteProduction } from '../lib/maestro/pricing.js';
import { NET_CENTS_PER_CREDIT } from '../lib/billing/director-pricing.js';
import { buildBible, bibleSheetSvg, verifyContinuity } from '../lib/maestro/production-bible.js';
import { decodeWav, encodeWav, envelope, mixDown, scoreBed, toonVoice, SAMPLE_RATE } from '../lib/maestro/zero/audio.js';

const PREMISE = 'A bike courier discovers the package she is delivering is a talking robot cat that someone wants back.';
const CAST = [{ name: 'Juno Park', role: 'bike courier' }, { name: 'Otis Bell', role: 'best friend' }, { name: 'Mara Quinn', role: 'the landlord' }];

// ------------------------------------------------------------ characters

test('rigs normalise unsafe input and hash only what changes the look', () => {
  const rig = normalizeRig({ name: 'X'.repeat(200), skin: 'javascript:alert(1)', hair: { style: 'mohawk' }, build: { height: 9 } });
  assert.equal(rig.name.length, 60);
  assert.equal(rig.skin, '#d29a6c');
  assert.equal(rig.hair.style, 'short');
  assert.equal(rig.build.height, 1.25);
  assert.equal(rigHash({ ...rig, goal: 'anything' }), rigHash(rig), 'story fields do not change the look hash');
  assert.notEqual(rigHash({ ...rig, skin: '#4a2a1a' }), rigHash(rig));
});

test('character assets keep their version until the look changes', () => {
  const a1 = createCharacterAsset({ rig: { name: 'Juno', skin: '#8d5a3b' } });
  const a2 = createCharacterAsset({ rig: { name: 'Juno', skin: '#8d5a3b' } }, a1);
  const a3 = createCharacterAsset({ rig: { name: 'Juno', skin: '#f6d3b3' } }, a2);
  assert.equal(a1.version, 1);
  assert.equal(a2.version, 1);
  assert.equal(a3.version, 2);
  assert.equal(a3.asset_id, a1.asset_id);
});

test('generated rigs are deterministic and drawing escapes nothing unsafe', () => {
  assert.deepEqual(generateRig({ name: 'Juno', role: 'courier', seed: 's' }), generateRig({ name: 'Juno', role: 'courier', seed: 's' }));
  const svg = characterSvg({ name: '<script>' }, { pose: 'wave', expression: 'happy', mouth: { shape: 'A', open: 1 } });
  assert.ok(svg.startsWith('<g '));
  assert.ok(!svg.includes('<script>'));
});

// ------------------------------------------------------------ toon timeline

test('lines play in order with gaps, and the shot stretches to fit them', () => {
  const c = compileShot({ id: 'sh', duration: 1, blocking: [{ id: 'a', from: 'left' }, { id: 'b', from: 'right' }], lines: [{ speaker: 'a', text: 'One two three four' }, { speaker: 'b', text: 'Five six' }] });
  assert.ok(c.lines[1].start > c.lines[0].end);
  assert.ok(c.duration > c.lines[1].end);
  assert.equal(c.lines[0].id, 'sh_l1');
});

test('recorded voice sets line length and drives the mouth', () => {
  const env = Array.from({ length: 120 }, (_, i) => (i < 60 ? 0.9 : 0));
  const c = compileShot({ id: 'sh', blocking: [{ id: 'a' }], lines: [{ id: 'L1', speaker: 'a', text: 'Hello there' }] }, { voice: { L1: { duration: 1.2, envelope: env } } });
  assert.equal(Math.round((c.lines[0].end - c.lines[0].start) * 10) / 10, 1.2);
  const open = mouthAt(c.lines[0], c.lines[0].start + 0.2);
  const closed = mouthAt(c.lines[0], c.lines[0].start + 0.9);
  assert.ok(open.open > 0.5);
  assert.ok(closed.open <= 0.06);
  const s = sampleShot(c, c.lines[0].start + 0.2);
  assert.equal(s.actors[0].speaking, true);
  assert.equal(s.subtitle.text, 'Hello there');
});

test('walking actors move between marks and face where they go', () => {
  const c = compileShot({ id: 'w', duration: 5, blocking: [{ id: 'a', from: 'off_left', to: 'left' }] });
  const mid = sampleShot(c, 1.5);
  assert.equal(mid.actors[0].pose, 'walk');
  assert.equal(mid.actors[0].facing, 1);
  assert.equal(sampleShot(c, 4.9).actors[0].x, -220);
});

test('frames render the same SVG for the same time (preview == render)', () => {
  const c = compileShot({ id: 'f', location: 'cafe', framing: 'two', blocking: [{ id: 'a', from: 'left' }, { id: 'b', from: 'right' }], lines: [{ speaker: 'a', text: 'Same frame?' }] });
  const a = frameSvg(sampleShot(c, 0.8), { rigs: {}, names: { a: 'A' } });
  const b = frameSvg(sampleShot(c, 0.8), { rigs: {}, names: { a: 'A' } });
  assert.equal(a, b);
  assert.ok(a.includes('Same frame?'));
  assert.equal(matchLocationKit('a rainy downtown street'), 'city_night');
});

// ------------------------------------------------------------ showrunner

test('the Showrunner plans deterministically, uses the given cast and grades itself', () => {
  const p1 = planProduction({ premise: PREMISE, cast: CAST, episodes: 2, episodeSeconds: 75 });
  const p2 = planProduction({ premise: PREMISE, cast: CAST, episodes: 2, episodeSeconds: 75 });
  assert.deepEqual(p1, p2);
  assert.deepEqual(p1.cast.map((c) => c.name), CAST.map((c) => c.name));
  assert.equal(p1.episodes.length, 2);
  assert.equal(p1.episodes[0].scenes.at(-1).purpose, 'cliffhanger');
  assert.equal(p1.episodes[1].scenes.at(-1).purpose, 'finale');
  assert.ok(p1.review.score >= 90, `review score ${p1.review.score}`);
  for (const ep of p1.episodes) for (const sc of ep.scenes) assert.equal(sc.shots[0].framing, 'wide');
  assert.match(toDirectorBrief(p1), /SHOWRUNNER BRIEF/);
});

test('premise reading: story object and the hero pronoun', () => {
  assert.equal(premiseObject('A chef steals the golden spoon.'), 'golden spoon');
  assert.equal(leadGender(PREMISE), 'f');
  assert.equal(leadGender('A pilot loses his map.'), 'm');
});

test('runtime tracks the target length', () => {
  for (const seconds of [30, 45, 75, 120]) {
    const p = planProduction({ premise: PREMISE, episodeSeconds: seconds });
    const runtime = reviewPlan(p).checks.find((c) => c.id === 'runtime');
    assert.ok(p.episodes[0].estimated_seconds > seconds * 0.5, `${seconds}s target planned ${p.episodes[0].estimated_seconds}s`);
    assert.ok(runtime.passed, runtime.note);
  }
});

test('skill memory changes the next plan', () => {
  let m = emptyMemory();
  for (let i = 0; i < 4; i += 1) m = recordEvent(m, { type: 'pacing_feedback', data: { direction: 1 } });
  for (let i = 0; i < 4; i += 1) m = recordEvent(m, { type: 'camera_feedback', data: { direction: 1 } });
  assert.ok(m.prefs.pacing > 0.5);
  const base = planProduction({ premise: PREMISE, cast: CAST });
  const tuned = planProduction({ premise: PREMISE, cast: CAST }, { memory: m });
  const est = (p) => p.episodes[0].scenes[0].shots[0];
  assert.ok(est(tuned).duration <= est(base).duration);
  assert.equal(est(tuned).move, 'pan');
});

// ------------------------------------------------------------ memory + academy

test('memory: lessons give XP once, levels climb, junk is ignored', () => {
  let m = recordEvent(null, { type: 'lesson_completed', data: { lesson: 'logline', score: 90, xp: 40 } });
  m = recordEvent(m, { type: 'lesson_completed', data: { lesson: 'logline', score: 100, xp: 40 } });
  assert.equal(m.xp, 40);
  assert.equal(m.lessons.logline.attempts, 2);
  assert.equal(levelFor(260).title, 'Story Editor');
  assert.deepEqual(recordEvent(m, { type: 'drop_tables' }).xp, 40);
  assert.equal(normalizeMemory({ prefs: { pacing: 50 } }).prefs.pacing, 1);
});

test('memory store round-trips per user', async () => {
  const store = createMemoryStore();
  await store.record('u1', { type: 'plan_accepted' });
  assert.equal((await store.load('u1')).stats.plans_accepted, 1);
  assert.equal((await store.load('u2')).stats.plans_accepted, 0);
});

test('every Academy lesson grades a real plan', () => {
  const plan = planProduction({ premise: PREMISE, cast: CAST, episodes: 2, episodeSeconds: 75 });
  for (const l of allLessons()) {
    const r = gradeLesson(l.id, { plan });
    assert.ok(r.score >= 0 && r.score <= 100, l.id);
    assert.ok(r.feedback.length > 0, l.id);
  }
  assert.equal(gradeLesson('zero-budget', { plan }).passed, true);
  assert.equal(academyProgress(emptyMemory()).completed, 0);
});

// ------------------------------------------------------------ pricing

test('CINEX ZERO is free and never includes paid cloud items', () => {
  const plan = planProduction({ premise: PREMISE });
  const q = quoteProduction(plan, { mode: 'zero', options: { existingItems: [{ label: 'AI video shot', credits: 119 }] } });
  assert.equal(q.total_credits, 0);
  assert.equal(q.external_cost_cents, 0);
  assert.ok(q.lines.every((l) => l.credits === 0));
  assert.ok(q.warnings.some((w) => w.includes('AI video shot')));
  assert.equal(q.status, 'proposal');
});

test('cloud items are never priced below cost and existing prices pass through unchanged', () => {
  for (const cost of [0.4, 3, 17.5, 250]) {
    for (const margin of [0, 3000, 6750]) {
      const credits = creditsForNewItem(cost, margin);
      assert.ok(credits * NET_CENTS_PER_CREDIT >= cost - 1e-9, `${cost}c at ${margin}bps -> ${credits}`);
    }
  }
  const plan = planProduction({ premise: PREMISE });
  const q = quoteProduction(plan, { mode: 'cloud', options: { existingItems: [{ label: 'Standard video 5s', credits: 119 }] } });
  assert.equal(q.lines.find((l) => l.basis === 'existing-price').credits, 119);
  assert.ok(q.total_credits > 119);
  const cheaper = quoteProduction(plan, { mode: 'cloud', config: { marginBps: { cloud: 0 } } });
  const pricier = quoteProduction(plan, { mode: 'cloud', config: { marginBps: { cloud: 8000 } } });
  assert.ok(pricier.total_credits >= cheaper.total_credits);
});

test('spend safeguards: caps, balance and confirmation', () => {
  assert.equal(checkSpend({ quoteCredits: 0 }).allowed, true);
  assert.equal(checkSpend({ quoteCredits: 100, balanceCredits: 50 }).allowed, false);
  assert.equal(checkSpend({ quoteCredits: 3000, balanceCredits: 99999 }).allowed, false);
  assert.equal(checkSpend({ quoteCredits: 100, balanceCredits: 999, spentTodayCredits: 5950 }).allowed, false);
  const big = checkSpend({ quoteCredits: 200, balanceCredits: 999 });
  assert.equal(big.needsConfirmation, true);
  assert.equal(big.allowed, false);
  assert.equal(checkSpend({ quoteCredits: 200, balanceCredits: 999, confirmed: true }).allowed, true);
});

// ------------------------------------------------------------ bible

test('the Production Bible locks looks and catches drift', () => {
  const plan = planProduction({ premise: PREMISE, cast: CAST });
  const bible = buildBible(plan);
  assert.deepEqual(verifyContinuity(bible, plan), []);
  const drifted = structuredClone(plan);
  drifted.cast[0].rig.hair.color = '#ff00ff';
  assert.equal(verifyContinuity(bible, drifted)[0].type, 'look_changed');
  drifted.episodes[0].scenes[0].shots[0].blocking.push({ id: 'stranger', from: 'center' });
  assert.ok(verifyContinuity(bible, drifted).some((i) => i.type === 'unknown_character'));
  assert.ok(bibleSheetSvg(bible).includes('Production Bible'));
});

// ------------------------------------------------------------ audio

test('WAV round trip, voice envelope and ducked mix stay in range', () => {
  const v = toonVoice('Is this the part where we run?', { pitch: 60 });
  assert.ok(v.length > SAMPLE_RATE * 0.5);
  const back = decodeWav(encodeWav(v));
  assert.equal(back.sampleRate, SAMPLE_RATE);
  assert.equal(back.samples.length, v.length);
  const env = envelope(v);
  assert.ok(Math.max(...env) <= 1 && Math.max(...env) > 0.5);
  const mix = mixDown(3, [{ at: 0, samples: scoreBed(3, 'happy') }], [{ at: 0.5, samples: v }]);
  assert.equal(mix.length, 3 * SAMPLE_RATE);
  assert.ok(mix.every((s) => Math.abs(s) <= 0.9));
});

// ------------------------------------------------------------ end to end

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
test('CINEX ZERO renders a real MP4 locally with zero external calls', { skip: !hasFfmpeg && 'ffmpeg not installed', timeout: 180000 }, async () => {
  const sharp = (await import('sharp')).default;
  const { renderEpisode } = await import('../lib/maestro/zero/render.js');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cinex-zero-'));
  try {
    const plan = planProduction({ premise: PREMISE, cast: CAST, episodeSeconds: 30 });
    const m = await renderEpisode(plan, { outDir: dir, width: 320, height: 180, fps: 8, sharp });
    assert.equal(m.external_api_calls, 0);
    assert.equal(m.credits_charged, 0);
    assert.ok((await stat(path.join(dir, m.output.video))).size > 10000);
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(dir, m.output.video)], { encoding: 'utf8' });
    assert.ok(Math.abs(Number(probe.stdout) - m.output.seconds) < 0.6, `duration ${probe.stdout} vs ${m.output.seconds}`);
    const manifest = JSON.parse(await readFile(path.join(dir, 'episode-1.manifest.json'), 'utf8'));
    assert.deepEqual(manifest.continuity_issues, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------ cloud dialogue (AI Director)

test('AI Director dialogue: input, normalisation and merge keep the plan safe', async () => {
  const { maestroDialogueInput, normalizeMaestroDialogue, applyDirectorDialogue, MAX_LINE_CHARS } = await import('../lib/maestro/director-dialogue.js');
  const plan = planProduction({ premise: PREMISE, cast: CAST, episodes: 2, episodeSeconds: 75 });
  const input = maestroDialogueInput(plan, 2);
  assert.equal(input.episode.number, 2);
  assert.ok(input.avoid_lines.length > 0, 'earlier episode lines are sent so they are not repeated');
  assert.equal(maestroDialogueInput(plan, 9), null);
  const sc = plan.episodes[1].scenes[0];
  const [a, b] = sc.characters;
  const raw = {
    scenes: [
      { id: sc.id, lines: [
        { speaker: a, text: 'Brand new opener?', expression: 'surprised', pose: 'shrug' },
        { speaker: 'intruder', text: 'I am not in this scene.', expression: 'happy', pose: 'talk' },
        { speaker: b, text: 'x'.repeat(500), expression: 'bogus', pose: 'walk' },
      ] },
      { id: 'not-a-scene', lines: [{ speaker: a, text: 'Ignored' }, { speaker: b, text: 'Ignored' }] },
    ],
  };
  const n = normalizeMaestroDialogue(raw, plan, 2);
  assert.deepEqual(Object.keys(n.scenes), [sc.id]);
  assert.equal(n.scenes[sc.id].length, 2);
  assert.equal(n.scenes[sc.id][1].text.length, MAX_LINE_CHARS);
  assert.equal(n.scenes[sc.id][1].expression, 'neutral');
  assert.equal(n.scenes[sc.id][1].pose, 'talk');
  assert.equal(normalizeMaestroDialogue({ scenes: 'nope' }, plan, 2), null);
  const next = applyDirectorDialogue(plan, n);
  const merged = next.episodes[1].scenes[0];
  assert.equal(merged.lines[0].text, 'Brand new opener?');
  assert.equal(merged.dialogue_source, 'ai-director');
  assert.ok(merged.shots.some((s) => s.lines.some((l) => l.text === 'Brand new opener?')));
  assert.equal(merged.shots[0].framing, 'wide');
  assert.notDeepEqual(plan.episodes[1].scenes[0].lines, merged.lines, 'original plan is not mutated');
  const { buildBible, verifyContinuity } = await import('../lib/maestro/production-bible.js');
  assert.deepEqual(verifyContinuity(buildBible(next), next), []);
});

test('the maestro_dialogue Director price keeps the platform margin', async () => {
  const { DIRECTOR_TOKEN_BUDGET, DIRECTOR_MARGIN_BPS, maxDirectorCredits, tokenCostCents, typicalDirectorCredits } = await import('../lib/billing/director-pricing.js');
  const b = DIRECTOR_TOKEN_BUDGET.maestro_dialogue;
  assert.ok(b);
  for (const model of ['gpt-6.2-sol', 'gpt-6.1-terra', 'unknown-model']) {
    const worst = tokenCostCents(model, { inputTokens: b.input, outputTokens: b.output });
    const max = maxDirectorCredits('maestro_dialogue', model);
    assert.ok(max * NET_CENTS_PER_CREDIT * (1 - DIRECTOR_MARGIN_BPS / 10000) >= worst - 1e-6, model);
    assert.ok(typicalDirectorCredits('maestro_dialogue', model) <= max);
  }
});
