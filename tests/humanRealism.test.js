import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { HUMAN_MOTION_RULE, HUMAN_STILL_RULE, REMAKE_FIX } from '../lib/generation/realism.js';
import { tierVideoPayload, STANDARD_VIDEO_MODEL, PREMIUM_VIDEO_MODEL, BUDGET_VIDEO_MODEL } from '../lib/generation/video-tiers.js';
import { stillPrompt, castStillPrompt, keyframePrompt, SAFETY_RULE } from '../lib/music/likeness.js';
import { submitWithFailover } from '../lib/generation/failover.js';
import { canRemakeTake, remakeInput, handleQualityRemake, checkTakeQuality } from '../lib/generation/take-quality.js';
import { checkTakeOnce } from '../lib/moderation/take-check.js';
import { SHOT_CRAFT_BRIEF } from '../lib/director/plan-normalize.js';

test('every tier take keeps the human-realism and safety lines, even with a very long description', () => {
  const spoken = 'The character speaks this line clearly on camera, lips in sync: "Wrong night."';
  for (const model of [BUDGET_VIDEO_MODEL, STANDARD_VIDEO_MODEL, PREMIUM_VIDEO_MODEL]) {
    for (const episode of [true, false]) {
      const p = tierVideoPayload(model, { prompt: 'y'.repeat(5000), image: 'u', duration: 5, spoken, episode, safety: SAFETY_RULE }).prompt;
      assert.ok(p.length <= 2000);
      assert.ok(p.includes(HUMAN_MOTION_RULE), model);
      assert.ok(p.includes(SAFETY_RULE), model);
      assert.ok(p.endsWith(spoken));
      assert.ok(p.indexOf('yyyy') < p.indexOf(HUMAN_MOTION_RULE), 'the scene leads, rules follow');
    }
  }
  assert.match(HUMAN_MOTION_RULE, /blink/);
  assert.match(HUMAN_MOTION_RULE, /breathing/);
  assert.match(HUMAN_MOTION_RULE, /weight shifts/);
  assert.match(HUMAN_MOTION_RULE, /heel to toe/);
  assert.ok(HUMAN_MOTION_RULE.length < 420, 'short enough to leave room for the scene');
});

test('stills ask for candid, real people; the Director writes small human behaviours and avoids shots models break on', () => {
  for (const p of [stillPrompt('a diner at night'), castStillPrompt('a diner at night'), keyframePrompt('a diner at night')]) assert.ok(p.includes(HUMAN_STILL_RULE));
  assert.match(SHOT_CRAFT_BRIEF, /one small natural behaviour/);
  assert.match(SHOT_CRAFT_BRIEF, /avoid fights, fast running/);
});

const reply = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body });

test('a model that refuses a job at submission hands it to the next model at once', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url.split('/').pop());
    return calls.length === 1 ? reply(422, { detail: 'unknown field' }) : reply(200, { request_id: 'r2' });
  };
  const input = { prompt: 'p', first_frame_url: 'https://cdn/x.png', duration: 5, resolution: '720p', aspect_ratio: '16:9' };
  const out = await submitWithFailover({ base: 'https://m', apiKey: 'k', endpoint: STANDARD_VIDEO_MODEL, input, speaking: true, fetchImpl, log: { error() {} } });
  assert.deepEqual(calls, [STANDARD_VIDEO_MODEL, BUDGET_VIDEO_MODEL]);
  assert.equal(out.requestId, 'r2');
  assert.equal(out.failoverIndex, 1);
  assert.equal(out.input.generate_audio, true, 'a speaking take stays speaking');
  const ok = await submitWithFailover({ base: 'https://m', apiKey: 'k', endpoint: STANDARD_VIDEO_MODEL, input, fetchImpl: async () => reply(200, { request_id: 'r1' }) });
  assert.equal(ok.failoverIndex, 0);
  await assert.rejects(submitWithFailover({ base: 'https://m', apiKey: 'k', endpoint: STANDARD_VIDEO_MODEL, input, fetchImpl: async () => reply(500, {}), log: { error() {} } }), /provider rejected the job/);
});

