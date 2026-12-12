import { guard, insertRows, safeError, selectOne, selectRows, updateRows } from '../../../lib/cinexvideo-server';
import { normalizeDirectorPlan } from '../../../lib/director/plan-normalize.js';
import { addEpisode, createSeries, listSeries, saveEpisodePlan } from '../../../lib/series-store.js';

const db = { selectRows, selectOne, insertRows, updateRows };

/** The signed-in user's series, with the bible and every episode. */
export async function GET(request) {
  const { user, error } = await guard(request);
  if (error) return error;
  try {
    return Response.json({ series: await listSeries(db, user.id) });
  } catch (err) {
    console.error('series list', err);
    return safeError('Your series could not be loaded.', 500);
  }
}

/**
 * Free bookkeeping for series (the Director calls themselves are charged on
 * /api/director, with the price shown first):
 *  - create: save a planned series as one draft project per episode
 *  - add_episode: add an episode to a series (or start a series from a project)
 *  - save_episode: save a planned episode's scenes and update the series bible
 */
export async function POST(request) {
  const { user, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object') return safeError('Series input must be an object.');
    let result;
    if (body.action === 'create') {
      result = await createSeries(db, user.id, body.series, body.settings);
    } else if (body.action === 'add_episode') {
      result = await addEpisode(db, user.id, { seriesId: body.series_id, projectId: body.project_id, title: body.title });
    } else if (body.action === 'save_episode') {
      result = await saveEpisodePlan(db, user.id, body.project_id, normalizeDirectorPlan(body.plan));
    } else {
      return safeError('That series action is not available.');
    }
    if (result.error) return safeError(result.error, result.status || 400);
    return Response.json(result, { status: body.action === 'save_episode' ? 200 : 201 });
  } catch (err) {
    console.error('series route', err);
    return safeError('The series could not be updated.', 500);
  }
}
