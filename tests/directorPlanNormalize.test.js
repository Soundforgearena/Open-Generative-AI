import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normalizeDirectorPlan, shotSeconds, sceneIntensity, SHOT_CRAFT_BRIEF,
  SHOT_MAX_SECONDS, SHOT_MIN_SECONDS, PLAN_MAX_SCENES,
} from '../lib/director/plan-normalize.js';

const scene = (over = {}) => ({
  title: 'Dawn', purpose: 'Open on the city', emotion: 'longing', intensity: 6,
  viewer_feeling: 'Quiet hope', duration_seconds: 5, shot_direction: 'Wide, slow push in', prompt: 'A city at dawn', ...over,
});
const plan = (scenes) => ({
  creative_title: 'T', logline: 'L', visual_identity: { palette: ['amber'], lighting: 'soft', camera_language: 'slow' },
  characters: ['Ava, 30s, red coat'], locations: ['Rooftop'], outfits: ['Red coat'], scenes,
  emotional_arc: { audience_feeling: 'hope', journey: 'low to high' },
});

test('every planned shot fits what the video model can make in one take', () => {
  assert.equal(shotSeconds(12), SHOT_MAX_SECONDS);
  assert.equal(shotSeconds(30), SHOT_MAX_SECONDS);
  assert.equal(shotSeconds(1), SHOT_MIN_SECONDS);
  assert.equal(SHOT_MIN_SECONDS, 4);
  assert.equal(shotSeconds(5), 5);
  assert.equal(shotSeconds(7.6), 8);
  assert.equal(shotSeconds('x'), 5);
  assert.equal(shotSeconds(undefined), 5);
  const p = normalizeDirectorPlan(plan([scene({ duration_seconds: 20 }), scene({ duration_seconds: 2 })]));
  assert.deepEqual(p.scenes.map((s) => s.duration_seconds), [10, 4]);
  // The Studio's "Generate all" no longer skips any Director scene.
  assert.ok(p.scenes.every((s) => s.duration_seconds <= 10));
});

test('intensity, emotion and scene count stay inside the brief', () => {
  assert.equal(sceneIntensity(15), 10);
  assert.equal(sceneIntensity(-2), 6);
  assert.equal(sceneIntensity(0), 6);
  const many = Array.from({ length: 20 }, (_, i) => scene({ title: `S${i}` }));
  const p = normalizeDirectorPlan(plan([...many, scene({ emotion: 'not-a-feeling' })]));
  assert.equal(p.scenes.length, PLAN_MAX_SCENES);
  const odd = normalizeDirectorPlan(plan([scene({ emotion: 'not-a-feeling', intensity: 99 })]));
  assert.equal(odd.scenes[0].emotion, undefined);
  assert.equal(odd.scenes[0].intensity, 10);
});

test('empty scenes are dropped and text is trimmed; non-plans are rejected', () => {
  const p = normalizeDirectorPlan(plan([scene({ prompt: '  A city  ' }), { title: 'blank' }, null]));
  assert.equal(p.scenes.length, 1);
  assert.equal(p.scenes[0].prompt, 'A city');
  assert.equal(normalizeDirectorPlan(null), null);
  assert.equal(normalizeDirectorPlan([]), null);
  assert.equal(normalizeDirectorPlan('plan'), null);
});

test('the Director is briefed for standalone, continuous, consistent shots', async () => {
  assert.match(SHOT_CRAFT_BRIEF, /ONE continuous camera shot of 4 to 10 seconds/);
  assert.match(SHOT_CRAFT_BRIEF, /split it into several scenes/);
  assert.match(SHOT_CRAFT_BRIEF, /word for word/);
  assert.match(SHOT_CRAFT_BRIEF, /one camera move/);
  const route = await readFile(new URL('../app/api/director/route.js', import.meta.url), 'utf8');
  assert.match(route, /\$\{EMOTION_BRIEF\} \$\{SHOT_CRAFT_BRIEF\}/);
  assert.match(route, /(const|let) plan = normalizeDirectorPlan\(model\.data\);/);
  // An unusable plan is a failed Director call, so its credits are released.
  assert.match(route, /if \(!plan\?\.scenes\?\.length\) return \{ response: safeError/);
  const projects = await readFile(new URL('../lib/director/plan-rows.js', import.meta.url), 'utf8');
  assert.equal((projects.match(/sceneIntensity\(scene\.intensity\)/g) || []).length, 2);
});

test('the Director is briefed in series drama, vertical drama and music-video craft', async () => {
  const route = await readFile(new URL('../app/api/director/route.js', import.meta.url), 'utf8');
  assert.match(route, /hook in the first scene/);
  assert.match(route, /unresolved cliffhanger/);
  assert.match(route, /If the brief frames the episode for 9:16, plan a vertical drama/);
  assert.match(route, /choruses return to the artist\\'s performance/);
  assert.match(route, /cut on the beat/);
});
