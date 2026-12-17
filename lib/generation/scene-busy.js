// One scene, one job at a time, across every device. If a scene already has
// a picture or video being made (from this browser or another one), a second
// request is refused before anything is charged, so switching devices never
// pays twice for the same scene.

const WINDOW_MS = { image: 10 * 60 * 1000, video: 2 * 60 * 60 * 1000 };

// A picture is made inside one server request, which keeps its job row fresh
// (STILL_HEARTBEAT_MS). If the server restarts mid-request (a deploy), the row
// stops being refreshed; after STALE_IMAGE_MS it no longer locks the scene, so
// "Remake this scene" works again instead of saying it is already being made
// for the next 10 minutes. The dead job's credit hold is released too.
export const STILL_HEARTBEAT_MS = 20_000;
export const STALE_IMAGE_MS = 75_000;

export function isStaleImageJob(row, now = Date.now()) {
  if (!row || row.operation !== 'image' || row.status !== 'running') return false;
  const seen = Date.parse(row.updated_at || row.created_at || '');
  return Number.isFinite(seen) && now - seen > STALE_IMAGE_MS;
}

export const SCENE_BUSY_MESSAGE = 'This scene is already being made, on this device or another one. You were not charged; it will show here when it is ready.';

/** ops: generation_requests.operation values that count as "the same work". */
export async function sceneBusy(selectRows, sceneId, ops, now = Date.now(), { updateRows = null, callRpc = null } = {}) {
  if (!sceneId || !ops?.length) return null;
  const windowMs = ops.includes('image') ? WINDOW_MS.image : WINDOW_MS.video;
  const rows = await selectRows(
    'generation_requests',
    {
      scene_id: `eq.${sceneId}`,
      status: 'in.(queued,running)',
      operation: `in.(${ops.join(',')})`,
      created_at: `gte.${new Date(now - windowMs).toISOString()}`,
      order: 'created_at.desc',
      limit: '5',
    },
    'id,operation,status,created_at,updated_at,idempotency_key,reservation_reference'
  );
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    if (!isStaleImageJob(row, now)) return row;
    // Lost with a restarted server: free it so the scene can be made again.
    if (updateRows) {
      await updateRows('generation_requests', { id: `eq.${row.id}`, status: 'eq.running' }, { status: 'released', error_note: 'worker_lost' }).catch(() => {});
    }
    if (callRpc && row.reservation_reference) {
      await callRpc('release_reservation_v2', { p_reservation_id: row.reservation_reference, p_reason: 'worker_lost' }).catch(() => {});
    }
  }
  return null;
}

export function sceneBusyResponse() {
  return Response.json({ error: SCENE_BUSY_MESSAGE, code: 'scene_busy' }, { status: 409 });
}
