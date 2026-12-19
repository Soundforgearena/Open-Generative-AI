// Cloud/hybrid Showrunner: the existing paid AI Director rewrites one
// episode's dialogue so every episode sounds new, while the local Showrunner
// keeps the structure (scenes, beats, who is on screen) and re-covers the
// camera. The price is the Director's normal per-kind price, shown first and
// reserved through the existing credit path (/api/director, mode
// "maestro_dialogue"). CINEX ZERO never calls this.

import { arr, text } from './util.js';
import { EXPRESSIONS, POSES } from './characters.js';
import { coverScene, estimateEpisodeSeconds, reviewPlan, SKILL_RULES } from './showrunner.js';
import { applyMemoryToSettings } from './skill-memory.js';

export const MAESTRO_DIALOGUE_KIND = 'maestro_dialogue';
export const MAX_LINES_PER_SCENE = 6;
export const MAX_LINE_CHARS = 140;

export const MAESTRO_DIALOGUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          lines: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                speaker: { type: 'string' },
                text: { type: 'string' },
                expression: { type: 'string', enum: EXPRESSIONS },
                pose: { type: 'string', enum: POSES },
              },
              required: ['speaker', 'text', 'expression', 'pose'],
            },
          },
        },
        required: ['id', 'lines'],
      },
    },
  },
  required: ['scenes'],
};

export const MAESTRO_DIALOGUE_BRIEF =
  'You are writing dialogue for a short animated comedy-adventure episode. Keep every scene\'s beat, purpose and turn exactly as given; ' +
  'only write the lines. Use only the listed speaker ids for each scene. Two to six lines per scene, each under 18 words, punchy, ' +
  'in character (use goals and flaws), and never repeat any line from the earlier episodes listed. No real people, brands, or on-screen writing. ' +
  `Follow these showrunner rules: ${SKILL_RULES.map((r) => r.rule).join(' ')}`;

/** Compact input for one episode: cast, beats and earlier lines to avoid. */
export function maestroDialogueInput(plan, episodeNumber) {
  const ep = arr(plan?.episodes).find((e) => e.number === episodeNumber);
  if (!ep) return null;
  const earlier = arr(plan.episodes)
    .filter((e) => e.number < episodeNumber)
    .flatMap((e) => arr(e.scenes).flatMap((s) => arr(s.lines).map((l) => l.text)))
    .slice(-60);
  return {
    series: { title: text(plan.series?.title, 80), logline: text(plan.series?.logline, 400), genre: text(plan.series?.genre, 20) },
    cast: arr(plan.cast).map((c) => ({ id: c.id, name: text(c.name, 40), role: text(c.role, 60), goal: text(c.goal, 160), flaw: text(c.flaw, 160) })),
    episode: {
      number: ep.number,
      title: text(ep.title, 80),
      target_seconds: ep.target_seconds,
      scenes: arr(ep.scenes).map((s) => ({ id: s.id, purpose: s.purpose, place: text(s.location_name, 60), summary: text(s.summary, 200), turn: text(s.turn, 60), speakers: arr(s.characters) })),
    },
    avoid_lines: earlier,
  };
}

export function maestroDialogueText(input) {
  return JSON.stringify(input).slice(0, 14000);
}

/** Keep only what the plan can use: known scenes, on-screen speakers, short lines. */
export function normalizeMaestroDialogue(data, plan, episodeNumber) {
  const ep = arr(plan?.episodes).find((e) => e.number === episodeNumber);
  if (!ep) return null;
  const byId = new Map(arr(data?.scenes).map((s) => [String(s?.id || ''), s]));
  const scenes = {};
  for (const sc of arr(ep.scenes)) {
    const raw = byId.get(sc.id);
    if (!raw) continue;
    const allowed = new Set(arr(sc.characters));
    const lines = arr(raw.lines)
      .map((l) => ({
        speaker: String(l?.speaker || ''),
        text: text(l?.text, MAX_LINE_CHARS),
        expression: EXPRESSIONS.includes(l?.expression) ? l.expression : 'neutral',
        pose: POSES.includes(l?.pose) && l.pose !== 'walk' ? l.pose : 'talk',
      }))
      .filter((l) => allowed.has(l.speaker) && l.text)
      .slice(0, MAX_LINES_PER_SCENE);
    if (lines.length >= 2) scenes[sc.id] = lines;
  }
  return Object.keys(scenes).length ? { episode: episodeNumber, scenes } : null;
}

/** New plan with the Director's lines in place, shots re-covered and the review re-run. */
export function applyDirectorDialogue(plan, normalized) {
  if (!normalized) return plan;
  const next = structuredClone(plan);
  const settings = next.settings || applyMemoryToSettings(null);
  const ep = next.episodes.find((e) => e.number === normalized.episode);
  if (!ep) return plan;
  ep.scenes.forEach((sc, i) => {
    const lines = normalized.scenes[sc.id];
    if (!lines) return;
    sc.lines = lines.map((l, j) => ({ ...l, id: `${sc.id}_d${j + 1}` }));
    sc.dialogue_source = 'ai-director';
    const title = { series: next.series.title, episode: ep.title };
    sc.shots = coverScene(sc, { episodeNumber: ep.number, isFirstScene: i === 0, isLastScene: i === ep.scenes.length - 1, title, settings, seed: next.seed });
  });
  ep.estimated_seconds = Math.round(estimateEpisodeSeconds(ep) * 10) / 10;
  next.review = reviewPlan(next);
  return next;
}
