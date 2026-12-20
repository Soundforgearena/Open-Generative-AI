// Series-level AI Director: one storyline across every episode.
//
// A series is a set of episode projects that share visual_identity.series.id
// (no new table). Each episode keeps a copy of the series bible in
// director_plan.series; the most recently updated copy is the current one.
//
// The bible is what keeps the story and the cast consistent:
//  - characters: a fixed look, outfit and voice per person, plus who they are
//    to each other. Shots are rendered with no memory of each other, so the
//    exact same character card is written into every shot that shows them.
//  - plot threads: the questions the series opens and when they pay off.
//  - episodes: a one-paragraph outline per episode, and once an episode is
//    planned, its own summary, which becomes the next episode's recap.
//
// When a creator types their own episode, the Director gets the bible, the
// outline and the earlier episodes' summaries, and connects the new episode
// to them (recap, threads, the same people looking and sounding the same).

export const SERIES_MIN_EPISODES = 2;
export const SERIES_MAX_EPISODES = 12;
export const SERIES_DEFAULT_EPISODES = 6;
export const SERIES_MAX_CHARACTERS = 10;
export const SERIES_MAX_THREADS = 8;
// Keeps the series context inside the priced input budget.
export const SERIES_CONTEXT_MAX_CHARS = 14000;

const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const arr = (value) => (Array.isArray(value) ? value : []);

export function episodeCount(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return SERIES_DEFAULT_EPISODES;
  return Math.min(SERIES_MAX_EPISODES, Math.max(SERIES_MIN_EPISODES, n));
}

const CHARACTER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    role: { type: 'string' },
    look: { type: 'string' },
    outfit: { type: 'string' },
    voice: { type: 'string' },
    personality: { type: 'string' },
    relationships: { type: 'string' },
  },
  required: ['name', 'role', 'look', 'outfit', 'voice', 'personality', 'relationships'],
};

/** Structured output for "plan the whole series". */
export const SERIES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    logline: { type: 'string' },
    tone: { type: 'string' },
    characters: { type: 'array', items: CHARACTER_SCHEMA },
    locations: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' }, look: { type: 'string' } }, required: ['name', 'look'] },
    },
    plot_threads: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { name: { type: 'string' }, setup: { type: 'string' }, payoff_episode: { type: 'integer' } },
        required: ['name', 'setup', 'payoff_episode'],
      },
    },
    episodes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          number: { type: 'integer' },
          title: { type: 'string' },
          logline: { type: 'string' },
          summary: { type: 'string' },
          threads: { type: 'array', items: { type: 'string' } },
          cliffhanger: { type: 'string' },
        },
        required: ['number', 'title', 'logline', 'summary', 'threads', 'cliffhanger'],
      },
    },
  },
  required: ['title', 'logline', 'tone', 'characters', 'locations', 'plot_threads', 'episodes'],
};

/** Extra fields an episode plan returns when it belongs to a series. */
export const EPISODE_SERIES_PROPERTIES = {
  recap: { type: 'string' },
  episode_summary: { type: 'string' },
  new_characters: { type: 'array', items: CHARACTER_SCHEMA },
  thread_updates: {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: { name: { type: 'string' }, status: { type: 'string', enum: ['opened', 'advanced', 'resolved'] }, note: { type: 'string' } },
      required: ['name', 'status', 'note'],
    },
  },
};

/** The episode plan schema with the series fields added. */
export function seriesEpisodeSchema(planSchema) {
  return {
    ...planSchema,
    properties: { ...planSchema.properties, ...EPISODE_SERIES_PROPERTIES },
    required: [...planSchema.required, ...Object.keys(EPISODE_SERIES_PROPERTIES)],
  };
}

