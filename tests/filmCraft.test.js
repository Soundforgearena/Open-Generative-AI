// Film directing and animation acting in the AI Director.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ANIMATION_DIRECTING_BRIEF, DIRECTING_BRIEF, MUSIC_VIDEO_CRAFT_BRIEF, SHOT_PROMPT_BRIEF, SHOT_PROMPT_TARGET_CHARS, fieldCraft } from '../lib/director/film-craft.js';
import { DIRECTOR_PERSONA } from '../lib/director-actions.js';
import { EPISODE_FLOW_BRIEF, SERIES_FLOW_BRIEF, SHOT_CRAFT_BRIEF } from '../lib/director/plan-normalize.js';
import { SERIES_CONTEXT_MAX_CHARS, SERIES_EPISODE_BRIEF } from '../lib/director/series.js';
import { SONG_CONCEPT_BRIEF, TAKEOVER_BRIEF } from '../lib/music/song-concept.js';
import { CHARS_PER_TOKEN, DIRECTOR_TOKEN_BUDGET } from '../lib/billing/director-pricing.js';
import { BEST_VIDEO_MODEL, BUDGET_VIDEO_MODEL, PREMIUM_VIDEO_MODEL, TIER_VIDEO_MODELS, tierVideoPayload } from '../lib/generation/video-tiers.js';
import { ANIMATED_MOTION_RULE, ANIMATED_SPEAK_PROMPT } from '../lib/generation/render-style.js';
import { PERFORM_PROMPT_MAX, SAFETY_RULE } from '../lib/music/likeness.js';
import { EXPRESSIONS } from '../lib/maestro/characters.js';
import { actingFor } from '../lib/maestro/acting.js';

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const cap = (kind) => Math.floor(DIRECTOR_TOKEN_BUDGET[kind].input * CHARS_PER_TOKEN);

test('the creator\'s whole brief reaches the Director in every planning mode', async () => {
  const src = await read('app/api/director/route.js');
  const literal = (re) => new Function(`return (${src.match(re)[1]})`)();
  const emotion = literal(/const EMOTION_BRIEF =([\s\S]*?);\n\n/);
  const lanes = literal(/const LANE_BRIEF = (\{[\s\S]*?\n\});/);
  const closing = src.match(/ (Return concise production-ready[^`]*)`/)[1];
  const len = (...parts) => parts.join(' ').length;
  const common = [DIRECTOR_PERSONA, emotion, SHOT_CRAFT_BRIEF, DIRECTING_BRIEF, closing];
  const USER = 6000; // what the route passes on from the creator
  assert.ok(len(...common, lanes.episode, EPISODE_FLOW_BRIEF) + USER <= cap('plan'), 'episode');
  assert.ok(len(...common, lanes.music_video) + USER <= cap('plan'), 'music video');
  assert.ok(len(...common, lanes.episode, EPISODE_FLOW_BRIEF, SERIES_FLOW_BRIEF, SERIES_EPISODE_BRIEF, ANIMATION_DIRECTING_BRIEF) + USER + SERIES_CONTEXT_MAX_CHARS + 2 <= cap('series_episode'), 'series episode');
  // Lyrics (9,000) plus title, style, notes and artists; takeover adds the slots.
  assert.ok(len(DIRECTOR_PERSONA, SONG_CONCEPT_BRIEF, MUSIC_VIDEO_CRAFT_BRIEF) + 11_500 <= cap('song_concept'), 'song story');
  assert.ok(len(DIRECTOR_PERSONA, SONG_CONCEPT_BRIEF, MUSIC_VIDEO_CRAFT_BRIEF, TAKEOVER_BRIEF) + 17_000 <= cap('song_takeover'), 'takeover');
});

test('the route gives each kind of work its own craft', async () => {
  const src = await read('app/api/director/route.js');
  assert.match(src, /\$\{DIRECTING_BRIEF\}\$\{animated \? ` \$\{ANIMATION_DIRECTING_BRIEF\}` : ''\}/);
  assert.match(src, /isAnimated\(series\?\.project\?\.visual_identity\)/);
  assert.match(src, /\$\{SONG_CONCEPT_BRIEF\} \$\{MUSIC_VIDEO_CRAFT_BRIEF\}/);
  assert.equal(fieldCraft('title'), '');
  assert.equal(fieldCraft('videoPrompt'), SHOT_PROMPT_BRIEF);
  assert.ok(fieldCraft('videoPrompt', { animated: true }).includes(ANIMATION_DIRECTING_BRIEF));
});

test('directing craft keeps the one-shot, moving-camera and dance rules', () => {
  const all = `${DIRECTING_BRIEF} ${MUSIC_VIDEO_CRAFT_BRIEF}`;
  assert.doesNotMatch(all, /cut to|multi-shot|static camera|locked off/i);
  assert.doesNotMatch(all, /danc/i);
});

test('a scene of the asked length always survives into every video model', () => {
  const scene = 'q'.repeat(SHOT_PROMPT_TARGET_CHARS);
  for (const model of TIER_VIDEO_MODELS) for (const episode of [false, true]) for (const animated of [false, true]) {
    const { prompt } = tierVideoPayload(model, { prompt: scene, image: 'i', duration: 5, episode, animated, safety: SAFETY_RULE });
    assert.ok(prompt.includes(scene), `${model} episode=${episode} animated=${animated}`);
    assert.ok(prompt.length <= 2000);
  }
});

test('Seedance takes stay one shot without subtitles or a score', () => {
  const p = (model) => tierVideoPayload(model, { prompt: 'x', image: 'i', duration: 5 }).prompt;
  for (const model of [BEST_VIDEO_MODEL, BUDGET_VIDEO_MODEL]) assert.match(p(model), /One continuous shot, no cuts, no subtitles/);
  assert.doesNotMatch(p(PREMIUM_VIDEO_MODEL), /no subtitles/);
});

test('cartoon characters act every expression the rig has', () => {
  const notes = EXPRESSIONS.map(actingFor);
  assert.equal(new Set(notes).size, EXPRESSIONS.length);
  assert.equal(actingFor('constructor'), actingFor('neutral'));
  assert.match(ANIMATED_MOTION_RULE, /winds up.*settles/);
  assert.ok(ANIMATED_SPEAK_PROMPT.length < PERFORM_PROMPT_MAX);
});

test('authors are credited in the repo and on the site', async () => {
  for (const file of ['THIRD_PARTY_NOTICES.md', 'app/terms/page.js', 'lib/director/film-craft.js']) {
    const s = await read(file);
    assert.match(s, /Serge Shima/); assert.match(s, /Dylan Tarre/); assert.match(s, /CC BY 4\.0|Attribution 4\.0/);
  }
});
