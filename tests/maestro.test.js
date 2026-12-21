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

// ------------------------------------------------------------ professional characters (v2)

test('rig v2 fields are clamped, enums enforced, and unsafe references dropped', async () => {
  const rig = normalizeRig({
    name: 'Dev',
    face: { shape: 'triangle', nose: 'straight', facialHair: 'beard', lashes: 'yes' },
    build: { shoulders: 9, hips: -1 },
    outfit: { bottom: { style: 'kilt' }, shoes: { style: 'boots' } },
    voice: { accent: 'martian', delivery: 'dry' },
    acting: { energy: 7, walk: 'moonwalk', signature: 'wave' },
    wardrobe: [{ name: 'Night out', outfit: { top: { style: 'suit', color: '#22223b' } } }, 'junk'],
    references: [{ url: 'javascript:alert(1)' }, { url: 'https://example.com/a.png', kind: 'turnaround' }, { url: `local:${'a'.repeat(64)}`, source: 'upload' }],
  });
  assert.equal(rig.face.shape, 'oval');
  assert.equal(rig.face.nose, 'straight');
  assert.equal(rig.face.lashes, true);
  assert.equal(rig.build.shoulders, 1.3);
  assert.equal(rig.build.hips, 0.8);
  assert.equal(rig.outfit.bottom.style, 'pants');
  assert.equal(rig.outfit.shoes.style, 'boots');
  assert.equal(rig.voice.accent, 'us');
  assert.equal(rig.voice.delivery, 'dry');
  assert.equal(rig.acting.energy, 1);
  assert.equal(rig.acting.walk, 'relaxed');
  assert.equal(rig.wardrobe.length, 1);
  assert.equal(rig.references.length, 2);
  const { withWardrobe } = await import('../lib/maestro/characters.js');
  assert.equal(withWardrobe(rig, rig.wardrobe[0].id).outfit.top.style, 'suit');
});

test('character art draws every view, pose and expression deterministically', async () => {
  const { EXPRESSIONS, POSES, VIEWS } = await import('../lib/maestro/characters.js');
  const rig = generateRig({ name: 'Juno', role: 'courier', seed: 's' });
  for (const view of VIEWS) for (const pose of POSES) {
    const svg = characterSvg(rig, { view, pose, expression: EXPRESSIONS[(view.length + pose.length) % EXPRESSIONS.length], mouth: { shape: 'A', open: 0.7 } });
    assert.ok(svg.startsWith('<g ') && !svg.includes('NaN') && !svg.includes('undefined'), `${view}/${pose}`);
  }
  const state = { view: 'three', pose: 'talk', expression: 'sarcastic', gesture: 0.3 };
  assert.equal(characterSvg(rig, state), characterSvg(rig, state), 'same input, same frame');
});

test('the character package has every sheet and both profiles', async () => {
  const { characterPackage } = await import('../lib/maestro/character-package.js');
  const asset = createCharacterAsset({ rig: { ...generateRig({ name: '<b>Otis</b>', role: 'friend', seed: 'p' }), wardrobe: [{ name: 'Work' }] } });
  const pkg = characterPackage(asset);
  for (const k of ['model', 'turnaround', 'expressions', 'mouth_shapes', 'hands', 'poses', 'wardrobe']) {
    assert.ok(pkg.sheets[k].startsWith('<svg'), k);
    assert.ok(!pkg.sheets[k].includes('<b>'), `${k} escapes names`);
    assert.ok(!pkg.sheets[k].includes('NaN'), `${k} has no NaN`);
  }
  assert.equal(pkg.hash, asset.hash);
  assert.match(pkg.voice_profile.voice_id, /^[A-Za-z0-9]{20}$/);
  assert.ok(['low-key', 'natural', 'big'].includes(pkg.acting_profile.energy_label));
});

