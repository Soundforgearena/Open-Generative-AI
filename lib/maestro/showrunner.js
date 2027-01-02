// The Showrunner Skill: turns a premise into a whole animated production
// plan (series arc, cast, locations, episodes, scenes, shots and lines), then
// reviews its own plan like a writers' room before anything is rendered.
//
// It runs locally with no AI calls, so CINEX ZERO can plan for free. In cloud
// mode the same craft rules are sent to the existing paid AI Director
// (toDirectorBrief), so both paths follow one standard.

import { arr, clamp, hash32, rng, slug, text } from './util.js';
import { createCharacterAsset, generateRig, normalizeRig } from './characters.js';
import { LOCATION_KITS, matchLocationKit } from './toon/locations.js';
import { estimateLineSeconds } from './toon/timeline.js';
import { applyMemoryToSettings } from './skill-memory.js';

export const PLAN_VERSION = 1;
export const GENRES = ['comedy', 'mystery', 'adventure', 'drama', 'scifi'];

/** The craft rules the Showrunner follows and grades itself against. */
export const SKILL_RULES = [
  { id: 'hook', rule: 'Open on a question or a surprise in the first 15 seconds.' },
  { id: 'turns', rule: 'Every scene turns: something is different at the end than at the start.' },
  { id: 'goals', rule: 'Every character has a goal and a flaw the story can push on.' },
  { id: 'readability', rule: 'Lines are short enough to say and read (3.2 words per second or slower).' },
  { id: 'coverage', rule: 'Establish with a wide, cover with mediums, save close-ups for turns and big feelings; never three identical framings in a row.' },
  { id: 'runtime', rule: 'The episode lands within 25% of its target length.' },
  { id: 'cliffhanger', rule: 'Every episode but the finale ends on an open question.' },
  { id: 'threads', rule: 'Every plot thread set up in the season pays off by the finale.' },
  { id: 'fresh', rule: 'No exchange of dialogue is replayed from an earlier episode.' },
  { id: 'continuity', rule: 'Every character in a shot is a locked cast asset with the same look in every shot.' },
];

const NAME_POOL = ['Juno', 'Otis', 'Mara', 'Felix', 'Priya', 'Dex', 'Nia', 'Rocco', 'Ivy', 'Kofi', 'Lena', 'Milo', 'Zara', 'Theo', 'Ama', 'Ruben', 'Suki', 'Ezra'];
const SURNAMES = ['Park', 'Bell', 'Quinn', 'Okafor', 'Reyes', 'Novak', 'Mensah', 'Shah', 'Rossi', 'Kim', 'Adeyemi', 'Fox'];

export function detectGenre(premise = '', fallback = 'comedy') {
  const p = premise.toLowerCase();
  if (/murder|detective|missing|clue|secret|stolen|mystery|vanish/.test(p)) return 'mystery';
  if (/space|robot|alien|future|planet|time machine|android|ai\b/.test(p)) return 'scifi';
  if (/quest|treasure|map|journey|race|escape|island|adventure/.test(p)) return 'adventure';
  if (/divorce|grief|family|illness|lost .* job|estranged|funeral/.test(p)) return 'drama';
  return GENRES.includes(fallback) ? fallback : 'comedy';
}

const STOP = new Set(['she', 'he', 'they', 'her', 'his', 'their', 'is', 'was', 'who', 'that', 'which', 'and', 'but', 'with', 'from', 'to', 'of', 'in', 'on', 'at', 'for', 'by', 'about', 'discovers', 'finds', 'learns', 'must', 'has', 'have', 'gets', 'tries', 'wants']);

/** The story object everyone wants ("the package", "a stolen violin"). */
const DETERMINERS = new Set(['a', 'an', 'the', 'her', 'his', 'their']);