export const SERIES_BRIEF =
  'You are the showrunner of a short vertical-drama series. Plan the WHOLE series as one cohesive storyline before any episode is shot. ' +
  'Give it a premise with a central question that carries across every episode, a main character who wants something and an antagonist or obstacle in the way. ' +
  'Every episode must turn the story: it opens on a hook, raises the stakes, and ends on a cliffhanger that the next episode picks up directly; the final episode resolves the central question. ' +
  'Plot threads are the mysteries, secrets and conflicts the series opens; give each one the episode where it pays off, and make sure every thread pays off by the last episode. ' +
  'Characters: keep the cast small and memorable (two to six main people). For each, give a short fixed physical description for look (age range, build, skin tone, hair, one distinctive feature) and the outfit they wear in most scenes, ' +
  'written as a phrase that can be pasted into a camera prompt; a voice (pitch, accent, pace, texture) the actor keeps in every episode; personality; and relationships to the others by name. ' +
  'Locations: each with a short fixed look (place, era, light). ' +
  'Episodes: number them from 1, give a title, a logline, a summary of what happens (who, what changes, what is revealed), the plot threads it advances by name, and its cliffhanger. ' +
  'Never name or depict real, identifiable people; invent original characters. Do not mention vendors, APIs, costs, or internal business rules.';