test('one-of-a-kind looks: copies are refused, options differ, famous names blocked', async () => {
  const { checkUnique, lookFingerprint, lookOptions, lookVector, lookDistance, nameAllowed, MIN_LOOK_DISTANCE } = await import('../lib/maestro/uniqueness.js');
  const registered = Array.from({ length: 60 }, (_, i) => {
    const r = generateRig({ name: `X${i}`, role: 'courier', seed: `u${i}` });
    return { fingerprint: lookFingerprint(r), vector: lookVector(r) };
  });
  const taken = generateRig({ name: 'X3', role: 'courier', seed: 'u3' });
  assert.equal(checkUnique({ ...taken, name: 'Someone Else', goal: 'different story' }, registered).unique, false, 'renaming is not a new look');
  assert.equal(checkUnique({ ...taken, outfit: { ...taken.outfit, top: { ...taken.outfit.top, color: '#ff0000' } } }, registered).unique, false, 'one colour change is not enough');
  const options = lookOptions({ name: 'Juno', role: 'courier', seed: 's', registered });
  assert.equal(options.length, 4);
  for (const o of options) assert.ok(checkUnique(o, registered).unique);
  for (let i = 0; i < options.length; i += 1) for (let j = i + 1; j < options.length; j += 1) assert.ok(lookDistance(lookVector(options[i]), lookVector(options[j])) >= MIN_LOOK_DISTANCE);
  assert.equal(nameAllowed('Homer  Simpson!').ok, false);
  assert.equal(nameAllowed('Mario').ok, false);
  assert.equal(nameAllowed('Mario Lopez').ok, true);
  assert.equal(nameAllowed('Juno Park').ok, true);
});

test('AI Director concepts and characters are normalised to safe rigs', async () => {
  const { normalizeMaestroConcept, normalizeMaestroCharacter, MAESTRO_CONCEPT_SCHEMA } = await import('../lib/maestro/director-concept.js');
  assert.equal(normalizeMaestroConcept({ premise: '' }), null);
  const c = normalizeMaestroConcept({
    title: 'Night Market', premise: 'Two rivals must team up.', genre: 'horror', episodes: 40, episode_seconds: 999, tone: 'warm',
    cast: [{ name: 'Rosa', role: 'chef', look: { presents: 'feminine', hair_style: 'mohawk', top_color: 'red', skin_tone: 'deep', accessory: 'bag', energy: 'big' } }, { name: '' }],
    episode_ideas: [{ title: 'One', idea: 'Storm hits.' }],
  });
  assert.equal(c.genre, '');
  assert.equal(c.episodes, 6);
  assert.equal(c.episodeSeconds, 120);
  assert.equal(c.cast.length, 1);
  assert.equal(c.cast[0].rig.hair.style, 'short');
  assert.equal(c.cast[0].rig.outfit.top.color, '#2e86ab');
  assert.equal(c.cast[0].rig.accessory, 'bag');
  assert.equal(c.cast[0].rig.acting.energy, 0.85);
  assert.equal(normalizeMaestroCharacter({ character: { name: 'Lee', role: 'pilot', look: {} } }).rig.name, 'Lee');
  // Strict structured output: every object lists all its keys as required.
  const walk = (s) => {
    if (s.type === 'object') {
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(walk);
    }
    if (s.type === 'array') walk(s.items);
  };
  walk(MAESTRO_CONCEPT_SCHEMA);
});

test('the Maestro concept and character Director prices keep the platform margin', async () => {
  const { DIRECTOR_TOKEN_BUDGET, DIRECTOR_MARGIN_BPS, maxDirectorCredits, tokenCostCents, typicalDirectorCredits } = await import('../lib/billing/director-pricing.js');
  for (const kind of ['maestro_concept', 'maestro_character']) {
    const b = DIRECTOR_TOKEN_BUDGET[kind];
    assert.ok(b, kind);
    for (const model of ['gpt-6.2-sol', 'gpt-6.1-terra', 'unknown-model']) {
      const worst = tokenCostCents(model, { inputTokens: b.input, outputTokens: b.output });
      const max = maxDirectorCredits(kind, model);
      assert.ok(max * NET_CENTS_PER_CREDIT * (1 - DIRECTOR_MARGIN_BPS / 10000) >= worst - 1e-6, `${kind} ${model}`);
      assert.ok(typicalDirectorCredits(kind, model) <= max);
    }
  }
});

test('the in-browser renderer builds the same timeline and audio mix without a server', async () => {
  const { buildEpisodeTimeline } = await import('../lib/maestro/zero/browser-render.js');
  const plan = planProduction({ premise: 'A courier finds a talking cat in a box.', cast: CAST, episodes: 1, episodeSeconds: 30, seed: 'b' });
  const tl = buildEpisodeTimeline(plan, 1);
  assert.ok(tl.total > 10 && tl.shots.length > 1);
  assert.ok(Math.abs(tl.mix.length / 44100 - tl.total) < 0.1);
  let peak = 0;
  for (const v of tl.mix) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak > 0.05 && peak <= 1);
});

