import { guard, insertRows, selectRows, safeError } from '../../../lib/cinexvideo-server';
import { assetRows, sceneRows } from '../../../lib/director/plan-rows.js';
import { cleanVideoTier } from '../../../lib/generation/video-tiers.js';

/** List the signed-in user's projects. */
export async function GET(request) {
  const { user, error } = await guard(request);
  if (error) return error;
  const projects = await selectRows(
    'projects',
    { owner_id: `eq.${user.id}`, order: 'updated_at.desc', limit: 50 },
    'id,lane,title,logline,status,updated_at'
  );
  return Response.json({ projects });
}

/**
 * Create a project. When an AI Director plan is supplied the whole production
 * bible is persisted in one shot: scenes, characters, outfits and locations.
 */
export async function POST(request) {
  const { user, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  try {
    const body = await request.json();
    const lane = body.lane === 'music_video' ? 'music_video' : 'episode';
    const plan = body.plan || null;

    const created = await insertRows('projects', {
      owner_id: user.id,
      lane,
      title: plan?.creative_title || body.title || 'Untitled project',
      logline: plan?.logline || null,
      // The video quality picked on the Start page (Standard if none).
      visual_identity: { ...(plan?.visual_identity || {}), video_tier: cleanVideoTier(body.video_tier ?? plan?.visual_identity?.video_tier) },
      director_plan: plan,
      status: plan ? 'in_production' : 'draft',
    });
    if (!created.ok || !created.data?.[0]) return safeError('Project could not be created.', 500);
    const project = created.data[0];

    if (plan?.scenes?.length) await insertRows('scenes', sceneRows(plan, project.id, lane));
    const assets = assetRows(plan, project.id);
    if (assets.length) await insertRows('project_assets', assets);

    return Response.json({ project_id: project.id }, { status: 201 });
  } catch (err) {
    console.error('projects route', err);
    return safeError('Project could not be created.', 500);
  }
}