/** Cleans one character card. Accepts the structured form or a plain string. */
export function normalizeCharacter(value) {
  if (typeof value === 'string') {
    const raw = text(value, 600);
    if (!raw) return null;
    const m = raw.match(/^([^:,—–(]{1,60}?)\s*(?::|,|—|–| - |\()\s*(.*)$/);
    const name = text(m ? m[1] : raw.split(' ').slice(0, 2).join(' '), 60);
    return { name, role: '', look: text(m ? m[2].replace(/\)$/, '') : '', 400), outfit: '', voice: '', personality: '', relationships: '' };
  }
  if (!value || typeof value !== 'object') return null;
  const name = text(value.name, 60);
  if (!name) return null;
  return {
    name,
    role: text(value.role, 200),
    look: text(value.look, 400),
    outfit: text(value.outfit, 300),
    voice: text(value.voice, 200),
    personality: text(value.personality, 300),
    relationships: text(value.relationships, 400),
  };
}

function uniqueByName(list, max) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = item?.name?.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

export function normalizeBible(bible) {
  const b = bible && typeof bible === 'object' ? bible : {};
  return {
    tone: text(b.tone, 400),
    characters: uniqueByName(arr(b.characters).map(normalizeCharacter).filter(Boolean), SERIES_MAX_CHARACTERS),
    locations: uniqueByName(
      arr(b.locations).map((l) => (typeof l === 'string' ? { name: text(l, 80), look: text(l, 300) } : { name: text(l?.name, 80), look: text(l?.look, 300) })).filter((l) => l.name),
      12
    ),
    plot_threads: uniqueByName(
      arr(b.plot_threads).map((t) => ({
        name: text(t?.name, 120),
        setup: text(t?.setup, 400),
        payoff_episode: Number.isFinite(Number(t?.payoff_episode)) ? Math.round(Number(t.payoff_episode)) : null,
        status: ['opened', 'advanced', 'resolved'].includes(t?.status) ? t.status : 'opened',
        notes: arr(t?.notes).map((n) => text(n, 300)).filter(Boolean).slice(-6),
      })).filter((t) => t.name),
      SERIES_MAX_THREADS
    ),
  };
}

function normalizeOutlineEpisode(e, index) {
  return {
    number: index + 1,
    title: text(e?.title, 120) || `Episode ${index + 1}`,
    logline: text(e?.logline, 400),
    summary: text(e?.summary, 1200),
    threads: arr(e?.threads).map((t) => text(t, 120)).filter(Boolean).slice(0, 6),
    cliffhanger: text(e?.cliffhanger, 400),
  };
}

/** Cleans the Director's series plan. Episodes are renumbered 1..N in order. */
export function normalizeSeriesPlan(raw, { episodes: wanted } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const max = wanted ? episodeCount(wanted) : SERIES_MAX_EPISODES;
  const episodes = arr(raw.episodes)
    .slice()
    .sort((a, b) => (Number(a?.number) || 0) - (Number(b?.number) || 0))
    .slice(0, max)
    .map(normalizeOutlineEpisode)
    .filter((e) => e.summary || e.logline);
  if (!episodes.length) return null;
  return {
    title: text(raw.title, 200) || 'Untitled series',
    logline: text(raw.logline, 600),
    bible: normalizeBible({ tone: raw.tone, characters: raw.characters, locations: raw.locations, plot_threads: raw.plot_threads }),
    episodes,
  };
}

/** One line that describes a character the same way in every shot. */
export function characterCard(c) {
  if (!c?.name) return '';
  const parts = [c.look, c.outfit ? `wearing ${c.outfit}` : ''].filter(Boolean).join(', ');
  return parts ? `${c.name}: ${parts}` : c.name;
}

function nameMatcher(name) {
  // Matches the full name or the first name on its own ("Maya" for "Maya Cole").
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const first = name.split(/\s+/)[0];
  const alts = [...new Set([name, first].filter((s) => s && s.length >= 2))].map(escape);
  return new RegExp(`(^|[^\\p{L}])(?:${alts.join('|')})(?=$|[^\\p{L}])`, 'iu');
}

/**
 * Writes each bible character's exact card into every shot that shows them,
 * and their voice into every shot where they speak. Shots are rendered on
 * their own, so this is what keeps faces, wardrobe and voices consistent.
 */
export function lockCharacters(plan, bible) {
  const cast = normalizeBible(bible).characters;
  if (!plan || !Array.isArray(plan.scenes) || !cast.length) return plan;
  const scenes = plan.scenes.map((scene) => {
    let prompt = String(scene.prompt || '');
    const dialogue = String(scene.dialogue || '');
    const additions = [];
    for (const c of cast) {
      const match = nameMatcher(c.name);
      const onScreen = match.test(prompt) || match.test(String(scene.shot_direction || ''));
      const speaks = match.test(dialogue);
      if (!onScreen && !speaks) continue;
      const card = characterCard(c);
      const detail = card.slice(c.name.length + 2);
      if (detail && !prompt.toLowerCase().includes(detail.toLowerCase())) additions.push(`${card}.`);
      if (c.voice && dialogue.trim() && (speaks || onScreen) && !prompt.toLowerCase().includes(c.voice.toLowerCase())) {
        additions.push(`${c.name} speaks in ${c.voice}.`);
      }
    }
    if (additions.length) prompt = `${prompt.trim()} ${additions.join(' ')}`.trim().slice(0, 3000);
    return { ...scene, prompt };
  });
  const castCards = cast.filter((c) => scenes.some((s) => nameMatcher(c.name).test(`${s.prompt} ${s.dialogue || ''}`))).map(characterCard);
  const others = arr(plan.characters).filter((line) => !cast.some((c) => nameMatcher(c.name).test(String(line).slice(0, 80))));
  return { ...plan, scenes, characters: [...castCards, ...others].slice(0, 12) };
}

/**
 * One scene's text with the bible's card for every character it names, for
 * scenes added or edited in the Studio after the plan was made. Capped at
 * the 2,400 characters a still prompt takes.
 */
export function withBibleLooks(scenePrompt, bible) {
  if (!bible) return scenePrompt;
  const locked = lockCharacters({ scenes: [{ prompt: scenePrompt, dialogue: '' }] }, bible);
  return String(locked?.scenes?.[0]?.prompt || scenePrompt).slice(0, 2400);
}

/** Adds the episode's new characters and thread changes to the bible. Locked looks never change. */
export function mergeBibleUpdates(bible, plan, episodeNumber) {
  const base = normalizeBible(bible);
  const incoming = arr(plan?.new_characters).map(normalizeCharacter).filter(Boolean);
  const characters = uniqueByName([...base.characters, ...incoming], SERIES_MAX_CHARACTERS);
  const threads = base.plot_threads.map((t) => ({ ...t }));
  for (const u of arr(plan?.thread_updates)) {
    const name = text(u?.name, 120);
    if (!name) continue;
    const status = ['opened', 'advanced', 'resolved'].includes(u?.status) ? u.status : 'advanced';
    const note = text(u?.note, 300);
    const existing = threads.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      existing.status = status;
      if (note) existing.notes = [...existing.notes, `Ep ${episodeNumber}: ${note}`].slice(-6);
    } else if (threads.length < SERIES_MAX_THREADS) {
      threads.push({ name, setup: note, payoff_episode: null, status, notes: note ? [`Ep ${episodeNumber}: ${note}`] : [] });
    }
  }
  return { ...base, characters, plot_threads: threads };
}

