// Dance that fits the track (music videos only). Before a beat-synced dance
// shot is made, the track's genre, scene and culture are worked out from
// what we know about it (file name, measured tempo, lyrics, the creator's
// brief and the scene) and turned into the moves real dancers of that style
// do now: amapiano gets amapiano footwork, drill gets drill, dancehall gets
// dancehall, not one generic "party dance". The result is saved on the
// project so every dance shot of the video agrees. If the step can't run,
// the shot is made with the general dance direction (it never blocks).

import { rewriteModel } from '../openai-models.js';
import { LIBRARY_VERSION, STYLE_KEYS, isFreestyle, libraryText, movesFrom, styleByKey, styleForTempo, styleNamedIn } from './dance-library.js';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    style: { type: 'string', enum: STYLE_KEYS },
    genre: { type: 'string' },
    scene: { type: 'string' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    moves: { type: 'array', items: { type: 'string' } },
    feel: { type: 'string' },
    avoid: { type: 'array', items: { type: 'string' } },
  },
  required: ['style', 'genre', 'scene', 'confidence', 'moves', 'feel', 'avoid'],
};

const clean = (v, n) => String(v || '').replace(/[\u0000-\u001f"]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** Instruction for the style read. Exported for tests. */
export function danceStyleBrief({ trackName = '', bpm = null, lyrics = '', brief = '', scenePrompt = '' } = {}) {
  return [
    'You are the choreographer for a music video made by an AI video studio.',
    'From what is known about the track, decide its genre and the music scene and culture it comes from, then choose the dance moves that dancers in that scene actually do today.',
    'Use the tempo: it separates styles that share a name or a mood (for example amapiano sits around 110-115 BPM, drill around 140 with half-time movement, afrobeats around 100-110, dancehall around 90-100, reggaeton around 90-100, house around 120-128, trap around 130-150 in half time).',
    'style: pick the ONE dance style from the library below that dancers in this song\'s scene really use (freestyle hip hop, popping, locking, breaking, krump, house, waacking, vogue, dancehall, afrobeats, amapiano, drill, trap, pop/K-pop choreography, R&B, reggaeton, jookin, or no choreography for rock and band music).',
    'moves: 2 to 4 move names copied exactly from that style\'s list in the library, the ones that best suit the lyrics, the scene and the energy of this moment. Never invent moves and never mix in moves from another style.',
    'Library (style key = style: origin; music. Moves):',
    libraryText(),
    'Nothing sexual, no gang signs or weapons, no mocking a culture.',
    'Taste matters more than tricks: understated, grounded, controlled movement with attitude reads as professional; generic party moves read as corny. One of the moves may be a sharp unison hit or freeze for the drop. Every move must be something a skilled real human dancer can do with real weight and balance: no floating, no flips, no robotic, glitchy or sped-up motion.',
    'feel: one short line on the energy and attitude (for example "laid-back, low to the ground, smooth log-drum bounce").',
    'avoid: 2 to 4 moves that would look wrong or dated for this track (for example a drill track: no twerking, no ballroom spins), always including any generic party move such as clapping overhead, fist pumps or the sprinkler.',
    'If the evidence is thin, say confidence low and choose moves that suit the tempo and mood rather than guessing a niche style.',
    '',
    `Track file name: ${clean(trackName, 120) || 'unknown'}`,
    `Measured tempo: ${Number.isFinite(Number(bpm)) && bpm ? `${Math.round(Number(bpm))} BPM` : 'unknown'}`,
    `Lyrics (excerpt): ${clean(lyrics, 600) || 'none'}`,
    `Creator's brief: ${clean(brief, 400) || 'none'}`,
    `This shot: ${clean(scenePrompt, 400) || 'a dance shot'}`,
  ].join('\n');
}

function outputText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) return data.output_text;
  return (data?.output || []).flatMap((o) => o.content || []).map((c) => (typeof c.text === 'string' ? c.text : '')).join('');
}

/**
 * Keep only a well-formed style; null when unusable. Exported for tests.
 * Moves always come from the library: names the read invented are dropped,
 * and a style with too few real ones uses its first library moves.
 */
