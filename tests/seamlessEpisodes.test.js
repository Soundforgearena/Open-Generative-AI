import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CONTINUE_RULE,
  chosenTake,
  findHandoff,
  flowsOn,
  handoffStale,
  isHandoff,
  isHandoffFor,
  lastFrame,
  makeHandoff,
  sceneBefore,
} from '../lib/continuity/handoff.js';
import { parseShotDirection, sanitizeControls, serializeShotDirection } from '../lib/studio/studio-model.js';
import { EPISODE_FLOW_BRIEF, SERIES_FLOW_BRIEF } from '../lib/director/plan-normalize.js';
import { seriesContextText, seriesEpisodesFromProjects } from '../lib/director/series.js';

const env = {
  STORAGE_S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
  STORAGE_S3_BUCKET: 'cinexvideo-media',
  STORAGE_S3_ACCESS_KEY_ID: 'AKID',
  STORAGE_S3_SECRET_ACCESS_KEY: 'SECRET',
};

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('every episode scene flows from the last one unless marked as a cut', () => {
  assert.equal(parseShotDirection('').flow, 'continue');
  assert.equal(flowsOn(null), true);
  assert.equal(flowsOn('old free-text notes'), true);
  assert.equal(flowsOn(serializeShotDirection({ flow: 'cut' })), false);
  assert.equal(sanitizeControls({ flow: 'weird' }).flow, 'continue');
});

test('hand-off frames are named after the take they came from', () => {
  const ref = 'media:r2/stills/o/p/s/handoff-v2.jpg';
  const signed = 'https://acct.r2.cloudflarestorage.com/cinexvideo-media/stills/o/p/s/handoff-v2.jpg?X-Amz-Signature=abc';
  assert.ok(isHandoff(ref));
  assert.ok(isHandoff(signed));
  assert.ok(isHandoffFor(signed, 'v2'));
  assert.equal(isHandoffFor(signed, 'v3'), false);
  assert.equal(isHandoff('https://cdn.example.com/still.jpg'), false);
});

test('the take used is the newest finished one, as in the finished video', () => {
  const versions = [
    { id: 'a', scene_id: 's1', version: 1, status: 'completed', output_url: 'x' },
    { id: 'b', scene_id: 's1', version: 3, status: 'pending', output_url: null },
    { id: 'c', scene_id: 's1', version: 2, status: 'completed', output_url: 'y' },
  ];
  assert.equal(chosenTake(versions, 's1').id, 'c');
  assert.equal(chosenTake(versions, 's2'), null);
  const scenes = [{ id: 's1', position: 1 }, { id: 's2', position: 2 }, { id: 's3', position: 3 }];
  assert.equal(sceneBefore(scenes, scenes[2]).id, 's2');
  assert.equal(sceneBefore(scenes, scenes[0]), null);
});

function fakeDb({ projects, scenes, versions }) {
  const match = (row, filters) => Object.entries(filters).every(([k, v]) => {
    if (['order', 'limit'].includes(k)) return true;
    const want = String(v).replace(/^eq\./, '');
    if (k === 'visual_identity->series->>id') return row.visual_identity?.series?.id === want;
    if (k === 'visual_identity->series->>episode_number') return String(row.visual_identity?.series?.episode_number) === want;
    return String(row[k]) === want;
  });
  const tables = { projects, scenes, scene_versions: versions };
  const selectRows = async (table, filters) => {
    let rows = tables[table].filter((r) => match(r, filters));
    if (filters.order) {
      const [field, dir] = filters.order.split('.');
      rows = rows.slice().sort((a, b) => (dir === 'desc' ? b[field] - a[field] : a[field] - b[field]));
    }
    return filters.limit ? rows.slice(0, filters.limit) : rows;
  };
  const selectOne = async (table, filters) => (await selectRows(table, filters))[0] || null;
  return { selectOne, selectRows };
}

const series = { id: 'ser', episode_number: 2 };
const world = () => ({
  projects: [
    { id: 'ep1', owner_id: 'u', lane: 'episode', visual_identity: { series: { id: 'ser', episode_number: 1 } } },
    { id: 'ep2', owner_id: 'u', lane: 'episode', visual_identity: { series } },
    { id: 'mv', owner_id: 'u', lane: 'music_video', visual_identity: {} },
  ],
  scenes: [
    { id: 'e1s1', project_id: 'ep1', position: 1, title: 'Bus stop' },
    { id: 'e1s2', project_id: 'ep1', position: 2, title: 'The call' },
    { id: 'e2s1', project_id: 'ep2', position: 1, title: 'Run' },
    { id: 'e2s2', project_id: 'ep2', position: 2, title: 'Door', shot_direction: '' },
    { id: 'e2s3', project_id: 'ep2', position: 3, title: 'Cut away', shot_direction: serializeShotDirection({ flow: 'cut' }) },
    { id: 'm1', project_id: 'mv', position: 1 },
    { id: 'm2', project_id: 'mv', position: 2 },
  ],
  versions: [
    { id: 'v-e1s2', scene_id: 'e1s2', version: 1, status: 'completed', output_url: 'media:r2/takes/u/ep1/e1s2/v.mp4' },
    { id: 'v-e2s1', scene_id: 'e2s1', version: 2, status: 'completed', output_url: 'media:r2/takes/u/ep2/e2s1/v.mp4' },
    { id: 'v-m1', scene_id: 'm1', version: 1, status: 'completed', output_url: 'media:r2/takes/u/mv/m1/v.mp4' },
  ],
});