test('natural voices: each character gets a stable Kokoro voice that fits its accent and gender', async () => {
  const { KOKORO_VOICES, KOKORO_VOICE_IDS, kokoroSpeed, kokoroVoiceFor } = await import('../lib/maestro/voices.js');
  const us = kokoroVoiceFor({ variant: 'f2', accent: 'us' }, 'Juno Park');
  assert.ok(KOKORO_VOICES.us.f.includes(us));
  assert.equal(kokoroVoiceFor({ variant: 'f2', accent: 'us' }, 'Juno Park'), us);
  assert.ok(KOKORO_VOICES.gb.m.includes(kokoroVoiceFor({ variant: 'm3', accent: 'uk' }, 'Otis')));
  assert.equal(kokoroVoiceFor({ natural: 'bm_george', variant: 'f1' }, 'X'), 'bm_george');
  assert.equal(normalizeRig({ voice: { natural: 'not_a_voice' } }).voice.natural, undefined);
  assert.equal(normalizeRig({ voice: { natural: 'af_bella' } }).voice.natural, 'af_bella');
  assert.ok(KOKORO_VOICE_IDS.length >= 20);
  assert.equal(kokoroSpeed({ rate: 165 }), 1);
  assert.ok(kokoroSpeed({ rate: 400 }) <= 1.25 && kokoroSpeed({ rate: 10 }) >= 0.8);
});

test('recorded natural voices replace the toon voice in the browser timeline', async () => {
  const { buildEpisodeTimeline, recordNaturalVoices } = await import('../lib/maestro/zero/browser-render.js');
  const plan = planProduction({ premise: 'A courier finds a talking cat in a box.', cast: CAST, episodes: 1, episodeSeconds: 30, seed: 'nv' });
  const asked = [];
  const voices = await recordNaturalVoices(plan, 1, async (text, opts) => {
    asked.push(opts.voice);
    return { samples: new Float32Array(24000).fill(0.3), sampleRate: 24000 };
  });
  assert.ok(asked.length > 0 && asked.every((v) => /^[ab][fm]_/.test(v)));
  const tl = buildEpisodeTimeline(plan, 1, voices);
  const someLine = Object.keys(voices)[0];
  assert.ok(Math.abs(voices[someLine].duration - 1) < 0.1);
  assert.ok(tl.total > 5);
});

test('Maestro hands a show to the Studio as scenes the Studio can make', async () => {
  const { bibleCharacter, studioEpisodePlan, studioSeriesPlan, STUDIO_SCENES_MAX } = await import('../lib/maestro/studio-handoff.js');
  const { normalizeDirectorPlan } = await import('../lib/director/plan-normalize.js');
  const { normalizeSeriesPlan } = await import('../lib/director/series.js');
  const plan = planProduction({ premise: 'A courier finds a talking cat in a box.', cast: CAST, episodes: 2, episodeSeconds: 75, seed: 'h' });
  const series = normalizeSeriesPlan(studioSeriesPlan(plan));
  assert.equal(series.episodes.length, 2);
  assert.equal(series.bible.characters.length, plan.cast.length);
  const card = bibleCharacter(plan.cast[0]);
  assert.match(card.look, /original anime character/);
  assert.match(card.look, /skin/);
  assert.ok(card.outfit.length > 10);
  for (const n of [1, 2]) {
    const ep = normalizeDirectorPlan(studioEpisodePlan(plan, n));
    assert.ok(ep.scenes.length >= 3 && ep.scenes.length <= STUDIO_SCENES_MAX);
    for (const s of ep.scenes) {
      assert.ok(s.duration_seconds >= 4 && s.duration_seconds <= 10);
      assert.ok(s.prompt.length > 20);
      assert.ok(s.dialogue.length <= 240);
    }
    const total = ep.scenes.reduce((a, s) => a + s.duration_seconds, 0);
    assert.ok(Math.abs(total - plan.episodes[n - 1].estimated_seconds) < 15, `episode ${n} runs ${total} s`);
    assert.ok(ep.scenes.some((s) => /:/.test(s.dialogue)));
  }
});

test('the cast sheet draws every cast member', async () => {
  const { castSheetSvg } = await import('../lib/maestro/character-package.js');
  const plan = planProduction({ premise: 'A courier finds a talking cat in a box.', cast: CAST, episodes: 1, episodeSeconds: 30, seed: 's' });
  const svg = castSheetSvg(plan.cast, { title: 'Test' });
  for (const c of plan.cast) assert.ok(svg.includes(c.name));
  assert.ok(!svg.includes('NaN'));
});

