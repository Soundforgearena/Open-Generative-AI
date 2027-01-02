// A creator's own treatment or script, read by the AI Director (paid, price
// shown first) and turned into a Maestro plan that keeps what they wrote:
// their characters (with looks, costumes, powers, weaknesses, voices and
// relationships), their world, their season outline, and their episode's
// scenes with every action beat and line of dialogue in the order written.
//
//   treatmentPrompt(raw)        what is sent: the paste without links/images
//   normalizeTreatment(raw)     the Director's answer, checked and capped
//   planFromTreatment(t, opts)  a Maestro plan (same shape as planProduction)
//
// Nothing here calls a model; the Director route does (mode maestro_treatment).

import { arr, clamp, hash32, slug, text } from './util.js';
import { createCharacterAsset, EXPRESSIONS } from './characters.js';
import { LOCATION_KITS, matchLocationKit } from './toon/locations.js';
import { estimateLineSeconds } from './toon/timeline.js';
import { applyMemoryToSettings } from './skill-memory.js';
import { LOOK_RULES, LOOK_SCHEMA, lookToRig } from './director-concept.js';
import { coverScene, GENRES, reviewPlan } from './showrunner.js';

export const MAESTRO_TREATMENT_KIND = 'maestro_treatment';
export const TREATMENT_MAX_CHARS = 24000;
export const TREATMENT_MAX_CAST = 10;
export const TREATMENT_MAX_SCENES = 14;
export const TREATMENT_MAX_BEATS = 80;
const PURPOSES = ['hook', 'setup', 'complication', 'turn', 'climax', 'cliffhanger', 'finale'];

const str = { type: 'string' };
const int = { type: 'integer' };
const en = (list) => ({ type: 'string', enum: list });
const obj = (properties) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });

const CAST = obj({
  name: str,
  alias: str,
  role: str,
  age: str,
  personality: str,
  goal: str,
  flaw: str,
  powers: str,
  weakness: str,
  appearance: str,
  costume: str,
  voice: str,
  relationships: str,
  continuity: str,
  look: LOOK_SCHEMA,
});

export const MAESTRO_TREATMENT_SCHEMA = obj({
  title: str,
  tagline: str,
  logline: str,
  genre: en(GENRES),
  genre_words: str,
  setting: str,
  rating: str,
  tone: str,
  music: str,
  episode_minutes: int,
  cast: list(CAST),
  locations: list(obj({ name: str, description: str })),
  season: list(obj({ number: int, title: str, story: str })),
  episode: obj({
    number: int,
    title: str,
    logline: str,
    scenes: list(obj({
      heading: str,
      location: str,
      time_of_day: str,
      summary: str,
      purpose: en(PURPOSES),
      beats: list(obj({ kind: en(['action', 'line']), speaker: str, text: str, emotion: en(EXPRESSIONS) })),
    })),
  }),
  continuity_rules: list(str),
});

export const MAESTRO_TREATMENT_BRIEF =
  'You are the showrunner and script supervisor for an anime series. The creator pasted their own treatment or script. ' +
  'Read all of it and fill in the production: title, tagline, logline, the closest genre plus their own genre words, setting, rating, tone and music notes, ' +
  'and the episode length they asked for in whole minutes (0 if they did not say). ' +
  'Cast: every character who appears or speaks, the lead first, including small speaking parts (a girl, a guard) with a short role. ' +
  'For each: appearance (face, skin, hair, build, age, as one visual phrase under 60 words that an artist can draw the same way every time), ' +
  'costume (what they wear and carry, under 40 words), powers (what they can do and how it looks on screen), weakness, voice (pitch, accent, pace, texture), ' +
  'personality, goal, flaw, relationships to the others by name, and continuity (injuries, scars, damage or changes to track across episodes). ' +
  'Use exactly what the creator wrote; invent only what is missing and keep it consistent with the rest. ' +
  'Locations: every place a scene happens, with a visual description. Season: every episode they list, with its title and story. ' +
  'Episode: the first episode they wrote scenes for, scene by scene, in order. Each scene has its heading, one of the location names, time of day, a one-line summary, ' +
  'its story purpose, and beats in the exact order of the script: action beats (what we see, one moment each, in present tense, keeping their wording) ' +
  'and lines (speaker = the character\'s name from the cast, the words exactly as written, and the emotion). Keep every line of dialogue. ' +
  'When a line is heard over a radio, phone or comms, or from off screen, write the speaker as their name followed by " (over comms)" or " (off screen)". ' +
  'Title cards and cuts to black become short action beats. If they wrote no scenes, write the first episode yourself from their story in the same form. ' +
  'Continuity rules: what must never change or must be tracked (faces, costumes, voices, powers and their limits, injuries, relationships, places). ' +
  `${LOOK_RULES} The "look" fields only drive a rough free storyboard; the appearance and costume text is what the real episode is drawn from.`;