test('a scene continues from the scene before it, and episode 2 from the end of episode 1', async () => {
  const db = fakeDb(world());
  const inside = await findHandoff('e2s2', db);
  assert.equal(inside.take.id, 'v-e2s1');
  assert.equal(inside.label, 'Scene 1 (Run)');
  const across = await findHandoff('e2s1', db);
  assert.equal(across.take.id, 'v-e1s2');
  assert.equal(across.episode, 1);
  assert.equal(across.label, 'the end of Episode 1');
  assert.equal(await findHandoff('e2s3', db), null, 'a deliberate cut gets its own picture');
  assert.equal(await findHandoff('m2', db), null, 'music videos are cut to the song, never chained');
  assert.equal(await findHandoff('e1s1', db), null, 'the very first scene has nothing before it');
});

test('a scene whose previous scene has no take yet makes a normal picture', async () => {
  const w = world();
  w.versions = w.versions.filter((v) => v.id !== 'v-e2s1');
  assert.equal(await findHandoff('e2s2', fakeDb(w)), null);
});

test('the hand-off frame is the real last frame of the take (real ffmpeg)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'handoff-test-'));
  try {
    const video = path.join(dir, 'take.mp4');
    // 2 s of red, then the final 0.2 s blue: the hand-off frame must be blue.
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x64:r=30:d=2', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=30:d=0.2',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]', '-pix_fmt', 'yuv420p', '-y', video]);
    const jpg = await lastFrame(video, path.join(dir, 'last.jpg'));
    assert.ok(jpg.length > 64);
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, 'last.jpg'), '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.ok(rgb[2] > 180 && rgb[0] < 60, `expected blue, got ${[...rgb]}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('makeHandoff stores the frame under the take id and reuses it on a retry', async () => {
  const link = { project: { id: 'ep2', owner_id: 'u' }, scene: { id: 'e2s2' }, take: { id: 'v-e2s1', output_url: 'https://cdn.example.com/take.mp4' } };
  const calls = [];
  let stored = false;
  const fetchImpl = async (url, { method }) => {
    calls.push(method);
    if (method === 'HEAD') return { ok: stored, headers: new Map([['content-length', stored ? '5000' : '0']]) };
    if (method === 'PUT') { stored = true; return { ok: true }; }
    throw new Error('unexpected');
  };
  let grabbed = 0;
  const deps = { env, fetchImpl, fetchTake: async () => {}, grab: async () => { grabbed += 1; return Buffer.alloc(5000); } };
  const ref = await makeHandoff(link, deps);
  assert.equal(ref, 'media:r2/stills/u/ep2/e2s2/handoff-v-e2s1.jpg');
  assert.deepEqual(calls, ['HEAD', 'PUT']);
  assert.equal(await makeHandoff(link, deps), ref);
  assert.equal(grabbed, 1, 'a retry reuses the stored frame');
  assert.equal(await makeHandoff(link, { ...deps, env: {} }), null, 'no storage: fall back to a normal picture');
  assert.equal(await makeHandoff(link, { ...deps, fetchImpl: async () => ({ ok: false, headers: new Map() }), grab: async () => { throw new Error('bad video'); } }), null, 'never throws');
});

test('the Studio flags a scene whose previous scene was remade', () => {
  const prev = { id: 's1', versions: [{ id: 'v1', version: 1, status: 'completed', output_url: 'x' }, { id: 'v2', version: 2, status: 'completed', output_url: 'y' }] };
  const linked = { shot_direction: '', keyframe_url: 'https://r2/stills/o/p/s2/handoff-v2.jpg?sig' };
  const old = { shot_direction: '', keyframe_url: 'https://r2/stills/o/p/s2/handoff-v1.jpg?sig' };
  assert.equal(handoffStale(linked, prev), false);
  assert.equal(handoffStale(old, prev), true);
  assert.equal(handoffStale({ ...old, shot_direction: serializeShotDirection({ flow: 'cut' }) }, prev), false);
  assert.equal(handoffStale(old, { id: 's1', versions: [] }), false, 'nothing to link to yet');
});