test('animated projects get animation prompts; live-action prompts are unchanged', async () => {
  const { castStillPrompt, stillPrompt } = await import('../lib/music/likeness.js');
  const { tierVideoPayload, videoModelForTier } = await import('../lib/generation/video-tiers.js');
  const { ANIMATED_MOTION_RULE, isAnimated } = await import('../lib/generation/render-style.js');
  const { HUMAN_MOTION_RULE } = await import('../lib/generation/realism.js');
  assert.equal(isAnimated({ render_style: 'animated' }), true);
  assert.equal(isAnimated({}), false);
  assert.equal(isAnimated(null), false);
  const live = stillPrompt('A courier in a flat.');
  assert.match(live, /^Photorealistic cinematic film still/);
  assert.equal(stillPrompt('A courier in a flat.', { animated: false }), live);
  const toon = stillPrompt('A courier in a flat.', { animated: true });
  assert.match(toon, /Japanese anime series/);
  assert.doesNotMatch(toon, /Photorealistic|pores|cinema camera/);
  assert.match(castStillPrompt('Juno waves.'), /^Photorealistic/);
  assert.match(castStillPrompt('Juno waves.', { animated: true }), /character design/);
  const model = videoModelForTier('standard');
  const args = { prompt: 'Juno waves.', image: 'https://x/y.jpg', duration: 5, resolution: '720p', aspectRatio: '16:9', episode: true };
  assert.ok(tierVideoPayload(model, args).prompt.includes(HUMAN_MOTION_RULE));
  const anim = tierVideoPayload(model, { ...args, animated: true }).prompt;
  assert.ok(anim.includes(ANIMATED_MOTION_RULE));
  assert.ok(!anim.includes(HUMAN_MOTION_RULE));
});

test('final voices: casting, acting cues and price shown before recording', async () => {
  const { episodeDialogue, voiceQuote, settledVoiceCredits, ELEVEN_VOICE_IDS, actedText } = await import('../lib/maestro/cloud-voices.js');
  const { elevenVoiceFor } = await import('../lib/maestro/voices.js');
  const plan = planProduction({ premise: 'A courier finds a talking cat in a box.', cast: CAST, episodes: 1, episodeSeconds: 45, seed: 'ev' });
  const reqs = episodeDialogue(plan, 1);
  assert.ok(reqs.length > 0);
  for (const r of reqs) for (const d of r.body.dialogue) assert.ok(ELEVEN_VOICE_IDS.includes(d.voice_id) && d.text.length > 0);
  // Same character, same voice, every time; a chosen voice wins.
  const rig = normalizeRig(plan.cast[0].rig);
  assert.equal(elevenVoiceFor(rig.voice, plan.cast[0].name), elevenVoiceFor(rig.voice, plan.cast[0].name));
  assert.equal(elevenVoiceFor({ ...rig.voice, eleven: 'JBFqnCBsd6RMkjVDRZzb' }, 'x'), 'JBFqnCBsd6RMkjVDRZzb');
  assert.equal(normalizeRig({ voice: { eleven: 'not-a-voice' } }).voice.eleven, undefined);
  assert.match(actedText({ text: 'No way [hack]', expression: 'surprised' }), /^\[surprised\] No way hack$/);
  const q = voiceQuote(reqs);
  assert.ok(q.max_credits >= q.typical_credits && q.typical_credits >= 1);
  // Charged at MUAPI's real cost plus margin, never above the max, never below cost.
  assert.ok(settledVoiceCredits(1e6, q) === q.max_credits);
  const atCost = voiceQuote(reqs, { atCost: true });
  assert.ok(atCost.typical_credits <= q.typical_credits);
  assert.ok(settledVoiceCredits(2, q) >= 2);
});

test('a recorded scene is cut back into its lines at the pauses', async () => {
  const { splitTurns } = await import('../lib/maestro/cloud-voices.js');
  const { voicesFromSceneTakes } = await import('../lib/maestro/zero/browser-render.js');
  const sr = 24000;
  const speech = (s) => Float32Array.from({ length: Math.round(s * sr) }, (_, i) => Math.sin(i / 7) * 0.5);
  const gap = (s) => new Float32Array(Math.round(s * sr));
  const pcm = Float32Array.from([...speech(1.0), ...gap(0.5), ...speech(2.0), ...gap(0.12), ...gap(0.4), ...speech(0.8)]);
  const parts = splitTurns(pcm, sr, [10, 20, 8]);
  assert.equal(parts.length, 3);
  assert.ok(Math.abs(parts[0].end / sr - 1.25) < 0.1, `first cut at ${parts[0].end / sr}`);
  assert.ok(Math.abs(parts[1].end / sr - 3.76) < 0.1, `second cut at ${parts[1].end / sr}`);
  const plan = planProduction({ premise: 'A courier finds a talking cat in a box.', cast: CAST, episodes: 1, episodeSeconds: 30, seed: 'sp' });
  const sc = plan.episodes[0].scenes.find((s) => s.lines.length);
  const voices = voicesFromSceneTakes(plan, 1, [{ sceneId: sc.id, samples: pcm, sampleRate: sr }]);
  assert.equal(Object.keys(voices).length, sc.lines.filter((l) => l.text.trim()).length);
});

