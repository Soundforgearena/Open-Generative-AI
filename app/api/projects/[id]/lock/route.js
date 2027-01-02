import { guard, selectOne, selectRows, updateRows, safeError } from '../../../../../lib/cinexvideo-server';
import { canWrite } from '../../../../../lib/studio/access';
import { lockState } from '../../../../../lib/exports/lock-state.js';
import { lyricSignature } from '../../../../../lib/exports/lyric-overlay.js';
import { adoptFinishedTake } from '../../../../../lib/generation/adopt-take.js';
import { rateLimit } from '../../../../../lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * "Lock in scenes": every scene in the timeline gets the take the finished
 * video will use (its newest finished take, or the one the creator chose)
 * set as its scene take. Free; nothing is generated. Returns the lock state.
 */
export async function POST(request, { params }) {
  const { user, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  const limited = rateLimit(`lock:${user.id}`, { limit: 20, windowMs: 60_000 });
  if (limited) return limited;
  const { id } = await params;
  const project = id ? await selectOne('projects', { id: `eq.${id}` }, 'id,owner_id,lane,visual_identity,director_plan') : null;
  if (!canWrite(project, { user })) return safeError('Project not found.', 404);

  const scenes = await selectRows('scenes', { project_id: `eq.${project.id}`, order: 'position.asc' }, 'id,position,title,status,duration_seconds,start_ms,end_ms,lip_sync');
  if (!scenes.length) return safeError('Add scenes first.', 409);
  const versions = await selectRows(
    'scene_versions',
    { scene_id: `in.(${scenes.map((s) => s.id).join(',')})`, status: 'eq.completed' },
    'id,scene_id,version,status,output_url,approved,kind'
  );
  const audio = await selectRows('project_assets', { project_id: `eq.${project.id}`, kind: 'eq.audio', order: 'created_at.desc', limit: '1' }, 'id');
  const before = lockState(scenes, versions, { lyrics: lyricSignature(project, audio[0]?.id) });
  if (before.missing.length) {
    return Response.json({ error: `Every scene needs a video before it can be locked in. Still needs one: ${before.missing.join(', ')}.`, missing: before.missing }, { status: 409 });
  }
  for (const take of before.takes.filter((t) => before.unlocked.includes(t.scene_id))) {
    const version = versions.find((v) => v.id === take.version_id)?.version;
    await adoptFinishedTake({ sceneId: take.scene_id, version, updateRows });
  }
  return Response.json({ locked: true, scenes: scenes.length, changed: before.unlocked.length, cut: before.cut });
}