test('takes that start from a hand-off frame are told to carry on without a cut', () => {
  assert.match(CONTINUE_RULE, /exact last moment of the previous shot/);
  const route = read('../app/api/generate/route.js');
  assert.match(route, /continuing \? `\$\{CONTINUE_RULE\}/);
  assert.match(route, /makeHandoff\(link\)/);
  const still = read('../lib/generation/still-job.js');
  assert.match(still, /credits_required: 0/);
});

test('the Director writes episodes as one continuous flow, and episodes into each other', () => {
  assert.match(EPISODE_FLOW_BRIEF, /exact frame the previous scene ended on/);
  assert.match(SERIES_FLOW_BRIEF, /PREVIOUS EPISODE ENDS ON/);
  const route = read('../app/api/director/route.js');
  assert.match(route, /episodeLane \? ` \$\{EPISODE_FLOW_BRIEF\}`/);
  const episodes = seriesEpisodesFromProjects([
    { id: 'a', visual_identity: { series: { episode_number: 1 } }, director_plan: { scenes: [{ prompt: 'Maya at the bus stop.' }, { prompt: 'Maya steps onto the empty bus as the doors hiss shut.' }] } },
    { id: 'b', visual_identity: { series: { episode_number: 2 } }, director_plan: { scenes: [] } },
  ]);
  const ctx = seriesContextText({ title: 'Last Bus', bible: {}, episodes, episodeNumber: 2 });
  assert.match(ctx, /PREVIOUS EPISODE ENDS ON .*Maya steps onto the empty bus/);
  assert.doesNotMatch(seriesContextText({ title: 'Last Bus', bible: {}, episodes, episodeNumber: 1 }), /PREVIOUS EPISODE ENDS ON/);
});

test('a single scene downloads exactly as made, so its last frame still matches the next scene', async () => {
  const { renderFinishedVideo } = await import('../lib/exports/render-video.js');
  const dir = mkdtempSync(path.join(tmpdir(), 'scene-dl-'));
  try {
    const take = path.join(dir, 'take.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=0.2',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]', '-pix_fmt', 'yuv420p', '-y', take]);
    const out = await renderFinishedVideo({ takes: [{ localFile: take, duration: 0 }], watermark: false, audioMix: 'duck', editorPass: false });
    try {
      const jpg = await lastFrame(out.file, path.join(dir, 'end.jpg'));
      assert.ok(jpg.length > 64);
      const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, 'end.jpg'), '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      assert.ok(rgb[2] > 180 && rgb[0] < 60, `expected the take's own blue last frame, got ${[...rgb]}`);
      assert.ok(Math.abs(out.duration - 1.2) < 0.1, 'the whole take, nothing trimmed or held');
    } finally {
      await out.cleanup();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('single-scene downloads are for episodes: free with watermark, paid without, never the Final cut', () => {
  const route = read('../app/api/exports/video/route.js');
  assert.match(route, /Single-scene downloads are for episodes/);
  assert.match(route, /editorPass: !single/);
  assert.match(route, /const soundtrackUrl = !single/);
  assert.match(route, /const saving = !single/);
  assert.match(route, /'scene', single\.id/, 'a paid scene is its own purchase, re-downloadable for 7 days');
  const studio = read('../components/studio/Studio.js');
  assert.match(studio, /Download this scene/);
  assert.match(studio, /project\.lane !== 'music_video' && scene && \(scene\.versions/);
});

test('no-watermark scenes: 20 credits each, never more than the episode, free once the episode is bought', async () => {
  const { sceneCleanCredits, spentOnScenes, episodePaid, sceneKeyPrefix, episodeKeyPrefix } = await import('../lib/exports/scene-pricing.js');
  assert.equal(sceneCleanCredits({ episodePrice: 80 }), 20);
  const rows = (n) => Array.from({ length: n }, () => ({ status: 'settled', settled_credits: 20 }));
  assert.equal(sceneCleanCredits({ episodePrice: 80, spent: spentOnScenes(rows(3)) }), 20);
  assert.equal(sceneCleanCredits({ episodePrice: 80, spent: spentOnScenes(rows(4)) }), 0, 'the 5th and 6th scenes are free');
  assert.equal(sceneCleanCredits({ episodePrice: 80, spent: 70 }), 10, 'the last one only tops up to the episode price');
  assert.equal(spentOnScenes([{ status: 'released', credits: 20 }, { status: 'reserved', credits: 20 }]), 0, 'only completed purchases count');
  assert.equal(sceneCleanCredits({ episodePrice: 80, paidEpisode: episodePaid([{ status: 'settled', settled_credits: 80 }]) }), 0);
  assert.equal(episodePaid([], { clean: true }), true, 'a clean Final cut means the episode was bought');
  assert.equal(episodePaid([{ status: 'released', credits: 80 }]), false);
  assert.equal(sceneKeyPrefix('p1'), 'clean-scene:p1:');
  assert.equal(episodeKeyPrefix('p1'), 'clean-export:p1:');
  const route = read('../app/api/exports/video/route.js');
  assert.match(route, /if \(clean && single && episodePrice > 0\)/);
  assert.match(route, /legacyKey/, 'cuts paid under the old key still re-download free');
});

test('re-linking at video time never makes a finished scene look unmade after a refresh', () => {
  const route = read('../app/api/generate/route.js');
  const relink = route.slice(route.indexOf('const ref = await makeHandoff(link);'), route.indexOf('notices.push(`This scene now starts'));
  assert.match(relink, /keyframe_url: ref, keyframe_approved: true \}/);
  assert.doesNotMatch(relink, /keyframe_at:/);
});