export function normalizeDanceStyle(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const lib = styleByKey(raw.style);
  if (!lib) return null;
  const names = (Array.isArray(raw.moves) ? raw.moves : []).map((mv) => clean(typeof mv === 'string' ? mv.split(':')[0] : mv?.name, 60));
  const moves = movesFrom(lib, names).slice(0, 4).map((mv) => ({ name: mv.name, body: mv.body }));
  return {
    library: LIBRARY_VERSION,
    style: lib.key,
    genre: clean(raw.genre, 40) || lib.name,
    scene: clean(raw.scene, 80),
    confidence: ['high', 'medium', 'low'].includes(raw.confidence) ? raw.confidence : 'low',
    moves,
    feel: clean(raw.feel, 120),
    avoid: (Array.isArray(raw.avoid) ? raw.avoid : []).map((m) => clean(m, 60)).filter(Boolean).slice(0, 4),
  };
}

/**
 * Reads the track's style. Returns a style or null (the shot then uses the
 * general dance direction).
 */
export async function readDanceStyle(info, { fetchImpl = fetch, apiKey = process.env.OPENAI_API_KEY, model = rewriteModel(), timeoutMs = 12_000 } = {}) {
  if (!apiKey) return null;
  try {
    const res = await fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        reasoning: { effort: 'low' },
        max_output_tokens: 1200,
        input: [{ role: 'user', content: danceStyleBrief(info) }],
        text: { format: { type: 'json_schema', name: 'dance_style', strict: true, schema: SCHEMA } },
      }),
    });
    if (!res.ok) { console.warn('dance style unavailable', res.status); return null; }
    return normalizeDanceStyle(JSON.parse(outputText(await res.json()) || '{}'));
  } catch (error) {
    console.warn('dance style failed to run', error?.message);
    return null;
  }
}

/**
 * The project's saved style for this song, or a fresh read saved for the
 * next dance shot. `project.visual_identity.dance_style = { song_id, ... }`.
 */
export async function danceStyleFor({ project, song, bpm, lyrics, scenePrompt, updateRows, read = readDanceStyle }) {
  // The creator asked for a style by name in this shot ("pop and lock"):
  // that style, its real moves, for this shot only.
  const asked = styleNamedIn(scenePrompt);
  if (asked) return normalizeDanceStyle({ style: asked.key, genre: asked.name, scene: '', confidence: 'high', moves: [], feel: '', avoid: [] });
  const saved = project?.visual_identity?.dance_style;
  // Styles saved before the move library are read again.
  if (saved && saved.song_id === song?.id && saved.library === LIBRARY_VERSION) return normalizeDanceStyle(saved);
  const named = styleNamedIn([project?.title, project?.logline, project?.visual_identity?.style].filter(Boolean).join(' '));
  const style = named ? normalizeDanceStyle({ style: named.key, genre: named.name, scene: '', confidence: 'high', moves: [], feel: '', avoid: [] }) : normalizeDanceStyle(await read({
    trackName: song?.name,
    bpm,
    lyrics,
    brief: [project?.title, project?.logline, project?.visual_identity?.style].filter(Boolean).join('. '),
    scenePrompt,
  }));
  if (style && project?.id && updateRows) {
    await Promise.resolve(updateRows('projects', { id: `eq.${project.id}` }, {
      visual_identity: { ...(project.visual_identity || {}), dance_style: { ...style, song_id: song?.id || null } },
    })).catch(() => {});
  }
  // No read (no key, timeout): real moves of the style that fits the tempo.
  return style || tempoStyle(bpm);
}

/** A library style chosen from the tempo alone. */
export function tempoStyle(bpm) {
  const lib = styleForTempo(bpm);
  return normalizeDanceStyle({ style: lib.key, genre: lib.name, scene: '', confidence: 'low', moves: [], feel: '', avoid: [] });
}

/** The choreography lines for the dance prompt ('' without a style). */
export function choreographyLines(style, { maxMoves = 4 } = {}) {
  const s = normalizeDanceStyle(style);
  if (!s) return '';
  const lib = styleByKey(s.style);
  return [
    `Choreography: ${lib.name}${s.scene ? ` as danced in ${s.scene}` : ` (${lib.origin})`}. Feel: ${s.feel || lib.feel}.`,
    // A shot is one phrase of choreography: a few real moves done well, not
    // a medley. Each move is spelled out as body mechanics for the model.
    `Moves (${isFreestyle(lib.key) ? `each dancer freestyles with these real ${lib.name.toLowerCase()} moves, riding the beat their own way like a real cypher` : `the phrase is built from these real ${lib.name.toLowerCase()} moves, done cleanly in unison`}): ${s.moves.slice(0, Math.max(1, maxMoves)).map((mv) => `${mv.name}: ${mv.body}`).join('; ')}.`,
    `Not: ${[...lib.never, ...s.avoid].slice(0, 6).join(', ')}.`,
  ].filter(Boolean).join(' ');
}