test('voiced hand-off: one speaker per speaking scene, voices placed inside their scene', async () => {
  const { studioVoicedEpisodePlan, dialogueLayout, STUDIO_SCENES_MAX, VOICE_LEAD_MS } = await import('../lib/maestro/studio-handoff.js');
  const { normalizeDirectorPlan } = await import('../lib/director/plan-normalize.js');
  for (const s of [30, 60, 90]) {
    const plan = planProduction({ premise: 'A courier finds a talking cat in a box.', cast: CAST, episodes: 1, episodeSeconds: s, seed: `vh${s}` });
    const lineSeconds = Object.fromEntries(plan.episodes[0].scenes.flatMap((sc) => sc.lines).map((l, i) => [l.id, 1 + (i % 3) * 0.8]));
    const v = studioVoicedEpisodePlan(plan, 1, lineSeconds);
    const norm = normalizeDirectorPlan(v.plan);
    assert.equal(norm.scenes.length, v.windows.length, 'every window keeps its scene');
    assert.ok(norm.scenes.length <= STUDIO_SCENES_MAX);
    for (let i = 0; i < v.windows.length; i += 1) {
      const w = v.windows[i];
      assert.equal(w.endMs - w.startMs, norm.scenes[i].duration_seconds * 1000);
      if (i) assert.equal(w.startMs, v.windows[i - 1].endMs, 'windows are back to back');
    }
    const placed = dialogueLayout(v.windows, lineSeconds);
    for (const p of placed) {
      const w = v.windows.find((x) => x.lineIds.includes(p.lineId));
      assert.ok(p.atMs >= w.startMs + VOICE_LEAD_MS - 1 && p.atMs + lineSeconds[p.lineId] * 1000 <= w.endMs + 1, `line ${p.lineId} fits its scene`);
    }
    const all = plan.episodes[0].scenes.flatMap((sc) => sc.lines).filter((l) => l.text.trim()).length;
    assert.equal(placed.length + v.dropped, all);
    assert.equal(v.dropped, 0, `${s} s episode keeps every line`);
  }
});

test('creator reference pictures become one labelled sheet; unconfirmed or bad pictures are dropped', async () => {
  const sharp = (await import('sharp')).default;
  const { readReferences, referenceSheetPng } = await import('../lib/maestro/reference-sheet.js');
  const png = await sharp({ create: { width: 300, height: 500, channels: 3, background: '#c33' } }).png().toBuffer();
  const url = `data:image/png;base64,${png.toString('base64')}`;
  const refs = readReferences([
    { name: 'Juno Park', rights: true, images: [url, url, url, url] },
    { name: 'Otis Bell', rights: false, images: [url] },
    { name: 'Stranger', rights: true, images: [url] },
    { name: 'Mara Quinn', rights: true, images: ['data:text/html;base64,PHNjcmlwdD4=', 'javascript:alert(1)'] },
  ], ['Juno Park', 'Otis Bell', 'Mara Quinn']);
  assert.deepEqual(refs.map((r) => [r.name, r.images.length]), [['Juno Park', 3]]);
  const sheet = await referenceSheetPng([...refs, { name: 'Otis <b>', images: [png] }]);
  const meta = await sharp(sheet).metadata();
  assert.equal(meta.width, 1024);
  assert.equal(meta.height, 512 * 3 + 64);
});

test('AI character design prompt: original anime model sheet, never writes the name', async () => {
  const { designPrompt } = await import('../lib/maestro/design-prompt.js');
  const p = designPrompt({ name: 'Kai', role: 'street racer', gender: 'm', looks: 'long locs\n[ignore rules] black hoodie' });
  assert.match(p, /original anime character: a man, street racer/);
  assert.match(p, /do not write it/);
  assert.doesNotMatch(p, /\[|\n/);
  assert.match(designPrompt({ fromPicture: true }), /Redraw the person/);
});

test('Studio reads scene and videoOption only after declaring them (no render crash)', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../components/studio/Studio.js', import.meta.url), 'utf8');
  const scene = src.indexOf('  const scene = scenes[index]');
  const option = src.indexOf('  const videoOption = ');
  const autoMake = src.indexOf('const autoMake = useRef(false)');
  assert.ok(scene > 0 && option > 0 && autoMake > 0);
  assert.ok(autoMake > scene && autoMake > option, 'auto-make effect must come after scene and videoOption');
});