// Picture links and bare URLs that came with a pasted document are dropped
// before anything is sent: they are other people's images, not the creator's.
export function treatmentPrompt(raw) {
  const cleaned = String(raw || '')
    .replace(/!?\[([^\]]*)\]\((https?:[^)]*)\)/g, (_, label) => (/\.(png|jpe?g|webp|gif)|images?\.|static-rsc|purpose=inline|tensor\.art|seaart|prompthero/i.test(_) ? '' : label))
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\\\n/g, '\n')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned.slice(0, TREATMENT_MAX_CHARS);
}

/** True when the text looks like a treatment or script rather than a one-line idea. */
export function looksLikeTreatment(raw) {
  const t = String(raw || '');
  if (t.length < 600) return false;
  const speakers = (t.match(/^\s*\**[A-Z][A-Z .'-]{1,30}\**\s*(\(.*\))?\s*:?\**\s*\\?$/gm) || []).length;
  const headings = (t.match(/\b(INT|EXT)\.\s/g) || []).length + (t.match(/^#+\s*\**\s*(scene|episode)\b/gim) || []).length;
  return speakers >= 3 || headings >= 2 || t.length > 2500;
}

const TITLES = new Set(['the', 'little', 'dr', 'dr.', 'doctor', 'commander', 'captain', 'mr', 'mr.', 'mrs', 'mrs.', 'ms', 'ms.', 'professor', 'prof', 'prof.', 'general', 'lady', 'lord', 'sir', 'agent', 'detective', 'officer', 'sergeant']);
export function shortName(name) {
  const words = String(name || '').split(/\s+/).filter(Boolean);
  const first = words.find((w) => !TITLES.has(w.toLowerCase())) || words[0] || '';
  return first.replace(/[^\p{L}\p{N}'-]/gu, '') || first;
}

// "Amara (over comms)", "Kato (V.O.)": heard, not seen.
const OFFSCREEN = /\s*\((?:over (?:the )?(?:comms?|radio|phone|earpiece)|on (?:the )?(?:comms?|radio|phone)|comms?|radio|phone|v\.?o\.?|o\.?s\.?|off[ -]?screen|voice[ -]?over)\)\s*/i;
const clean = (v, max) => text(v, max).replace(/\s+/g, ' ').trim();

/** The Director's answer, checked and capped. Null when it cannot be used. */
export function normalizeTreatment(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const seen = new Set();
  const cast = [];
  for (const c of arr(raw.cast)) {
    const name = clean(c?.name, 60);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    cast.push({
      name,
      alias: clean(c.alias, 60),
      role: clean(c.role, 120) || 'character',
      age: clean(c.age, 20),
      personality: clean(c.personality, 240),
      goal: clean(c.goal, 200),
      flaw: clean(c.flaw, 200),
      powers: clean(c.powers, 400),
      weakness: clean(c.weakness, 240),
      appearance: clean(c.appearance, 400),
      costume: clean(c.costume, 300),
      voice: clean(c.voice, 200),
      relationships: clean(c.relationships, 400),
      continuity: clean(c.continuity, 300),
      look: c.look && typeof c.look === 'object' ? c.look : {},
    });
    if (cast.length >= TREATMENT_MAX_CAST) break;
  }
  if (!cast.length) return null;
  const locSeen = new Set();
  const locations = [];
  for (const l of arr(raw.locations)) {
    const name = clean(l?.name, 80);
    if (!name || locSeen.has(name.toLowerCase())) continue;
    locSeen.add(name.toLowerCase());
    locations.push({ name, description: clean(l.description, 300) });
    if (locations.length >= 12) break;
  }
  const ep = raw.episode && typeof raw.episode === 'object' ? raw.episode : {};
  const scenes = arr(ep.scenes).slice(0, TREATMENT_MAX_SCENES).map((s) => ({
    heading: clean(s?.heading, 120),
    location: clean(s?.location, 80),
    time_of_day: clean(s?.time_of_day, 30),
    summary: clean(s?.summary, 300),
    purpose: PURPOSES.includes(s?.purpose) ? s.purpose : 'setup',
    beats: arr(s?.beats).slice(0, TREATMENT_MAX_BEATS).map((b) => ({
      kind: b?.kind === 'line' ? 'line' : 'action',
      speaker: clean(String(b?.speaker || '').replace(OFFSCREEN, ''), 60),
      offscreen: b?.kind === 'line' && OFFSCREEN.test(String(b?.speaker || '')),
      text: clean(b?.text, 400),
      emotion: EXPRESSIONS.includes(b?.emotion) ? b.emotion : 'neutral',
    })).filter((b) => b.text),
  })).filter((s) => s.beats.length);
  if (!scenes.length) return null;
  return {
    title: clean(raw.title, 80) || 'Untitled show',
    tagline: clean(raw.tagline, 200),
    logline: clean(raw.logline, 600),
    genre: GENRES.includes(raw.genre) ? raw.genre : 'adventure',
    genre_words: clean(raw.genre_words, 120),
    setting: clean(raw.setting, 300),
    rating: clean(raw.rating, 20),
    tone: clean(raw.tone, 300),
    music: clean(raw.music, 200),
    episode_minutes: clamp(Math.round(Number(raw.episode_minutes) || 0), 0, 60),
    cast,
    locations,
    season: arr(raw.season).slice(0, 24).map((e, i) => ({ number: Math.round(Number(e?.number)) || i + 1, title: clean(e?.title, 120), story: clean(e?.story, 300) })).filter((e) => e.title || e.story),
    episode: { number: Math.max(1, Math.round(Number(ep.number) || 1)), title: clean(ep.title, 120) || 'Episode 1', logline: clean(ep.logline, 400), scenes },
    continuity_rules: arr(raw.continuity_rules).map((r) => clean(r, 240)).filter(Boolean).slice(0, 12),
  };
}

/** Seconds an action beat holds on screen (about 2.3 words a second, 4-9 s). */
export function actionSeconds(words) {
  const n = String(words || '').split(/\s+/).filter(Boolean).length;
  return clamp(Math.round((n / 2.3 + 1.5) * 2) / 2, 4, 9);
}

const MARKS = ['left', 'right', 'center'];
const TURN = { hook: 'calm -> alarm', setup: 'question -> answer', complication: 'hope -> setback', turn: 'certainty -> doubt', climax: 'running -> standing ground', cliffhanger: 'relief -> new threat', finale: 'struggle -> resolution' };

/** Seconds a treatment episode runs with estimated voices. */
export function sequenceSeconds(scenes) {
  let t = 0;
  for (const sc of arr(scenes)) {
    for (const item of arr(sc.sequence)) {
      if (item.kind === 'action') t += actionSeconds(item.text);
      else {
        const line = arr(sc.lines).find((l) => l.id === item.id);
        t += line ? estimateLineSeconds(line.text) + 0.9 : 0;
      }
    }
  }
  return Math.round(t);
}

/**
 * A Maestro plan from a read treatment. The episode it wrote becomes
 * episode 1 of the plan; the rest of the season is kept in plan.series.season
 * for later. Characters keep the creator's text (look_text, outfit_text, ...)
 * which is what the Studio draws from; the rig only drives the free storyboard.
 */
export function planFromTreatment(t, { memory } = {}) {
  if (!t?.cast?.length || !t?.episode?.scenes?.length) return null;
  const settings = applyMemoryToSettings(memory);
  const seed = hash32({ title: t.title, cast: t.cast.map((c) => c.name) });
  const usedIds = new Set();
  const cast = t.cast.map((c) => {
    const short = shortName(c.name);
    let id = slug(short, 20) || 'character';
    for (let k = 2; usedIds.has(id); k += 1) id = `${slug(short, 18)}${k}`;
    usedIds.add(id);
    const rig = lookToRig(c.look, { name: c.name, role: c.role, goal: c.goal, flaw: c.flaw, personality: c.personality });
    const asset = createCharacterAsset({ rig });
    return {
      id,
      name: c.name,
      short,
      role: c.role,
      goal: c.goal || 'to get through this',
      flaw: c.flaw || c.weakness || 'pushes too hard',
      asset_id: asset.asset_id,
      asset_version: asset.version,
      asset_hash: asset.hash,
      rig: asset.rig,
      alias: c.alias,
      age: c.age,
      look_text: c.appearance,
      outfit_text: c.costume,
      voice_text: c.voice,
      powers: c.powers,
      weakness: c.weakness,
      relationships: c.relationships,
      continuity: c.continuity,
      source: 'treatment',
    };
  });
  const byName = new Map();
  for (const c of cast) {
    for (const key of [c.name, c.short, c.alias, ...String(c.name).split(/\s+/).filter((w) => w.length > 2 && !TITLES.has(w.toLowerCase()))]) {
      if (key && !byName.has(key.toLowerCase())) byName.set(key.toLowerCase(), c);
    }
  }
  const who = (name) => {
    const k = String(name || '').replace(/\(.*?\)/g, '').replace(/[*:]/g, '').trim().toLowerCase();
    return byName.get(k) || byName.get(k.split(/\s+/)[0]) || null;
  };

  const locations = [];
  const locFor = (name, heading) => {
    const wanted = String(name || heading || 'Set').trim();
    let loc = locations.find((l) => l.name.toLowerCase() === wanted.toLowerCase());
    if (!loc) {
      const given = t.locations.find((l) => l.name.toLowerCase() === wanted.toLowerCase());
      let id = slug(wanted, 30) || `set${locations.length + 1}`;
      while (locations.some((l) => l.id === id)) id = `${id}x`;
      const description = given?.description || heading || wanted;
      loc = { id, kit: matchLocationKit(`${wanted} ${description}`), name: wanted, description };
      locations.push(loc);
    }
    return loc;
  };

  const n = t.episode.number || 1;
  const title = { series: t.title, episode: t.episode.title };
  const scenes = t.episode.scenes.map((s, i) => {
    const sceneId = `e${n}s${i + 1}`;
    const loc = locFor(s.location, s.heading);
    const lines = [];
    const sequence = [];
    const present = new Set();
    for (const b of s.beats) {
      const speaker = b.kind === 'line' ? who(b.speaker) : null;
      if (speaker) {
        const id = `${sceneId}_l${lines.length + 1}`;
        lines.push({ id, speaker: speaker.id, text: b.text, expression: b.emotion, pose: 'talk', ...(b.offscreen ? { offscreen: true } : {}) });
        sequence.push({ kind: 'line', id });
        if (!b.offscreen) present.add(speaker.id);
      } else {
        // An unknown speaker's line stays in the story as an action beat.
        const words = b.kind === 'line' && b.speaker ? `${b.speaker}: "${b.text}"` : b.text;
        sequence.push({ kind: 'action', text: words });
        for (const c of cast) if (new RegExp(`\\b(${[c.short, c.alias].filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i').test(b.text)) present.add(c.id);
      }
    }
    if (!present.size) present.add(cast[0].id);
    const ids = [...present].slice(0, 4);
    const scene = {
      id: sceneId,
      number: i + 1,
      purpose: s.purpose,
      location: loc.id,
      location_name: loc.name,
      heading: s.heading,
      time_of_day: s.time_of_day,
      summary: s.summary || s.heading,
      turn: TURN[s.purpose] || 'question -> answer',
      characters: ids,
      blocking: ids.map((id, k) => ({ id, mark: MARKS[k % 3] })),
      lines,
      sequence,
    };
    const shots = coverScene(scene, { episodeNumber: n, isFirstScene: i === 0, isLastScene: i === t.episode.scenes.length - 1, title, settings, seed });
    const firstAction = sequence.find((x) => x.kind === 'action')?.text;
    scene.shots = shots.map((sh, k) => ({ ...sh, location: loc.kit, set_seed: loc.id, ...(k === 0 && firstAction ? { action: firstAction } : {}) }));
    return scene;
  });

  const estimated = sequenceSeconds(scenes);
  const target = t.episode_minutes ? t.episode_minutes * 60 : estimated;
  const episode = {
    number: 1,
    title: t.episode.title,
    logline: t.episode.logline || t.logline,
    target_seconds: target,
    estimated_seconds: estimated,
    scenes,
    finale: false,
  };
  const plan = {
    kind: 'cinex.showrunner.plan',
    version: 1,
    id: `plan_${hash32({ seed, scenes: scenes.map((s) => s.sequence.length) })}`,
    seed,
    input: { premise: t.logline, source: 'treatment' },
    settings,
    series: {
      title: t.title,
      logline: t.logline,
      tagline: t.tagline,
      genre: t.genre,
      genre_words: t.genre_words,
      setting: t.setting,
      rating: t.rating,
      tone: t.tone,
      music: t.music,
      format: { episodes: 1, episode_seconds: target, style: 'anime' },
      threads: [],
      season: t.season,
      continuity_rules: t.continuity_rules,
    },
    cast,
    locations,
    episodes: [episode],
  };
  plan.review = reviewPlan(plan);
  return plan;
}

/** The kits the storyboard can draw, for tests and the Bible. */
export const STORYBOARD_KITS = Object.keys(LOCATION_KITS);