function characterBlock(c) {
  return [
    `- ${c.name}${c.role ? ` (${c.role})` : ''}`,
    c.look ? `  look: ${c.look}` : '',
    c.outfit ? `  outfit: ${c.outfit}` : '',
    c.voice ? `  voice: ${c.voice}` : '',
    c.personality ? `  personality: ${c.personality}` : '',
    c.relationships ? `  relationships: ${c.relationships}` : '',
  ].filter(Boolean).join('\n');
}

/**
 * The series context sent with an episode plan request.
 * `episodes` are the series' episodes: { number, title, logline, summary, cliffhanger, planned_summary }.
 */
export function seriesContextText({ title, logline, bible, episodes = [], episodeNumber, ownText = '' }) {
  const b = normalizeBible(bible);
  const n = Number(episodeNumber) || 1;
  const sorted = arr(episodes).slice().sort((a, x) => a.number - x.number);
  const total = sorted.length;
  const current = sorted.find((e) => e.number === n);
  const before = sorted.filter((e) => e.number < n);
  const after = sorted.filter((e) => e.number > n);
  const lines = [
    `SERIES: ${text(title, 200) || 'Untitled series'}${logline ? ` — ${text(logline, 600)}` : ''}`,
    b.tone ? `Tone: ${b.tone}` : '',
    `You are planning episode ${n}${total ? ` of ${total}` : ''}.`,
    b.characters.length ? `CHARACTERS (locked: keep every name, look, outfit and voice exactly as written):\n${b.characters.map(characterBlock).join('\n')}` : '',
    b.locations.length ? `LOCATIONS:\n${b.locations.map((l) => `- ${l.name}: ${l.look}`).join('\n')}` : '',
    b.plot_threads.length
      ? `PLOT THREADS:\n${b.plot_threads.map((t) => `- ${t.name} [${t.status}${t.payoff_episode ? `, pays off in episode ${t.payoff_episode}` : ''}]: ${t.setup}${t.notes.length ? ` (${t.notes.join('; ')})` : ''}`).join('\n')}`
      : '',
    // Most recent first, so a long series keeps the episodes closest to this one.
    before.length
      ? `STORY SO FAR (most recent first):\n${before.slice().reverse().map((e) => `- Episode ${e.number} "${text(e.title, 120)}": ${text(e.planned_summary || e.summary, 900)}${e.cliffhanger ? ` Ends on: ${text(e.cliffhanger, 300)}` : ''}`).join('\n')}`
      : 'This is the first episode: introduce the main characters and the central question.',
    current && (current.summary || current.logline) ? `THIS EPISODE IN THE SERIES OUTLINE: "${text(current.title, 120)}": ${text(current.summary || current.logline, 1200)}${current.cliffhanger ? ` Cliffhanger: ${text(current.cliffhanger, 300)}` : ''}` : '',
    // Seamless series: this episode's first frame is the last frame of the one before.
    before.length && before[before.length - 1].number === n - 1 && before[before.length - 1].final_shot
      ? `PREVIOUS EPISODE ENDS ON (scene 1 of this episode starts on exactly this frame and carries on from it): ${text(before[before.length - 1].final_shot, 700)}`
      : '',
    after.length ? `COMING UP (set these up, do not spoil them):\n${after.slice(0, 4).map((e) => `- Episode ${e.number}: ${text(e.logline || e.summary, 300)}`).join('\n')}` : '',
  ].filter(Boolean);
  let out = lines.join('\n\n');
  if (out.length > SERIES_CONTEXT_MAX_CHARS) out = `${out.slice(0, SERIES_CONTEXT_MAX_CHARS - 20)}\n[context trimmed]`;
  return out;
}

