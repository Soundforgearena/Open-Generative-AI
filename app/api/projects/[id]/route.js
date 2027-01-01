import {
  guard,
  selectOne,
  selectRows,
  updateRows,
  deleteRows,
  createSignedDownloadUrl,
  safeError,
} from '../../../../lib/cinexvideo-server';
import { canRead, canWrite } from '../../../../lib/studio/access';
import { resolveMedia } from '../../../../lib/storage/media.js';
import { finalCutView } from '../../../../lib/storage/final-cut.js';
import { cleanVideoTier } from '../../../../lib/generation/video-tiers.js';
import { lyricSignature, lyricVideoReady } from '../../../../lib/exports/lyric-overlay.js';
import { cleanLyricStyle, lyricsTimed } from '../../../../lib/music/lyric-video.js';
import { lockState } from '../../../../lib/exports/lock-state.js';

const BUCKET = 'cinexvideo-references';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Owner can change it; the super admin may open it read-only for support.
async function ownedProject(id, user, superAdmin, mode = 'write') {
  const project = await selectOne('projects', { id: `eq.${id}` });
  if (!project) return null;
  const ok = mode === 'read' ? canRead(project, { user, superAdmin }) : canWrite(project, { user });
  return ok ? project : null;
}

/** Full project payload: scenes with their takes, plus the reference library. */
export async function GET(request, { params }) {
  const { user, superAdmin, error } = await guard(request);
  if (error) return error;
  const { id } = await params;
  if (!UUID_RE.test(id || '')) return safeError('Invalid project id.', 400);

  const project = await ownedProject(id, user, superAdmin, 'read');
  if (!project) return safeError('Project not found.', 404);

  const scenes = await selectRows('scenes', { project_id: `eq.${id}`, order: 'position.asc' });
  const assets = await selectRows('project_assets', { project_id: `eq.${id}`, order: 'created_at.asc' });
  // Generations still running at the provider, so a refreshed studio can
  // pick up where it left off instead of losing the job.
  const activeJobs = await selectRows(
    'generation_requests',
    { project_id: `eq.${id}`, status: 'in.(queued,running)', provider_request_id: 'not.is.null', order: 'created_at.asc' },
    'provider_request_id,scene_id,created_at'
  );

  const versions = scenes.length
    ? await selectRows('scene_versions', {
        scene_id: `in.(${scenes.map((scene) => scene.id).join(',')})`,
        order: 'version.desc',
      })
    : [];

  // The song in use is the newest upload (the same one the download uses).
  const songId = assets.filter((a) => a.kind === 'audio').at(-1)?.id || null;
  const lock = lockState(scenes, versions, { lyrics: lyricSignature(project, songId) });

  // References live in a private bucket; hand back short-lived signed URLs only.
  const library = await Promise.all(
    assets.map(async (asset) => ({
      ...asset,
      preview_url: asset.storage_path ? await createSignedDownloadUrl(BUCKET, asset.storage_path) : null,
    }))
  );

  return Response.json({
    project: {
      id: project.id,
      lane: project.lane,
      title: project.title,
      logline: project.logline,
      visual_identity: project.visual_identity,
      status: project.status,
      updated_at: project.updated_at,
      music: project.director_plan?.music || null,
      has_lyrics: Boolean(String(project.director_plan?.lyrics || '').trim()),
      // Animated lyrics on the finished video: offered here, and timed yet?
      lyric_video: { available: project.lane === 'music_video' && lyricVideoReady(), timed: lyricsTimed(project, songId) },
      // Latest finished video, with 15-minute links to watch or download it.
      final_cut: finalCutView(project.final_cut, project.title),
      // "Lock in scenes": every scene's take for the finished video is chosen.
      lock: { locked: lock.locked, unlocked: lock.unlocked, missing: lock.missing, cut: lock.cut },
    },
    active_jobs: activeJobs.map((job) => ({ request_id: job.provider_request_id, scene_id: job.scene_id, started_at: job.created_at })),
    // Takes and stills kept in our storage get 15-minute signed links; the
    // Studio reloads the project to refresh them (never stored or logged).
    scenes: scenes.map((scene) => ({
      ...scene,
      keyframe_url: resolveMedia(scene.keyframe_url),
      versions: versions
        .filter((version) => version.scene_id === scene.id)
        .map((version) => ({ ...version, output_url: resolveMedia(version.output_url), thumbnail_url: resolveMedia(version.thumbnail_url) })),
    })),
    assets: library,
    // The super admin can open any project for support, but only its owner edits it.
    read_only: !canWrite(project, { user }),
  });
}

