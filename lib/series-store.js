// Reads and writes a series: the episode projects that share
// visual_identity.series.id. Every query is scoped to the owner.

import { randomUUID } from 'node:crypto';
import { cleanVideoTier } from './generation/video-tiers.js';
import {
  currentSeries,
  mergeBibleUpdates,
  normalizeBible,
  normalizeSeriesPlan,
  SERIES_MAX_EPISODES,
  seriesEpisodesFromProjects,
} from './director/series.js';
import { assetRows, sceneRows } from './director/plan-rows.js';

const PROJECT_FIELDS = 'id,title,logline,status,visual_identity,director_plan,updated_at';
const isUuid = (v) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

export async function seriesProjects(db, userId, seriesId) {
  if (!isUuid(seriesId)) return [];
  return db.selectRows(
    'projects',
    { owner_id: `eq.${userId}`, 'visual_identity->series->>id': `eq.${seriesId}`, order: 'updated_at.desc', limit: SERIES_MAX_EPISODES + 8 },
    PROJECT_FIELDS
  );
}

/** A series as the UI and the Director see it, or null. */
export function describeSeries(projects) {
  const series = currentSeries(projects);
  if (!series) return null;
  const outline = projects.find((p) => p.director_plan?.series?.id === series.id)?.director_plan?.series || {};
  return {
    id: series.id,
    title: series.title,
    logline: series.logline,
    bible: series.bible,
    style: outline.style || null,
    episodes: seriesEpisodesFromProjects(projects),
  };
}

/** The series an episode project belongs to, with that episode's number. */
export async function loadSeriesForEpisode(db, userId, projectId) {
  if (!isUuid(projectId)) return null;
  const project = await db.selectOne('projects', { id: `eq.${projectId}`, owner_id: `eq.${userId}` }, PROJECT_FIELDS);
  const seriesId = project?.visual_identity?.series?.id;
  if (!seriesId) return null;
  const projects = await seriesProjects(db, userId, seriesId);
  const series = describeSeries(projects);
  if (!series) return null;
  return { ...series, project, episodeNumber: Number(project.visual_identity.series.episode_number) || 1 };
}

