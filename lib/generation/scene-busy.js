// One scene, one job at a time, across every device. If a scene already has
// a picture or video being made (from this browser or another one), a second
// request is refused before anything is charged, so switching devices never
// pays twice for the same scene.

const WINDOW_MS = { image: 10 * 60 * 1000, video: 2 * 60 * 60 * 1000 };

export const SCENE_BUSY_MESSAGE = 'This scene is already being made, on this device or another one. You were not charged; it will show here when it is ready.';

/** ops: generation_requests.operation values that count as "the same work". */
export async function sceneBusy(selectRows, sceneId, ops, now = Date.now()) {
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
      limit: '1',
    },
    'id,operation,created_at,idempotency_key'
  );
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

export function sceneBusyResponse() {
  return Response.json({ error: SCENE_BUSY_MESSAGE, code: 'scene_busy' }, { status: 409 });
}