/** Rename a project, change lane, or archive it. */
export async function PATCH(request, { params }) {
  const { user, error } = await guard(request);
  if (error) return error;
  const { id } = await params;
  if (!UUID_RE.test(id || '')) return safeError('Invalid project id.', 400);
  if (!(await ownedProject(id, user, false, 'write'))) return safeError('Project not found.', 404);

  const body = await request.json();
  const patch = {};
  if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim().slice(0, 200);
  if (['draft', 'in_production', 'delivered', 'archived'].includes(body.status)) patch.status = body.status;
  if (body.visual_identity && typeof body.visual_identity === 'object' && !Array.isArray(body.visual_identity)) {
    const current = await selectOne('projects', { id: `eq.${id}` }, 'visual_identity');
    const next = { ...(current?.visual_identity || {}) };
    const vi = body.visual_identity;
    if (['16:9', '9:16', '1:1', '4:5', '21:9'].includes(vi.aspect_ratio)) next.aspect_ratio = vi.aspect_ratio;
    if (typeof vi.style === 'string') next.style = vi.style.slice(0, 120);
    if (typeof vi.style_notes === 'string') next.style_notes = vi.style_notes.slice(0, 1000);
    // Words signs and posters may show (real words only; see director/signage).
    if (typeof vi.sign_text === 'string') next.sign_text = vi.sign_text.replace(/[\u0000-\u001f<>]/g, '').slice(0, 120);
    // Character continuity for made-up characters (on unless set to false).
    if (typeof vi.match_characters === 'boolean') next.match_characters = vi.match_characters;
    // Video quality can be changed at any time; it applies to takes made after.
    if (typeof vi.video_tier === 'string') next.video_tier = cleanVideoTier(vi.video_tier);
    // Animated lyrics on the finished music video (off unless chosen).
    if (typeof vi.lyric_style === 'string') next.lyric_style = cleanLyricStyle(vi.lyric_style);
    if (Array.isArray(vi.style_tags)) next.style_tags = vi.style_tags.map((t) => String(t).slice(0, 32)).slice(0, 12);
    patch.visual_identity = next;
  }
  if (!Object.keys(patch).length) return safeError('Nothing to update.');

  const updated = await updateRows('projects', { id: `eq.${id}` }, patch);
  if (!updated.ok) return safeError('Project could not be updated.', 500);
  return Response.json({ project: updated.data?.[0] || null });
}

/**
 * Delete a project for good: its scenes, takes and reference library go with
 * it (the database cascades). Billing records stay; generation history keeps
 * the row with no project. Stored video files are left for the admin orphan
 * report rather than removed here. Only the owner can delete, never while a
 * picture or video is still being made (that would charge for nothing).
 */
export async function DELETE(request, { params }) {
  const { user, error } = await guard(request);
  if (error) return error;
  const { id } = await params;
  if (!UUID_RE.test(id || '')) return safeError('Invalid project id.', 400);
  if (!(await ownedProject(id, user, false, 'write'))) return safeError('Project not found.', 404);

  const body = await request.json().catch(() => ({}));
  if (body.confirm !== true) return safeError('Confirm that this project should be deleted.', 400);

  const running = await selectRows(
    'generation_requests',
    { project_id: `eq.${id}`, status: 'in.(queued,running)', limit: 1 },
    'id'
  );
  const generating = await selectRows('scenes', { project_id: `eq.${id}`, status: 'eq.generating', limit: 1 }, 'id');
  if (running.length || generating.length) {
    return safeError('Something is still being made in this project. Delete it once that finishes.', 409);
  }

  const removed = await deleteRows('projects', { id: `eq.${id}`, owner_id: `eq.${user.id}` });
  if (!removed.ok) return safeError('Project could not be deleted.', 500);
  return Response.json({ deleted: id });
}