/** Lists the user's series (newest first). */
export async function listSeries(db, userId) {
  const rows = await db.selectRows(
    'projects',
    { owner_id: `eq.${userId}`, 'visual_identity->series->>id': 'not.is.null', order: 'updated_at.desc', limit: 200 },
    PROJECT_FIELDS
  );
  const groups = new Map();
  for (const row of rows) {
    const id = row.visual_identity?.series?.id;
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return [...groups.values()].map(describeSeries).filter(Boolean);
}

function seriesCopy({ id, title, logline, bible, style }) {
  return { id, title, logline, bible: normalizeBible(bible), ...(style ? { style } : {}) };
}

function episodeProject({ userId, series, episode, total, settings }) {
  return {
    owner_id: userId,
    lane: 'episode',
    title: `${series.title} · Ep ${episode.number}: ${episode.title}`.slice(0, 200),
    logline: episode.logline || null,
    visual_identity: {
      style: settings.style,
      aspect_ratio: settings.aspect_ratio,
      duration: settings.duration,
      video_tier: cleanVideoTier(settings.video_tier),
      series: { id: series.id, title: series.title, episode_number: episode.number, episode_count: total },
    },
    director_plan: { series: seriesCopy(series), series_episode: episode, scenes: [] },
    status: 'draft',
  };
}

function cleanSettings(raw = {}) {
  const duration = Math.round(Number(raw.duration));
  return {
    style: typeof raw.style === 'string' ? raw.style.slice(0, 40) : 'Cinematic',
    aspect_ratio: ['16:9', '9:16', '4:3', '1:1', '2.39:1'].includes(raw.aspect_ratio) ? raw.aspect_ratio : '9:16',
    duration: Number.isFinite(duration) && duration > 0 ? Math.min(180, duration) : 60,
    video_tier: raw.video_tier,
  };
}

/** Saves a planned series: one draft episode project per outlined episode. Free. */
export async function createSeries(db, userId, rawPlan, rawSettings) {
  const plan = normalizeSeriesPlan(rawPlan);
  if (!plan) return { error: 'This series plan is empty. Plan it again.' };
  const settings = cleanSettings(rawSettings);
  const series = { id: randomUUID(), title: plan.title, logline: plan.logline, bible: plan.bible, style: settings };
  const rows = plan.episodes.map((episode) => episodeProject({ userId, series, episode, total: plan.episodes.length, settings }));
  const created = await db.insertRows('projects', rows);
  if (!created.ok) return { error: 'The series could not be saved. Please try again.' };
  return { series_id: series.id, episodes: (created.data || []).map((p) => ({ project_id: p.id, number: p.visual_identity?.series?.episode_number })) };
}

/**
 * Adds an episode the creator will write themselves. With a project that is
 * not in a series yet, that project becomes episode 1 of a new series and its
 * cast becomes the series bible.
 */
export async function addEpisode(db, userId, { seriesId, projectId, title } = {}) {
  let projects = [];
  let series;
  if (isUuid(seriesId)) {
    projects = await seriesProjects(db, userId, seriesId);
    const described = describeSeries(projects);
    if (!described) return { error: 'That series was not found.' };
    series = { ...described, style: projects[0]?.director_plan?.series?.style };
  } else if (isUuid(projectId)) {
    const project = await db.selectOne('projects', { id: `eq.${projectId}`, owner_id: `eq.${userId}` }, PROJECT_FIELDS);
    if (!project) return { error: 'That project was not found.' };
    if (project.visual_identity?.series?.id) return addEpisode(db, userId, { seriesId: project.visual_identity.series.id, title });
    const plan = project.director_plan || {};
    series = {
      id: randomUUID(),
      title: String(project.title || 'Untitled series').slice(0, 200),
      logline: project.logline || '',
      bible: normalizeBible({ characters: plan.characters, locations: plan.locations }),
      style: cleanSettings(project.visual_identity),
    };
    const first = {
      visual_identity: { ...(project.visual_identity || {}), series: { id: series.id, title: series.title, episode_number: 1, episode_count: 2 } },
      director_plan: {
        ...plan,
        series: seriesCopy(series),
        series_episode: { number: 1, title: project.title, logline: project.logline || '', summary: plan.episode_summary || plan.logline || '', threads: [], cliffhanger: '' },
      },
    };
    const tagged = await db.updateRows('projects', { id: `eq.${project.id}`, owner_id: `eq.${userId}` }, first);
    if (!tagged.ok) return { error: 'The series could not be started. Please try again.' };
    projects = [{ ...project, ...first }];
  } else {
    return { error: 'Choose a series or an episode first.' };
  }
  const episodes = seriesEpisodesFromProjects(projects);
  if (episodes.length >= SERIES_MAX_EPISODES) return { error: `A series can have up to ${SERIES_MAX_EPISODES} episodes.` };
  const number = (episodes.at(-1)?.number || 0) + 1;
  const episode = { number, title: String(title || '').trim().slice(0, 120) || `Episode ${number}`, logline: '', summary: '', threads: [], cliffhanger: '' };
  const created = await db.insertRows('projects', episodeProject({ userId, series, episode, total: number, settings: cleanSettings(series.style) }));
  if (!created.ok || !created.data?.[0]) return { error: 'The episode could not be added. Please try again.' };
  return { series_id: series.id, project_id: created.data[0].id, number };
}

/**
 * Saves a Director episode plan into its (empty) episode project, then writes
 * the updated bible (new characters, plot thread progress) to every episode.
 */
export async function saveEpisodePlan(db, userId, projectId, plan) {
  const loaded = await loadSeriesForEpisode(db, userId, projectId);
  if (!loaded) return { error: 'That episode was not found.', status: 404 };
  if (!plan || !Array.isArray(plan.scenes) || !plan.scenes.length) return { error: 'This plan has no scenes.', status: 400 };
  const existing = await db.selectRows('scenes', { project_id: `eq.${projectId}`, limit: 1 }, 'id');
  if (existing.length) return { error: 'This episode already has scenes. Add a new episode, or edit its scenes in the Studio.', status: 409 };

  const bible = mergeBibleUpdates(loaded.bible, plan, loaded.episodeNumber);
  const project = loaded.project;
  const priorPlan = project.director_plan || {};
  const directorPlan = {
    ...plan,
    ...(priorPlan.cinexbridge ? { cinexbridge: priorPlan.cinexbridge } : {}),
    series: { ...(priorPlan.series || {}), id: loaded.id, title: loaded.title, logline: loaded.logline, bible },
    series_episode: priorPlan.series_episode || { number: loaded.episodeNumber, title: project.title },
  };
  const saved = await db.updateRows('projects', { id: `eq.${projectId}`, owner_id: `eq.${userId}` }, {
    director_plan: directorPlan,
    visual_identity: { ...(project.visual_identity || {}), ...(plan.visual_identity || {}), series: project.visual_identity.series, video_tier: project.visual_identity.video_tier },
    status: 'in_production',
  });
  if (!saved.ok) return { error: 'The episode could not be saved. Please try again.', status: 500 };
  await db.insertRows('scenes', sceneRows(plan, projectId, 'episode'));
  const assets = assetRows(plan, projectId);
  if (assets.length) await db.insertRows('project_assets', assets);

  // Every episode carries the same, current bible.
  const siblings = await seriesProjects(db, userId, loaded.id);
  await Promise.all(siblings.filter((p) => p.id !== projectId).map((p) => db.updateRows(
    'projects',
    { id: `eq.${p.id}`, owner_id: `eq.${userId}` },
    { director_plan: { ...(p.director_plan || {}), series: { ...(p.director_plan?.series || {}), id: loaded.id, title: loaded.title, logline: loaded.logline, bible } } }
  )));
  return { project_id: projectId, bible };
}

