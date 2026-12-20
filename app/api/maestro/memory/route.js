import { guard, insertRows, safeError, selectOne } from '../../../../lib/cinexvideo-server';
import { createSupabaseStore, EVENT_TYPES } from '../../../../lib/maestro/skill-memory.js';

// Persistent Maestro skill memory for signed-in creators. Off unless
// CINEX_MAESTRO_MEMORY=on (set only after the maestro_skill_memory migration
// is applied), so this route cannot touch production before approval.
const enabled = () => process.env.CINEX_MAESTRO_MEMORY === 'on';
const store = createSupabaseStore({ selectOne, insertRows });

export async function GET(request) {
  if (!enabled()) return safeError('Maestro memory is not enabled here.', 503);
  const { user, error } = await guard(request);
  if (error) return error;
  try {
    return Response.json({ memory: await store.load(user.id) });
  } catch (err) {
    console.error('maestro memory load', err);
    return safeError('Your Maestro memory could not be loaded.', 500);
  }
}

/** Record one learning event: { type, data }. Free; no credits involved. */
export async function POST(request) {
  if (!enabled()) return safeError('Maestro memory is not enabled here.', 503);
  const { user, error } = await guard(request);
  if (error) return error;
  try {
    const body = await request.json();
    if (!body || !EVENT_TYPES.includes(body.type)) return safeError('Unknown Maestro memory event.');
    const data = body.data && typeof body.data === 'object' ? body.data : {};
    return Response.json({ memory: await store.record(user.id, { type: body.type, data }) });
  } catch (err) {
    console.error('maestro memory record', err);
    return safeError('Your Maestro memory could not be saved.', 500);
  }
}
