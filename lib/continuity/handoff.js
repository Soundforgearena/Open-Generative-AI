// Seamless episodes: every scene starts exactly where the one before it ended.
//
// Creators download scenes and episodes one by one and post them as a
// running series, so a scene must pick up on the very frame the last one
// stopped on. The server does this with a "hand-off frame": the last frame of
// the previous scene's take (the same take the finished video uses) becomes
// the next scene's first frame. It costs nothing (no AI picture is made) and
// the video model then continues the action from it.
//
//   - Scene 2+ of an episode continue from the scene before them.
//   - Scene 1 of a series episode continues from the last scene of the
//     previous episode, so episodes flow into each other too.
//   - A scene the creator marks as a deliberate cut ("New shot") is left alone.
//   - Music videos are cut to the song and are never chained.
// A hand-off frame is stored under a name that holds the take's id, so the
// Studio can tell when the previous scene was remade and the link is stale.

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MEDIA_REF, mediaKey, resolveMedia, storageOn } from '../storage/media.js';
import { presignUrl } from '../storage/provider.js';
import { download } from '../exports/render-video.js';

import { chosenTake, flowsOn, handoffName, sceneBefore } from './handoff-rules.js';

export * from './handoff-rules.js';

const label = (scene, episode = null) => `${episode ? `the end of Episode ${episode}` : `Scene ${scene.position}`}${scene.title && !episode ? ` (${scene.title})` : ''}`;

/**
 * Where this scene continues from: { take, from: scene, label, episode } or
 * null when it doesn't continue (music video, deliberate cut, nothing before
 * it, or the scene before it has no finished take yet).
 */
export async function findHandoff(sceneId, { selectOne, selectRows }) {
  const scene = await selectOne('scenes', { id: `eq.${sceneId}` }, 'id,project_id,position,title,shot_direction,keyframe_url');
  if (!scene || !flowsOn(scene.shot_direction)) return null;
  const project = await selectOne('projects', { id: `eq.${scene.project_id}` }, 'id,owner_id,lane,visual_identity');
  if (!project || project.lane === 'music_video') return null;
  const siblings = await selectRows('scenes', { project_id: `eq.${project.id}`, order: 'position.asc' }, 'id,position,title');
  let from = sceneBefore(siblings, scene);
  let episode = null;
  if (!from) {
    // First scene of a series episode: the previous episode's last scene.
    const series = project.visual_identity?.series;
    const number = Number(series?.episode_number);
    if (!series?.id || !(number > 1)) return null;
    const prev = await selectRows('projects', {
      owner_id: `eq.${project.owner_id}`,
      'visual_identity->series->>id': `eq.${series.id}`,
      'visual_identity->series->>episode_number': `eq.${number - 1}`,
      limit: 1,
    }, 'id').catch(() => []);
    if (!prev?.[0]?.id) return null;
    const last = await selectRows('scenes', { project_id: `eq.${prev[0].id}`, order: 'position.desc', limit: 1 }, 'id,position,title').catch(() => []);
    from = last?.[0] || null;
    episode = number - 1;
  }
  if (!from) return null;
  const versions = await selectRows('scene_versions', { scene_id: `eq.${from.id}`, order: 'version.desc', limit: 10 }, 'id,scene_id,version,status,output_url');
  const take = chosenTake(versions, from.id);
  if (!take) return null;
  return { scene, project, from, take, episode, label: label(from, episode) };
}

function ffmpeg(args, timeoutMs = 90_000) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err.slice(-300)}`)); });
  });
}

/** The very last frame of a video file, as a high-quality JPEG. */
export async function lastFrame(videoFile, outFile) {
  // Seek near the end, then keep overwriting one image: what is left is the final frame.
  await ffmpeg(['-v', 'error', '-sseof', '-1.5', '-i', videoFile, '-an', '-q:v', '2', '-update', '1', '-y', outFile]);
  return readFile(outFile);
}

/**
 * Makes (or reuses) the hand-off frame for a link found by findHandoff and
 * returns its stored reference, or null if it can't be made (storage off,
 * take unreadable). Never throws: the caller falls back to a normal still.
 */
export async function makeHandoff(link, { fetchImpl = fetch, env = process.env, fetchTake = download, grab = lastFrame } = {}) {
  if (!link?.take?.output_url || !storageOn(env)) return null;
  const key = `${mediaKey({ kind: 'stills', ownerId: link.project.owner_id, projectId: link.project.id, sceneId: link.scene.id, name: handoffName(link.take.id) })}.jpg`;
  const ref = `${MEDIA_REF}${key}`;
  let dir = null;
  try {
    // Made before (a retry, or a remake of this scene): reuse it.
    const head = await fetchImpl(presignUrl('HEAD', key, { env, expiresIn: 300 }), { method: 'HEAD', signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (head?.ok && Number(head.headers.get('content-length')) > 64) return ref;
    const source = resolveMedia(link.take.output_url, { env, expiresIn: 900 });
    if (!source) return null;
    dir = await mkdtemp(path.join(tmpdir(), 'cinex-handoff-'));
    const video = path.join(dir, 'take.mp4');
    await fetchTake(source, video);
    const body = await grab(video, path.join(dir, 'last.jpg'));
    if (!body || body.length < 64) return null;
    const put = await fetchImpl(presignUrl('PUT', key, { env, expiresIn: 900 }), {
      method: 'PUT', body, headers: { 'content-type': 'image/jpeg' }, signal: AbortSignal.timeout(60_000),
    });
    return put.ok ? ref : null;
  } catch (error) {
    console.warn('hand-off frame failed', String(error?.message || error).slice(0, 200));
    return null;
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