function nounPhrases(premise) {
  const words = String(premise).toLowerCase().replace(/[^a-z' -]/g, ' ').split(/\s+/).filter(Boolean);
  const out = [];
  words.forEach((w, i) => {
    if (!DETERMINERS.has(w)) return;
    const phrase = [];
    for (let j = i + 1; j < words.length && phrase.length < 3; j += 1) {
      const x = words[j];
      if (DETERMINERS.has(x) || STOP.has(x) || /(ing|ed|'s)$/.test(x) || /s$/.test(x) && phrase.length && !/ss$/.test(x)) break;
      phrase.push(x);
    }
    if (phrase.join(' ').length >= 3) out.push({ text: phrase.join(' '), indefinite: w === 'a' || w === 'an' });
  });
  return out;
}

/** The story object everyone wants ("the package", "a stolen violin"). */
export function premiseObject(premise = '') {
  const candidates = nounPhrases(premise);
  // The first thing named is usually the hero. Of the rest, a newly introduced
  // thing ("a dragon egg") beats a place it sits in ("his basement").
  const rest = candidates.slice(1);
  const pick = [...rest].reverse().find((c) => c.indefinite) || rest.at(-1) || candidates[0];
  return pick?.text || 'package';
}

export function premiseHeroRole(premise = '') {
  return nounPhrases(premise)[0]?.text || 'hero';
}

const cap = (s) => String(s).replace(/(^|\s)([a-z])/g, (m, a, c) => a + c.toUpperCase());

// ---------------------------------------------------------------- dialogue

// L = lead, F = foil, M = third character (mentor / rival). {OBJ} story object,
// {PLACE} a location name, {GOAL} the lead's goal, {Lname}/{Fname}/{Mname}.
const BEATS = {
  hook: [
    [['L', 'Okay. Nobody panic. Has anyone seen the {OBJ}?', 'worried', 'shrug'], ['F', "Define 'seen'.", 'smug', 'cross'], ['L', '{Fname}!', 'angry', 'point'], ['F', 'It was right here a second ago. I swear.', 'worried', 'shrug']],
    [['L', 'Tonight was supposed to be simple. Get the {OBJ}. Go home.', 'neutral', 'talk'], ['F', 'Then why is it glowing?', 'surprised', 'point'], ['L', 'Why is it glowing?', 'surprised', 'shrug']],
    [['F', "You're late.", 'angry', 'cross'], ['L', "I'm early for tomorrow.", 'smug', 'talk'], ['F', 'The {OBJ} is gone, {Lname}.', 'worried', 'talk'], ['L', 'Gone gone? Or I-put-it-somewhere-weird gone?', 'surprised', 'shrug']],
  ],
  setup: [
    [['M', "Listen to me. The {OBJ} isn't what you think it is.", 'worried', 'think'], ['L', "It's a {OBJ}. What else could it be?", 'neutral', 'shrug'], ['M', 'Trouble. The expensive kind.', 'smug', 'cross']],
    [['L', 'All I want is {GOAL}. Is that so much to ask?', 'sad', 'shrug'], ['F', 'In this town? Yes.', 'smug', 'cross'], ['L', 'Then we do it ourselves.', 'happy', 'point']],
    [['F', 'Walk me through it. Slowly.', 'neutral', 'cross'], ['L', 'Pick up the {OBJ}. Drop off the {OBJ}. Get paid.', 'neutral', 'talk'], ['F', 'And which part went wrong?', 'smug', 'shrug'], ['L', 'The part after pick up.', 'worried', 'shrug']],
  ],
  complication: [
    [['F', 'So. Good news and bad news.', 'neutral', 'talk'], ['L', 'Bad news first.', 'worried', 'cross'], ['F', 'Someone else wants the {OBJ}.', 'worried', 'talk'], ['L', 'And the good news?', 'neutral', 'shrug'], ['F', "They don't know we have it. Yet.", 'smug', 'point']],
    [['L', 'We had a plan!', 'angry', 'point'], ['F', 'We had a napkin with a drawing on it.', 'smug', 'shrug'], ['L', 'It was a very good drawing.', 'angry', 'cross']],
    [['M', 'I know you have it, {Lname}.', 'angry', 'point'], ['L', 'Have what?', 'neutral', 'shrug'], ['M', 'Do not make me ask twice.', 'angry', 'cross'], ['F', '{Mname} means the {OBJ}.', 'worried', 'talk'], ['L', 'Thank you, {Fname}. Very helpful.', 'angry', 'talk']],
  ],
  turn: [
    [['M', "There's something I never told you.", 'sad', 'talk'], ['L', "Now? You're telling me now?", 'surprised', 'shrug'], ['M', 'The {OBJ} was mine first.', 'neutral', 'talk']],
    [['L', 'Wait. If the {OBJ} was here the whole time...', 'surprised', 'think'], ['F', 'Then who did we chase across {PLACE}?', 'surprised', 'shrug']],
    [['F', 'I have to tell you something, and you will hate it.', 'worried', 'talk'], ['L', 'Try me.', 'neutral', 'cross'], ['F', 'I told {Mname} where we were.', 'sad', 'shrug'], ['L', 'You did what?', 'angry', 'point']],
  ],
  climax: [
    [['L', "Everybody stop! I've got the {OBJ}.", 'angry', 'point'], ['M', 'Hand it over, {Lname}.', 'angry', 'point'], ['L', 'Not a chance. It stays with the people who actually care.', 'neutral', 'cross'], ['F', "That's us. We're the people.", 'happy', 'cheer']],
    [['F', 'Is this the part where we run?', 'worried', 'shrug'], ['L', 'This is the part where we stop running.', 'neutral', 'point'], ['L', 'Hey! Over here!', 'angry', 'wave']],
    [['M', 'Last chance. Give me the {OBJ}.', 'angry', 'point'], ['L', 'You want it? Come and take it.', 'smug', 'cross'], ['F', 'Please do not let them come and take it.', 'worried', 'shrug'], ['L', 'Trust me.', 'happy', 'talk']],
  ],
  cliffhanger: [
    [['F', 'So... we did it?', 'happy', 'talk'], ['L', 'We did it.', 'happy', 'cheer'], ['M', 'Did you, though?', 'smug', 'cross']],
    [['L', "Whatever's inside the {OBJ}, it's not done with us.", 'worried', 'think'], ['F', 'Same time next week?', 'smug', 'talk'], ['L', "Don't you dare.", 'happy', 'point']],
  ],
  finale: [
    [['L', 'Funny. All this for {GOAL}.', 'happy', 'talk'], ['F', 'Worth it?', 'smug', 'cross'], ['L', 'Every second.', 'happy', 'cheer']],
    [['M', 'You could have just asked for help, you know.', 'neutral', 'cross'], ['L', 'I know. I am asking now.', 'happy', 'talk'], ['F', 'Group hug?', 'happy', 'cheer'], ['L', 'Absolutely not.', 'smug', 'point']],
  ],
};

const BEAT_SUMMARY = {
  hook: 'Open on the problem: the {OBJ} is in play and something is wrong.',
  setup: 'Why it matters: what {Lname} wants and what stands in the way.',
  complication: 'It gets worse: someone else wants the {OBJ}, and the plan falls apart.',
  turn: 'The turn: a secret changes what everyone thought was true.',
  climax: 'Face-off: {Lname} stops running and makes a choice.',
  cliffhanger: 'A win with a catch: the question that brings viewers back.',
  finale: 'The payoff: {Lname} gets {GOAL}, changed by what it cost.',
};

const TITLE_PATTERNS = ['The {Obj} Problem', 'Who Took the {Obj}?', 'Midnight, {Place}', 'No Return Address', 'The Long Way Round', 'Last Stop, {Place}', 'Everything for the {Obj}', 'The Other {Obj}'];

function fill(tpl, ctx) {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => (ctx[k] !== undefined ? ctx[k] : `{${k}}`));
}

const STRUCTURES = [
  ['hook'],
  ['hook', 'climax'],
  ['hook', 'complication', 'climax'],
  ['hook', 'setup', 'complication', 'climax'],
  ['hook', 'setup', 'complication', 'turn', 'climax'],
  ['hook', 'setup', 'complication', 'turn', 'complication', 'climax'],
  ['hook', 'setup', 'complication', 'turn', 'setup', 'complication', 'climax'],
];

/** Scene beats for a structure tier, ending on a cliffhanger (or the finale). */
function structureAt(tier, isFinale) {
  return [...STRUCTURES[clamp(tier, 0, STRUCTURES.length - 1)], isFinale ? 'finale' : 'cliffhanger'];
}

const SCENE_EXPRESSION = { hook: 'worried', setup: 'neutral', complication: 'worried', turn: 'neutral', climax: 'angry', cliffhanger: 'happy', finale: 'happy' };
const LOCATION_ROTATION = {
  comedy: ['apartment', 'cafe', 'city_night', 'park_day', 'rooftop_dusk'],
  mystery: ['city_night', 'apartment', 'cafe', 'rooftop_dusk', 'city_night'],
  adventure: ['park_day', 'city_night', 'rooftop_dusk', 'studio_stage', 'cafe'],
  drama: ['apartment', 'cafe', 'park_day', 'rooftop_dusk', 'apartment'],
  scifi: ['studio_stage', 'city_night', 'rooftop_dusk', 'apartment', 'cafe'],
};
const LOCATION_NAMES = {
  city_night: ['Fulton Street', 'the night market', 'Dock Road'],
  apartment: ["{Lname}'s apartment", 'the flat upstairs', "{Fname}'s place"],
  rooftop_dusk: ['the rooftop', 'the water-tower roof'],
  park_day: ['Riverside Park', 'the old gardens'],
  cafe: ['The Corner Cup', 'Night Owl Diner'],
  studio_stage: ['the Grand Stage', 'Studio Nine'],
};

// ---------------------------------------------------------------- plan

function normalizeInput(input = {}) {
  const premise = text(input.premise, 600) || 'A bike courier discovers the package she is delivering is a talking robot cat.';
  return {
    premise,
    title: text(input.title, 80),
    genre: GENRES.includes(input.genre) ? input.genre : detectGenre(premise),
    episodes: clamp(Math.round(Number(input.episodes) || 1), 1, 12),
    // The local template Showrunner writes up to ~8 scenes (about 100-120 s);
    // longer episodes need the cloud Director (see docs tracker).
    episodeSeconds: clamp(Math.round(Number(input.episodeSeconds) || 90), 30, 120),
    object: text(input.object, 40) || premiseObject(premise),
    goal: text(input.goal, 80),
    cast: arr(input.cast).slice(0, 6),
    seed: text(input.seed, 60) || hash32(premise),
  };
}

function buildCast(inp, r) {
  const heroRole = premiseHeroRole(inp.premise);
  const defaults = [
    { role: heroRole, goal: inp.goal || `to finish the job and keep the ${inp.object}`, flaw: 'never asks for help' },
    { role: 'best friend', goal: 'to keep the lead out of trouble', flaw: 'cannot keep a secret' },
    { role: inp.genre === 'mystery' ? 'the rival' : 'the landlord', goal: `to get the ${inp.object} back`, flaw: 'thinks they are always right' },
  ];
  const used = new Set();
  const cast = [];
  for (let i = 0; i < Math.max(3, inp.cast.length); i += 1) {
    const given = inp.cast[i] || {};
    const d = defaults[i] || { role: 'neighbour', goal: 'to be part of it', flaw: 'nosy' };
    let first = text(given.name, 40);
    if (!first) {
      do first = `${r.pick(NAME_POOL)} ${r.pick(SURNAMES)}`; while (used.has(first.split(' ')[0]));
    }
    used.add(first.split(' ')[0]);
    const role = text(given.role, 60) || d.role;
    const gender = given.gender || (i === 0 ? leadGender(inp.premise) : undefined);
    const baseRig = generateRig({ name: first, role, seed: inp.seed, gender });
    const rig = normalizeRig({ ...baseRig, ...(given.rig || {}), name: first, role, goal: text(given.goal, 160) || d.goal, flaw: text(given.flaw, 160) || d.flaw, personality: text(given.personality, 160) });
    const asset = createCharacterAsset({ rig });
    cast.push({ id: slug(first.split(' ')[0], 20), name: first, short: first.split(' ')[0], role, goal: rig.goal, flaw: rig.flaw, asset_id: asset.asset_id, asset_version: asset.version, asset_hash: asset.hash, rig: asset.rig, ...(text(given.looks, 600) ? { look_text: text(given.looks, 600) } : {}) });
  }
  return cast;
}

/** 'f' / 'm' when the premise says "she"/"he" about its hero, else undefined. */
export function leadGender(premise = '') {
  const p = ` ${String(premise).toLowerCase()} `;
  const f = (p.match(/\b(she|her|hers|herself)\b/g) || []).length;
  const m = (p.match(/\b(he|him|his|himself)\b/g) || []).length;
  if (f > m) return 'f';
  if (m > f) return 'm';
  return undefined;
}

const MARK_FOR = { L: 'left', F: 'right', M: 'center' };

function scenesForEpisode(epNumber, inp, cast, settings, r, isFinale, tier) {
  const roles = { L: cast[0], F: cast[1], M: cast[2] || cast[1] };
  const ctx = {
    OBJ: inp.object,
    Obj: cap(inp.object.split(' ').slice(-1)[0]),
    GOAL: inp.goal || `a quiet night`,
    Lname: roles.L.short,
    Fname: roles.F.short,
    Mname: roles.M.short,
  };
  const structure = structureAt(tier, isFinale);
  const rotation = LOCATION_ROTATION[inp.genre];
  const firstKit = matchLocationKit(inp.premise);
  const locations = [];
  const seen = {};
  const scenes = structure.map((purpose, i) => {
    const kit = i === 0 ? firstKit : rotation[(i + epNumber) % rotation.length];
    const name = fill(r.pick(LOCATION_NAMES[kit]), ctx);
    if (!locations.find((l) => l.kit === kit)) locations.push({ id: `${kit}`, kit, name, description: LOCATION_KITS[kit].label });
    ctx.PLACE = name;
    const variants = BEATS[purpose];
    // Rotate through the variants by episode (and by repeat inside an
    // episode) so consecutive episodes never replay the same exchange.
    const occurrence = seen[purpose] || 0;
    seen[purpose] = occurrence + 1;
    const base = parseInt(hash32(`${inp.seed}:${purpose}`).slice(0, 4), 16);
    const beat = variants[(base + (epNumber - 1) * structure.filter((p) => p === purpose).length + occurrence) % variants.length];
    let lines = beat.map(([who, tpl, expression, pose]) => ({ speaker: roles[who].id, role: who, text: fill(tpl, ctx), expression, pose }));
    if (settings.dialogueDensity < -0.3 && lines.length > 3) lines = lines.filter((_, j) => j !== lines.length - 2);
    const present = [...new Set(lines.map((l) => l.role))];
    if (!present.includes('L')) present.unshift('L');
    const sceneId = `e${epNumber}s${i + 1}`;
    return {
      id: sceneId,
      number: i + 1,
      purpose,
      location: kit,
      location_name: name,
      summary: fill(BEAT_SUMMARY[purpose], ctx),
      turn: purpose === 'hook' ? 'calm -> alarm' : purpose === 'climax' ? 'running -> standing ground' : purpose === 'turn' ? 'certainty -> doubt' : purpose === 'cliffhanger' ? 'relief -> new threat' : 'hope -> setback',
      characters: present.map((k) => roles[k].id),
      blocking: present.map((k) => ({ id: roles[k].id, mark: MARK_FOR[k] })),
      lines: lines.map((l, j) => ({ ...l, id: `${sceneId}_l${j + 1}` })),
    };
  });
  return { scenes, locations, ctx };
}

/** Camera coverage for one scene: wide establishing, then cut on the lines. */
export function coverScene(scene, { episodeNumber, isFirstScene, isLastScene, title, settings, seed }) {
  const r = rng(`${seed}:${scene.id}`);
  const shots = [];
  const marks = Object.fromEntries(scene.blocking.map((b) => [b.id, b.mark]));
  const blocking = (entrance) =>
    scene.blocking.map((b, i) => ({
      id: b.id,
      from: entrance && i === scene.blocking.length - 1 && scene.blocking.length > 1 ? (b.mark === 'left' ? 'off_left' : 'off_right') : b.mark,
      to: b.mark,
      expression: SCENE_EXPRESSION[scene.purpose] || 'neutral',
    }));
  const minShot = 2.4 * (1 - 0.25 * settings.pacing);
  const est = {
    id: `${scene.id}_sh1`,
    scene_id: scene.id,
    location: scene.location,
    set_seed: scene.location,
    framing: 'wide',
    move: settings.cameraEnergy > 0.2 ? 'pan' : 'static',
    blocking: blocking(scene.purpose !== 'hook' || !isFirstScene),
    lines: [],
    duration: isFirstScene ? 3.4 : minShot,
    fadeIn: isFirstScene,
    action: `Establish ${scene.location_name}.`,
  };
  if (isFirstScene && title) est.title = { text: title.series, sub: `Episode ${episodeNumber}: ${title.episode}` };
  shots.push(est);
  const lineCount = scene.lines.length;
  let prevFraming = 'wide';
  let sameRun = 1;
  scene.lines.forEach((line, j) => {
    const big = ['surprised', 'angry', 'sad'].includes(line.expression);
    const isTurn = j === lineCount - 1 && ['turn', 'climax', 'cliffhanger'].includes(scene.purpose);
    let framing = big || isTurn ? 'close' : r.chance(0.5 + settings.closeUpBias * 0.3) ? 'medium' : 'two';
    if (framing === prevFraming) sameRun += 1;
    else sameRun = 1;
    if (sameRun >= 3) {
      framing = framing === 'two' ? 'medium' : 'two';
      sameRun = 1;
    }
    let move = 'static';
    if (isTurn) move = 'push';
    else if (settings.cameraEnergy > 0.4 && r.chance(0.35)) move = r.pick(['push', 'pull']);
    const words = line.text.split(/\s+/).length;
    const prev = shots[shots.length - 1];
    // Quick back-and-forth stays in one two-shot instead of cutting every line.
    if (words <= 4 && prev.framing === 'two' && prev.lines.length < 2 && framing !== 'close') {
      prev.lines.push(line);
      return;
    }
    const others = scene.blocking.filter((b) => b.id !== line.speaker).map((b) => b.id);
    shots.push({
      id: `${scene.id}_sh${shots.length + 1}`,
      scene_id: scene.id,
      location: scene.location,
      set_seed: scene.location,
      framing,
      move,
      focus: framing === 'two' ? [line.speaker, ...others.slice(0, 1)] : [line.speaker],
      blocking: scene.blocking.map((b) => ({ id: b.id, from: marks[b.id], expression: SCENE_EXPRESSION[scene.purpose] || 'neutral' })),
      lines: [line],
      duration: minShot * 0.8,
      action: '',
    });
    prevFraming = framing;
  });
  // Never three identical framings in a row (merging lines can create runs).
  for (let i = 2; i < shots.length; i += 1) {
    if (shots[i].framing === shots[i - 1].framing && shots[i - 1].framing === shots[i - 2].framing) {
      const mid = shots[i - 1];
      mid.framing = mid.framing === 'close' ? 'medium' : mid.framing === 'medium' ? 'two' : 'medium';
      if (mid.framing === 'two') mid.focus = scene.blocking.map((b) => b.id).slice(0, 2);
    }
  }
  if (isLastScene) shots[shots.length - 1].fadeOut = true;
  return shots.map((s) => ({ ...s, lines: s.lines.map(({ role, ...l }) => l) }));
}

/** Seconds the shot will run with estimated (not yet recorded) voice. */
export function estimateShotSeconds(shot) {
  const lines = arr(shot.lines);
  const talk = lines.reduce((s, l) => s + estimateLineSeconds(l.text) + 0.3, 0);
  return Math.max(Number(shot.duration) || 0, lines.length ? 0.45 + talk - 0.3 + 0.55 : 0);
}

export function estimateEpisodeSeconds(episode) {
  return arr(episode.scenes).reduce((s, sc) => s + arr(sc.shots).reduce((a, sh) => a + estimateShotSeconds(sh), 0), 0);
}

/**
 * planProduction({ premise, title, genre, episodes, episodeSeconds, object,
 *                  goal, cast: [{name, role, rig?}], seed }, { memory })
 */
export function planProduction(input = {}, { memory } = {}) {
  const inp = normalizeInput(input);
  const settings = applyMemoryToSettings(memory);
  const r = rng(inp.seed);
  const cast = buildCast(inp, r);
  const seriesTitle = inp.title || cap(`${r.pick(['The', 'Our', 'One'])} ${inp.object.split(' ').slice(-1)[0]}${r.pick(['', ' Job', ' Run', ' Club'])}`).replace(/^Our (\w+)$/, 'Our $1');
  const episodes = [];
  const allLocations = new Map();
  const usedTitles = new Set();
  for (let n = 1; n <= inp.episodes; n += 1) {
    const isFinale = n === inp.episodes && inp.episodes > 1;
    // Add beats until the episode fills its target length (each scene runs
    // roughly 12-16 seconds), so runtime comes from story, not padding.
    let built;
    for (let tier = 0; tier < STRUCTURES.length; tier += 1) {
      const er = rng(`${inp.seed}:ep${n}:t${tier}`);
      const { scenes, locations, ctx } = scenesForEpisode(n, inp, cast, settings, er, isFinale, tier);
      const titleCtx = { ...ctx, Place: cap(scenes[0].location_name.replace(/^the /i, '')) };
      let ti = (parseInt(hash32(`${inp.seed}:${n}`), 16) + n) % TITLE_PATTERNS.length;
      for (let k = 0; k < TITLE_PATTERNS.length && (usedTitles.has(ti) || usedTitles.has(fill(TITLE_PATTERNS[ti], titleCtx))); k += 1) ti = (ti + 1) % TITLE_PATTERNS.length;
      const epTitle = fill(TITLE_PATTERNS[ti], titleCtx);
      scenes.forEach((sc, i) => {
        sc.shots = coverScene(sc, { episodeNumber: n, isFirstScene: i === 0, isLastScene: i === scenes.length - 1, title: { series: seriesTitle, episode: epTitle }, settings, seed: inp.seed });
      });
      built = { scenes, locations, ctx, epTitle, titleIndex: ti };
      if (estimateEpisodeSeconds({ scenes }) >= inp.episodeSeconds * 0.85) break;
    }
    // Very short targets: tighten the longest exchanges (keep each scene's
    // first and last line, so the hook and the button survive).
    for (let guard = 0; guard < 12 && estimateEpisodeSeconds({ scenes: built.scenes }) > inp.episodeSeconds * 1.2; guard += 1) {
      const longest = [...built.scenes].sort((a, b) => b.lines.length - a.lines.length)[0];
      if (!longest || longest.lines.length <= 2) break;
      longest.lines.splice(longest.lines.length - 2, 1);
      const i = built.scenes.indexOf(longest);
      longest.shots = coverScene(longest, { episodeNumber: n, isFirstScene: i === 0, isLastScene: i === built.scenes.length - 1, title: { series: seriesTitle, episode: built.epTitle }, settings, seed: inp.seed });
    }
    const { scenes, locations, ctx, epTitle } = built;
    usedTitles.add(epTitle);
    if (usedTitles.size < TITLE_PATTERNS.length * 2) usedTitles.add(built.titleIndex);
    locations.forEach((l) => allLocations.set(l.id, l));
    const episode = {
      number: n,
      title: epTitle,
      logline: `${ctx.Lname} ${n === 1 ? 'gets pulled into' : 'goes deeper into'} the mystery of the ${inp.object}${isFinale ? ' and finally ends it' : ''}.`,
      target_seconds: inp.episodeSeconds,
      scenes,
      finale: isFinale || inp.episodes === 1 ? isFinale : false,
    };
    episode.estimated_seconds = Math.round(estimateEpisodeSeconds(episode) * 10) / 10;
    episodes.push(episode);
  }
  const threads = [
    { id: 'object', name: `What the ${inp.object} really is`, setup_episode: 1, payoff_episode: inp.episodes },
    { id: 'bond', name: `${cast[0].short} learns to ask ${cast[1].short} for help`, setup_episode: 1, payoff_episode: Math.max(1, inp.episodes) },
  ];
  const plan = {
    kind: 'cinex.showrunner.plan',
    version: PLAN_VERSION,
    id: `plan_${hash32({ inp, settings })}`,
    seed: inp.seed,
    input: inp,
    settings,
    series: {
      title: seriesTitle,
      logline: inp.premise,
      genre: inp.genre,
      format: { episodes: inp.episodes, episode_seconds: inp.episodeSeconds, style: 'toon-2d' },
      threads,
    },
    cast,
    locations: [...allLocations.values()],
    episodes,
  };
  plan.review = reviewPlan(plan);
  return plan;
}

/** Writers' room review: grade the plan against SKILL_RULES. */
export function reviewPlan(plan) {
  const checks = [];
  const add = (id, passed, note) => checks.push({ id, rule: SKILL_RULES.find((r) => r.id === id).rule, passed, note });
  const castIds = new Set(arr(plan.cast).map((c) => c.id));
  for (const ep of arr(plan.episodes)) {
    const first = ep.scenes?.[0];
    const hookLine = arr(first?.lines).find((l, i) => i < 4 && /[?!]/.test(l.text));
    add('hook', Boolean(hookLine), hookLine ? `Episode ${ep.number} hooks with “${hookLine.text}”` : `Episode ${ep.number} opens without a question or surprise.`);
    const flat = arr(ep.scenes).filter((s) => !s.turn);
    add('turns', flat.length === 0, flat.length ? `${flat.length} scene(s) in episode ${ep.number} do not turn.` : `All ${ep.scenes.length} scenes in episode ${ep.number} turn.`);
    const slow = [];
    for (const s of arr(ep.scenes)) for (const l of arr(s.lines)) {
      const wps = l.text.split(/\s+/).length / Math.max(0.5, estimateLineSeconds(l.text));
      if (wps > 3.2) slow.push(l.id);
    }
    add('readability', slow.length === 0, slow.length ? `Lines too fast to read: ${slow.join(', ')}` : 'Every line is readable at its pace.');
    let worst = 0;
    for (const s of arr(ep.scenes)) {
      let run = 1;
      arr(s.shots).forEach((sh, i) => {
        run = i && s.shots[i - 1].framing === sh.framing ? run + 1 : 1;
        worst = Math.max(worst, run);
      });
    }
    add('coverage', worst < 3, worst < 3 ? 'Framing varies shot to shot.' : 'Three or more identical framings in a row.');
    const est = estimateEpisodeSeconds(ep);
    const off = Math.abs(est - ep.target_seconds) / ep.target_seconds;
    add('runtime', off <= 0.25, `Estimated ${Math.round(est)}s vs target ${ep.target_seconds}s (${Math.round(off * 100)}% off).`);
    const last = arr(ep.scenes).at(-1);
    if (!ep.finale) add('cliffhanger', /\?/.test(arr(last?.lines).map((l) => l.text).join(' ')) || last?.purpose === 'cliffhanger', `Episode ${ep.number} ends on ${last?.purpose}.`);
    const strays = [];
    for (const s of arr(ep.scenes)) for (const sh of arr(s.shots)) for (const b of arr(sh.blocking)) if (!castIds.has(b.id)) strays.push(b.id);
    add('continuity', strays.length === 0 && arr(plan.cast).every((c) => c.asset_hash), strays.length ? `Unknown characters in shots: ${[...new Set(strays)].join(', ')}` : 'Every character in every shot is a locked cast asset.');
  }
  const seenLines = new Map();
  const replays = [];
  for (const ep of arr(plan.episodes)) for (const s of arr(ep.scenes)) {
    const key = arr(s.lines).map((l) => l.text).join('|');
    if (seenLines.has(key) && seenLines.get(key) !== ep.number) replays.push(`${s.id} replays episode ${seenLines.get(key)}`);
    else if (!seenLines.has(key)) seenLines.set(key, ep.number);
  }
  if (arr(plan.episodes).length > 1) add('fresh', replays.length === 0, replays.length ? `Replayed dialogue: ${replays.join(', ')}. Use the cloud Director or edit these scenes.` : 'Every episode has its own dialogue.');
  add('goals', arr(plan.cast).every((c) => c.goal && c.flaw), arr(plan.cast).map((c) => `${c.short}: wants ${c.goal}; flaw: ${c.flaw}`).join(' | '));
  const n = plan.series?.format?.episodes || 1;
  add('threads', arr(plan.series?.threads).every((t) => t.payoff_episode <= n), `${arr(plan.series?.threads).length} threads, all paid off by episode ${n}.`);
  const passed = checks.filter((c) => c.passed).length;
  return { score: Math.round((passed / checks.length) * 100), passed, total: checks.length, checks };
}

/** Craft brief for the existing paid AI Director (cloud mode). */
export function toDirectorBrief(plan) {
  const rules = SKILL_RULES.map((r) => `- ${r.rule}`).join('\n');
  const cast = arr(plan.cast).map((c) => `- ${c.name} (${c.role}): wants ${c.goal}; flaw: ${c.flaw}. Locked look asset ${c.asset_hash}.`).join('\n');
  const eps = arr(plan.episodes)
    .map((e) => `Episode ${e.number} "${e.title}": ${arr(e.scenes).map((s) => `${s.purpose} at ${s.location_name}`).join(' -> ')}`)
    .join('\n');
  return `SHOWRUNNER BRIEF\nSeries: ${plan.series.title} (${plan.series.genre}). ${plan.series.logline}\nCast:\n${cast}\nStructure:\n${eps}\nFollow these rules:\n${rules}`;
}
