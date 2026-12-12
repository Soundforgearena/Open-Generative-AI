import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { VIDEO_TIERS, DEFAULT_VIDEO_TIER, cleanVideoTier, projectVideoTier, tierVideoPayload, videoModelForTier, STANDARD_VIDEO_MODEL, PREMIUM_VIDEO_MODEL, BUDGET_VIDEO_MODEL } from '../lib/generation/video-tiers.js';
import { providerCostCents, speaksDialogue } from '../lib/billing/provider-pricing.js';
import { FAILOVER_CHAINS, remainingFallbacks } from '../lib/generation/failover.js';

test('three tiers, Standard by default', () => {
  assert.deepEqual(VIDEO_TIERS.map((t) => t.id), ['budget', 'standard', 'premium']);
  assert.equal(DEFAULT_VIDEO_TIER, 'standard');
  assert.equal(cleanVideoTier('nonsense'), 'standard');
  assert.equal(projectVideoTier({ visual_identity: { video_tier: 'premium' } }), 'premium');
  assert.equal(projectVideoTier(null), 'standard');
  assert.equal(videoModelForTier('budget'), BUDGET_VIDEO_MODEL);
  for (const t of VIDEO_TIERS) assert.ok(t.blurb.length < 120 && !/[A-Z][a-z]+ (Omni|Imagine|Seedance)/.test(t.blurb));
});

test('per-5 s 720p provider costs match the comparison shown to the owner', () => {
  const cost = (model, audio) => providerCostCents({ model, operation: 'video', durationSeconds: 5, resolution: '720p', audio });
  assert.equal(cost(BUDGET_VIDEO_MODEL, false), 13);
  assert.equal(cost(BUDGET_VIDEO_MODEL, true), 26);
  assert.equal(cost(STANDARD_VIDEO_MODEL, true), 35);
  assert.equal(cost(PREMIUM_VIDEO_MODEL, true), 70);
  for (const t of VIDEO_TIERS) assert.equal(speaksDialogue(t.model), true);
});

test('each tier model gets its own payload shape, with the line last', () => {
  const spoken = 'The character speaks this line clearly on camera, lips in sync: "Wrong night."';
  const base = { prompt: 'x'.repeat(3000), image: 'https://cdn/x.png', duration: 5, resolution: '720p', aspectRatio: '9:16', spoken };
  const g = tierVideoPayload(STANDARD_VIDEO_MODEL, base);
  assert.equal(g.first_frame_url, 'https://cdn/x.png');
  assert.equal(g.aspect_ratio, '9:16');
  assert.ok(g.prompt.endsWith(spoken) && g.prompt.length <= 2000);
  assert.equal('generate_audio' in g, false);
  const ep = tierVideoPayload(STANDARD_VIDEO_MODEL, { ...base, episode: true });
  assert.match(ep.prompt, /There is no music in this scene: nobody dances/);
  assert.ok(ep.prompt.endsWith(spoken) && ep.prompt.length <= 2000);
  const quiet = tierVideoPayload(STANDARD_VIDEO_MODEL, { ...base, spoken: '' });
  assert.match(quiet.prompt, /Nobody speaks, no music\.$/);
  const k = tierVideoPayload(PREMIUM_VIDEO_MODEL, base);
  assert.equal(k.image_url, 'https://cdn/x.png');
  assert.equal(k.generate_audio, true);
  const s = tierVideoPayload(BUDGET_VIDEO_MODEL, { ...base, spoken: '' });
  assert.equal(s.generate_audio, false);
  assert.equal(s.camera_fixed, false);
});

test('failover never costs more than the tier charged, and a speaking take stays speaking', () => {
  const rate = (m) => providerCostCents({ model: m, operation: 'video', durationSeconds: 5, resolution: '720p', audio: true });
  for (const primary of [STANDARD_VIDEO_MODEL, PREMIUM_VIDEO_MODEL]) {
    for (const option of FAILOVER_CHAINS[primary]) {
      if (option.speaks) assert.ok(rate(option.model) <= rate(primary), `${option.model} costs more than ${primary}`);
    }
    const left = remainingFallbacks({ primary_model: primary, speaking: true, input: { prompt: 'p', first_frame_url: 'u' } });
    assert.ok(left.length > 0 && left.every((o) => o.speaks));
  }
  const geminiInput = { prompt: 'p', first_frame_url: 'https://cdn/x.png', duration: 5, resolution: '720p', aspect_ratio: '16:9' };
  const seed = FAILOVER_CHAINS[STANDARD_VIDEO_MODEL][0].build(geminiInput, true);
  assert.equal(seed.image_url, 'https://cdn/x.png');
  assert.equal(seed.generate_audio, true);
});

test('the routes use the project tier end to end', async () => {
  const gen = await readFile(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.match(gen, /const project = await projectFor\(sc\.project_id\);\n\s+model = videoModelForTier\(projectVideoTier\(project\)\);\n\s+episodeShot = project\?\.lane !== 'music_video';/);
  assert.match(gen, /beatDanceFor\(sc, parseShotDirection\(sc\.shot_direction\)\.dance, episodeShot \? 'episode' : 'music_video'\)/);
  assert.match(gen, /tierVideoPayload\(model, \{/);
  assert.match(gen, /speaking: Boolean\(spoken\)/);
  const projects = await readFile(new URL('../app/api/projects/route.js', import.meta.url), 'utf8');
  assert.match(projects, /video_tier: cleanVideoTier\(body\.video_tier/);
  const ui = await readFile(new URL('../components/DemoProjectBuilder.js', import.meta.url), 'utf8');
  assert.match(ui, /<VideoTierPicker value=\{values\.videoTier\}/);
  assert.equal((ui.match(/video_tier: values\.videoTier/g) || []).length, 3);
  const migration = await readFile(new URL('../supabase/migrations/20261212180000_video_quality_tiers.sql', import.meta.url), 'utf8');
  assert.match(migration, /gemini-omni-flash-1-2-image-to-video/);
  assert.match(migration, /grok-imagine-video-1-5-image-to-video/);
});
