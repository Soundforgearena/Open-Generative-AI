// "Make all" runs saved on this device, so a refresh or a closed tab never
// loses them. Each scene gets fixed idempotency keys for its paid steps, so a
// resumed run gets back the job it already started instead of paying again.

const PREFIX = 'cinex-run:';
export const RUN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function storage() {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

function uuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

// `repaint`: scenes that get a new picture even though theirs is approved
// (a paid redo of a finished scene).
export function newRun({ projectId, step, ids, parts, repaint = [] }) {
  return { v: 1, id: uuid(), projectId, step, ids: [...ids], parts, repaint: [...repaint], done: [], current: null, startedAt: new Date().toISOString() };
}

/** Stable key for one paid step of one scene in this run. */
export function runKey(run, sceneId, phase) {
  return `run-${run.id}-${sceneId}-${phase}`;
}

export function saveRun(run, store = storage()) {
  try { store?.setItem(PREFIX + run.projectId, JSON.stringify(run)); } catch { /* storage full or blocked */ }
}

export function clearRun(projectId, store = storage()) {
  try { store?.removeItem(PREFIX + projectId); } catch { /* ignore */ }
}

/** The unfinished run for this project, if any (older than a day is dropped). */
export function loadRun(projectId, { store = storage(), now = Date.now() } = {}) {
  try {
    const raw = store?.getItem(PREFIX + projectId);
    if (!raw) return null;
    const run = JSON.parse(raw);
    const fresh = run?.v === 1 && run.projectId === projectId && now - Date.parse(run.startedAt) < RUN_MAX_AGE_MS;
    if (!fresh || !Array.isArray(run.ids) || run.done.length >= run.ids.length) { clearRun(projectId, store); return null; }
    return run;
  } catch {
    return null;
  }
}
