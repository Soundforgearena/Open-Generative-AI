// Persistent skill memory: what Maestro has learned about how this creator
// likes to work (pace, how much talk, how lively the camera is), plus their
// Maestro Academy progress. It is a small profile folded from events, so it
// can live in localStorage, a local JSON file (CINEX ZERO) or one Supabase row
// (supabase/migrations/*_maestro_skill_memory.sql, not yet applied).

import { clamp, round, text } from './util.js';

export const MEMORY_VERSION = 1;
export const LEVELS = [
  { xp: 0, title: 'Trainee' },
  { xp: 100, title: 'Staff Writer' },
  { xp: 250, title: 'Story Editor' },
  { xp: 450, title: 'Co-Executive Producer' },
  { xp: 700, title: 'Showrunner' },
  { xp: 1000, title: 'Maestro' },
];

export const EVENT_TYPES = ['plan_accepted', 'plan_regenerated', 'pacing_feedback', 'dialogue_feedback', 'camera_feedback', 'closeup_feedback', 'genre_used', 'lesson_completed', 'render_finished'];

export function emptyMemory() {
  return {
    version: MEMORY_VERSION,
    prefs: { pacing: 0, dialogueDensity: 0, cameraEnergy: 0, closeUpBias: 0 },
    genres: {},
    lessons: {},
    xp: 0,
    stats: { plans_accepted: 0, plans_regenerated: 0, renders: 0, render_seconds: 0 },
    updated_at: null,
  };
}

export function normalizeMemory(raw) {
  const base = emptyMemory();
  if (!raw || typeof raw !== 'object') return base;
  const p = raw.prefs || {};
  return {
    version: MEMORY_VERSION,
    prefs: {
      pacing: clamp(Number(p.pacing) || 0, -1, 1),
      dialogueDensity: clamp(Number(p.dialogueDensity) || 0, -1, 1),
      cameraEnergy: clamp(Number(p.cameraEnergy) || 0, -1, 1),
      closeUpBias: clamp(Number(p.closeUpBias) || 0, -1, 1),
    },
    genres: Object.fromEntries(Object.entries(raw.genres || {}).slice(0, 20).map(([k, v]) => [text(k, 20), Math.max(0, Math.round(Number(v) || 0))])),
    lessons: Object.fromEntries(
      Object.entries(raw.lessons || {})
        .slice(0, 100)
        .map(([k, v]) => [text(k, 40), { score: clamp(Number(v?.score) || 0, 0, 100), completed_at: text(v?.completed_at, 40) || null, attempts: Math.max(0, Math.round(Number(v?.attempts) || 0)) }]),
    ),
    xp: Math.max(0, Math.round(Number(raw.xp) || 0)),
    stats: {
      plans_accepted: Math.max(0, Math.round(Number(raw.stats?.plans_accepted) || 0)),
      plans_regenerated: Math.max(0, Math.round(Number(raw.stats?.plans_regenerated) || 0)),
      renders: Math.max(0, Math.round(Number(raw.stats?.renders) || 0)),
      render_seconds: Math.max(0, Number(raw.stats?.render_seconds) || 0),
    },
    updated_at: text(raw.updated_at, 40) || null,
  };
}

// Feedback nudges a preference by 0.25 toward the direction given and decays
// older feedback, so one comment helps but never locks the creator in.
const nudge = (current, direction) => round(clamp(current * 0.85 + 0.25 * Math.sign(Number(direction) || 0), -1, 1), 3);

/** Pure reducer: memory + event -> new memory. Unknown events are ignored. */
export function recordEvent(memoryInput, event = {}, now = new Date().toISOString()) {
  const m = normalizeMemory(memoryInput);
  const d = event.data || {};
  switch (event.type) {
    case 'pacing_feedback':
      m.prefs.pacing = nudge(m.prefs.pacing, d.direction);
      break;
    case 'dialogue_feedback':
      m.prefs.dialogueDensity = nudge(m.prefs.dialogueDensity, d.direction);
      break;
    case 'camera_feedback':
      m.prefs.cameraEnergy = nudge(m.prefs.cameraEnergy, d.direction);
      break;
    case 'closeup_feedback':
      m.prefs.closeUpBias = nudge(m.prefs.closeUpBias, d.direction);
      break;
    case 'genre_used': {
      const g = text(d.genre, 20);
      if (g) m.genres[g] = (m.genres[g] || 0) + 1;
      break;
    }
    case 'plan_accepted':
      m.stats.plans_accepted += 1;
      m.xp += 10;
      break;
    case 'plan_regenerated':
      m.stats.plans_regenerated += 1;
      break;
    case 'render_finished':
      m.stats.renders += 1;
      m.stats.render_seconds = round(m.stats.render_seconds + Math.max(0, Number(d.seconds) || 0), 1);
      m.xp += 15;
      break;
    case 'lesson_completed': {
      const id = text(d.lesson, 40);
      if (!id) break;
      const prev = m.lessons[id];
      const score = clamp(Number(d.score) || 0, 0, 100);
      const attempts = (prev?.attempts || 0) + 1;
      const firstPass = score >= 70 && !(prev?.score >= 70);
      m.lessons[id] = { score: Math.max(prev?.score || 0, score), completed_at: score >= 70 ? prev?.completed_at || now : prev?.completed_at || null, attempts };
      if (firstPass) m.xp += Math.max(0, Math.round(Number(d.xp) || 50));
      break;
    }
    default:
      return m;
  }
  m.updated_at = now;
  return m;
}

export function levelFor(xp) {
  let current = LEVELS[0];
  for (const l of LEVELS) if (xp >= l.xp) current = l;
  const next = LEVELS.find((l) => l.xp > xp) || null;
  return { title: current.title, xp, next: next ? { title: next.title, xp: next.xp } : null };
}

/** Planning settings the Showrunner reads (all in -1..1). */
export function applyMemoryToSettings(memory) {
  const m = normalizeMemory(memory);
  return { ...m.prefs };
}

// ---------------------------------------------------------------- stores

/** In-memory store (tests, server fallback). */
export function createMemoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    async load(userId) {
      return normalizeMemory(data.get(userId));
    },
    async record(userId, event) {
      const next = recordEvent(data.get(userId), event);
      data.set(userId, next);
      return next;
    },
  };
}

/** Local JSON file store for CINEX ZERO (Node only; fs passed in to stay isomorphic). */
export function createFileStore(path, fs) {
  const read = async () => {
    try {
      return JSON.parse(await fs.readFile(path, 'utf8'));
    } catch {
      return {};
    }
  };
  return {
    async load(userId = 'local') {
      return normalizeMemory((await read())[userId]);
    },
    async record(userId = 'local', event) {
      const all = await read();
      all[userId] = recordEvent(all[userId], event);
      await fs.writeFile(path, JSON.stringify(all, null, 2));
      return all[userId];
    },
  };
}

/**
 * Supabase store over the app's row helpers ({ selectOne, insertRows }).
 * Table maestro_skill_memory(user_id uuid pk, memory jsonb, updated_at).
 */
export function createSupabaseStore(db) {
  return {
    async load(userId) {
      const row = await db.selectOne('maestro_skill_memory', { user_id: userId }, 'memory');
      return normalizeMemory(row?.memory);
    },
    async record(userId, event) {
      const row = await db.selectOne('maestro_skill_memory', { user_id: userId }, 'memory');
      const next = recordEvent(row?.memory, event);
      await db.insertRows('maestro_skill_memory', { user_id: userId, memory: next, updated_at: next.updated_at }, { upsert: true });
      return next;
    },
  };
}