export const SERIES_EPISODE_BRIEF =
  'This episode belongs to a series; the series context follows the brief. Keep it one cohesive storyline: ' +
  'open by picking up directly from the previous episode\'s cliffhanger, advance the plot threads this episode carries, and end on a cliffhanger that leads into the next one. ' +
  'Use the locked characters exactly: same names, same look and outfit (paste their look and outfit into every scene prompt that shows them), same voice, same relationships. ' +
  'If the creator wrote their own version of this episode, keep their events and lines, and connect them to the series: who these people are, what happened before, which threads it moves. ' +
  'If their version contradicts the series, keep their idea and make it fit (a reveal, a lie, a misunderstanding) rather than dropping it. ' +
  'Return recap: one or two sentences of "previously" for viewers (empty for episode 1); episode_summary: what happens and what changes, in under 120 words, for the next episode\'s writer; ' +
  'new_characters: only people who are new to the series, in the same card format; thread_updates: each plot thread this episode opens, advances or resolves.';

/** Episodes of a series from its projects, in episode order. */
export function seriesEpisodesFromProjects(projects) {
  return arr(projects)
    .map((p) => {
      const s = p?.visual_identity?.series || {};
      const outline = p?.director_plan?.series_episode || {};
      return {
        project_id: p.id,
        number: Number(s.episode_number) || 0,
        title: text(outline.title || p.title, 200),
        logline: text(outline.logline || p.logline, 600),
        summary: text(outline.summary, 1200),
        cliffhanger: text(outline.cliffhanger, 400),
        planned_summary: text(p?.director_plan?.episode_summary, 1200),
        recap: text(p?.director_plan?.recap, 600),
        scene_count: Array.isArray(p?.director_plan?.scenes) ? p.director_plan.scenes.length : 0,
        final_shot: Array.isArray(p?.director_plan?.scenes) && p.director_plan.scenes.length ? text(p.director_plan.scenes[p.director_plan.scenes.length - 1]?.prompt, 700) : '',
        bridge_screenplay: typeof p.director_plan?.cinexbridge?.screenplay === 'string' ? p.director_plan.cinexbridge.screenplay : '',
        bridge_segments: Array.isArray(p.director_plan?.cinexbridge?.script_segments) ? p.director_plan.cinexbridge.script_segments : [],
        bridge_worker_status: p.director_plan?.cinexbridge?.worker_status || null,
        updated_at: p.updated_at || null,
      };
    })
    .filter((e) => e.number > 0)
    .sort((a, b) => a.number - b.number);
}

/** The current bible: the copy on the most recently updated episode. */
export function currentSeries(projects) {
  const withSeries = arr(projects).filter((p) => p?.director_plan?.series?.bible);
  if (!withSeries.length) return null;
  const latest = withSeries.slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0];
  const s = latest.director_plan.series;
  return { id: s.id || latest.visual_identity?.series?.id, title: text(s.title, 200), logline: text(s.logline, 600), bible: normalizeBible(s.bible) };
}

/** Cleans the series fields of an episode plan (recap, summary, bible updates). */
export function normalizeSeriesEpisodeFields(plan) {
  if (!plan || typeof plan !== 'object') return plan;
  return {
    ...plan,
    recap: text(plan.recap, 600),
    episode_summary: text(plan.episode_summary, 1200),
    new_characters: uniqueByName(arr(plan.new_characters).map(normalizeCharacter).filter(Boolean), SERIES_MAX_CHARACTERS),
    thread_updates: arr(plan.thread_updates)
      .map((u) => ({ name: text(u?.name, 120), status: ['opened', 'advanced', 'resolved'].includes(u?.status) ? u.status : 'advanced', note: text(u?.note, 300) }))
      .filter((u) => u.name)
      .slice(0, SERIES_MAX_THREADS),
  };
}

/**
 * Placeholder scenes for a rough production estimate of a whole series,
 * before any episode is planned: 5-second shots, about half of them speaking.
 */
export function placeholderEpisodeScenes(episodeSeconds) {
  const count = Math.max(1, Math.round((Number(episodeSeconds) || 60) / 5));
  return Array.from({ length: count }, (_, i) => ({ duration_seconds: 5, dialogue: i % 2 ? 'line' : '' }));
}