test('a broken-looking take is remade once, on the same model, with the fix leading', async () => {
  const state = { endpoint: STANDARD_VIDEO_MODEL, input: { prompt: 'scene', first_frame_url: 'u' }, current_request_id: null };
  assert.equal(canRemakeTake(state), true);
  assert.equal(canRemakeTake({ ...state, quality_remakes: 1 }), false, 'only once');
  assert.equal(canRemakeTake({ endpoint: 'kling-v1-avatar-standard', input: { prompt: 's', audio_url: 'a' } }), false);
  assert.ok(remakeInput(state.input).prompt.startsWith(REMAKE_FIX));
  const updates = [];
  const updateRows = async (table, filter, patch) => { updates.push({ filter, patch }); return { ok: true, data: [{}] }; };
  const res = await handleQualityRemake({ job: { id: 'j', output: { busy_retry: state } }, reason: 'melted face', base: 'https://m', apiKey: 'k', updateRows, fetchImpl: async () => reply(200, { request_id: 'r9' }) });
  assert.equal(res.action, 'remade');
  assert.equal(updates[0].filter['output->busy_retry->>quality_remakes'], 'is.null');
  assert.equal(updates[1].patch.output.busy_retry.current_request_id, 'r9');
  assert.equal(updates[1].patch.output.busy_retry.quality_remakes, 1);
});

test('the realism check passes when it cannot run, and the take check keys on each take', async () => {
  assert.deepEqual(await checkTakeQuality({ imageUrls: ['x'] }, { apiKey: '' }), { ok: true, skipped: true });
  const frames = async () => ['data:image/jpeg;base64,x'];
  const check = async () => ({ allowed: true, categories: [], labels: [], top: {} });
  let n = 0;
  const quality = async () => ({ ok: (n += 1) > 1 });
  assert.equal((await checkTakeOnce('job-q', 'https://take1', { frames, check, quality })).quality.ok, false);
  assert.equal((await checkTakeOnce('job-q', 'https://take2', { frames, check, quality })).quality.ok, true);
});

test('a scene added later in a series still gets the locked character look', async () => {
  const { withBibleLooks } = await import('../lib/director/series.js');
  const bible = { characters: [{ name: 'Maya', look: 'late-20s woman, shoulder-length black curls, small scar on left eyebrow', outfit: 'olive field jacket' }] };
  assert.match(withBibleLooks('Maya waits at the bus stop at dusk.', bible), /scar on left eyebrow/);
  assert.equal(withBibleLooks('A quiet street.', bible), 'A quiet street.');
  assert.equal(withBibleLooks('Maya runs.', null), 'Maya runs.');
  const once = withBibleLooks('Maya waits.', bible);
  assert.equal(withBibleLooks(once, bible), once, 'applying twice adds nothing');
  const still = readFileSync(new URL('../lib/generation/still-job.js', import.meta.url), 'utf8');
  assert.match(still, /scenePrompt = await withSeriesLooks\(scenePrompt, scene\.project_id\);/);
});

test('music-video takes perform with artist energy; episodes stay story-driven', async () => {
  const { ARTIST_ENERGY_RULE } = await import('../lib/generation/realism.js');
  const { tierVideoPayload, STANDARD_VIDEO_MODEL } = await import('../lib/generation/video-tiers.js');
  const { performPrompt } = await import('../lib/music/likeness.js');
  const mv = tierVideoPayload(STANDARD_VIDEO_MODEL, { prompt: 'x', image: 'i', duration: 5, episode: false }).prompt;
  const ep = tierVideoPayload(STANDARD_VIDEO_MODEL, { prompt: 'x', image: 'i', duration: 5, episode: true }).prompt;
  assert.ok(mv.includes(ARTIST_ENERGY_RULE));
  assert.ok(!ep.includes(ARTIST_ENERGY_RULE));
  assert.doesNotMatch(HUMAN_MOTION_RULE, /feet planted|calm five/);
  // Presence, not mugging (owner 2026-12-20: the swagger direction read as corny).
  assert.match(performPrompt(''), /star presence/);
  assert.doesNotMatch(performPrompt(''), /swagger|head nods|shoulders bounce/);
  assert.match(ARTIST_ENERGY_RULE, /never over-acting/);
  assert.ok(performPrompt('with fierce pride').length <= 130);
});

test('episodeShot is declared before the likeness block assigns it', () => {
  const src = readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.ok(src.indexOf('let episodeShot') < src.indexOf('episodeShot = project?.lane'), 'TDZ: every face-linked video would throw');
});
