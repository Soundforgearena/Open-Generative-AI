// Pure helpers for the AI Video Creation Studio. No browser or network access,
// so every rule here is covered by unit tests.
import { EMOTIONS, EMOTION_KEYS, emotionCues } from '../director/emotion.js';
import { TEXT_MOTION_RULE, signWords, textRule } from '../director/signage.js';

export const SHOT_TYPES = ['Extreme Wide Shot', 'Wide Shot', 'Full Shot', 'Medium Shot', 'Medium Close-Up', 'Close-Up', 'Extreme Close-Up', 'Over-the-Shoulder', 'Point of View', 'Aerial'];
export const MOVEMENTS = ['Static', 'Slow Push In', 'Pull Out', 'Pull Back Reveal', '360 Orbit', 'Drone Reveal', 'Pan Left', 'Pan Right', 'Tilt Up', 'Tilt Down', 'Dolly Track', 'Crane Up', 'Orbit', 'Handheld'];

// What each move tells the video model. Reveal moves start on the person and
// open up to show the whole place around them, so a shot is never just a face.
export const MOVE_WORDS = {
  Static: 'locked-off camera',
  'Slow Push In': 'camera slowly pushes in',
  'Pull Out': 'camera pulls back to show the surroundings',
  'Pull Back Reveal': 'camera starts close on the subject and pulls back into a wide shot that reveals the whole location around them',
  '360 Orbit': 'camera makes a full 360-degree orbit around the subject, revealing the location on every side',
  'Drone Reveal': 'drone camera rises and sweeps out to reveal the vast location around the subject',
  'Pan Left': 'camera pans left',
  'Pan Right': 'camera pans right',
  'Tilt Up': 'camera tilts up',
  'Tilt Down': 'camera tilts down',
  'Dolly Track': 'camera tracks alongside the subject',
  'Crane Up': 'camera cranes up and over the scene',
  Orbit: 'camera arcs around the subject',
  Handheld: 'handheld camera moving with the action',
};
export const ANGLES = ['Eye Level', 'Slight Low Angle', 'Low Angle', 'High Angle', "Bird's Eye", 'Dutch Angle', "Worm's Eye"];
export const LENSES = ['14mm (ultra wide)', '24mm (wide)', '35mm (cinematic)', '50mm (natural)', '85mm (portrait)', '135mm (telephoto)', '40mm (anamorphic)'];
export const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:5', '21:9'];
export const FRAME_RATES = ['24 fps', '25 fps', '30 fps'];
export const RESOLUTIONS = [
  { value: '720p', label: '1280 × 720 (HD)', rank: 720 },
  { value: '1080p', label: '1920 × 1080 (Full HD)', rank: 1080 },
];

export const DEFAULT_CONTROLS = Object.freeze({
  shot: 'Wide Shot',
  movement: 'Slow Push In',
  angle: 'Slight Low Angle',
  lens: '35mm (cinematic)',
  tags: [],
  fps: '24 fps',
  resolution: '720p',
  // Dance shots move to the song's beat: 'auto' = scenes about dancing.
  dance: 'auto',
  // How the audience should feel ('' = not set yet) and how strongly (1-10).
  emotion: '',
  intensity: 6,
  // What the character says out loud in this shot ('' = no speech). When set,
  // the video is made with sound: the voice, lip-synced, plus natural ambience.
  dialogue: '',
  // Episodes: 'continue' = this scene starts on the exact last frame of the
  // scene before it (seamless); 'cut' = a deliberate new shot.
  flow: 'continue',
  notes: '',
});
export const DIALOGUE_MAX = 240;
export const DANCE_MODES = ['auto', 'on', 'off'];

const MARKER = 'cinex-studio:v1';

/** Shot direction is stored as tagged JSON; legacy plain text survives as notes. */
export function parseShotDirection(text) {
  if (typeof text === 'string' && text.startsWith(MARKER)) {
    try {
      const parsed = JSON.parse(text.slice(MARKER.length));
      return { ...DEFAULT_CONTROLS, ...sanitizeControls(parsed) };
    } catch {
      return { ...DEFAULT_CONTROLS };
    }
  }
  return { ...DEFAULT_CONTROLS, notes: typeof text === 'string' ? text.slice(0, 2000) : '' };
}

export function serializeShotDirection(controls) {
  return MARKER + JSON.stringify(sanitizeControls(controls));
}

function pick(list, value, fallback) {
  return list.includes(value) ? value : fallback;
}

export function sanitizeControls(input = {}) {
  return {
    shot: pick(SHOT_TYPES, input.shot, DEFAULT_CONTROLS.shot),
    movement: pick(MOVEMENTS, input.movement, DEFAULT_CONTROLS.movement),
    angle: pick(ANGLES, input.angle, DEFAULT_CONTROLS.angle),
    lens: pick(LENSES, input.lens, DEFAULT_CONTROLS.lens),
    fps: pick(FRAME_RATES, input.fps, DEFAULT_CONTROLS.fps),
    resolution: RESOLUTIONS.some((r) => r.value === input.resolution) ? input.resolution : DEFAULT_CONTROLS.resolution,
    dance: pick(DANCE_MODES, input.dance, DEFAULT_CONTROLS.dance),
    emotion: EMOTION_KEYS.includes(input.emotion) ? input.emotion : '',
    intensity: Number.isFinite(Number(input.intensity)) ? Math.min(10, Math.max(1, Math.round(Number(input.intensity)))) : DEFAULT_CONTROLS.intensity,
    tags: normalizeTags(input.tags),
    dialogue: cleanDialogue(input.dialogue),
    flow: input.flow === 'cut' ? 'cut' : 'continue',
    notes: typeof input.notes === 'string' ? input.notes.slice(0, 2000) : '',
  };
}

/** One line of speech: plain text, no stage-quote marks, at most DIALOGUE_MAX. */
export function cleanDialogue(text) {
  if (typeof text !== 'string') return '';
  // A trailing space is kept so the line can be typed word by word.
  return text.replace(/[\u0000-\u001f]+/g, ' ').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').replace(/^ /, '').slice(0, DIALOGUE_MAX);
}

/**
 * The spoken part of a video prompt. The video model voices words given in
 * quotes and syncs the lips to them; delivery comes from the scene's feeling.
 */
export function dialoguePrompt(controls) {
  const c = sanitizeControls(controls);
  const line = c.dialogue.trim();
  if (!line) return '';
  const delivery = EMOTIONS[c.emotion] ? `, the voice carrying ${EMOTIONS[c.emotion].label.toLowerCase()} (${c.intensity}/10)` : '';
  const sound = 'Natural voices and room sound only: no music, no narrator, no subtitles or on-screen text.';
  // Script lines with speakers: 'Vampire: You're outnumbered. Blade: ...'
  const turns = [...line.matchAll(/([A-Z][\w .'\u2019-]{0,30}):\s*([^:]+?)(?=\s+[A-Z][\w .'\u2019-]{0,30}:\s|$)/g)];
  if (turns.length >= 2) {
    const said = turns.map((t) => `${t[1].trim()} says "${t[2].trim()}"`).join(', then ');
    return `On camera, in this order, ${said}; each speaker's lips in sync with their own line${delivery}. ${sound}`;
  }
  return `The character speaks this line clearly on camera, lips in sync: "${line}"${delivery}. Natural voice and room sound only: no music, no narrator, no subtitles or on-screen text.`;
}

const SPEECH_VERB = /\b(?:say|says|said|saying|whisper|whispers|whispered|shout|shouts|shouted|yell|yells|yelled|ask|asks|asked|reply|replies|replied|mutter|mutters|muttered|tell|tells|told|answer|answers|answered|scream|screams|screamed|growl|growls|growled|snap|snaps|snapped|speak|speaks|spoke|goes|line)\b[^"\u201c\u201d]{0,40}?[:,]?\s*["\u201c]([^"\u201c\u201d]{1,240})["\u201d]/gi;

export const WRITTEN_THING = /\b(?:sign|signs|signage|poster|banner|board|billboard|label|screen|neon|card|graffiti|shirt|t-shirt|note|letter|text|message|plate|tag|marquee|menu|headline|caption|tattoo|logo)\b[^.]{0,20}$/i;

/**
 * A line the creator wrote into the shot description or notes instead of
 * the Dialogue box ('He smirks and says, "Wrong night."'). Only quotes that
 * follow a speech verb count, so a sign's words or a title never get voiced.
 */
export function quotedSpeech(text) {
  if (typeof text !== 'string' || (!text.includes('"') && !/[\u201c\u201d]/.test(text))) return '';
  const lines = [];
  for (const m of text.matchAll(SPEECH_VERB)) {
    // 'a neon sign saying "OPEN"' is writing in the frame, not a voice.
    if (WRITTEN_THING.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
    const line = cleanDialogue(m[1]).trim();
    if (line) lines.push(line);
  }
  // Script format: 'Blade: "You're underestimating me."' on its own line.
  // Each line keeps its speaker so the right character says it.
  for (const m of text.matchAll(SCRIPT_LINE)) {
    const line = cleanDialogue(m[2]).trim();
    if (line) lines.push(`${m[1].trim()}: ${line}`);
  }
  return cleanDialogue(lines.join(' ')).trim();
}

// A speaker is one to three capitalised words ('Blade', 'Old Man'), so a
// sentence such as 'She whispers: "Run."' is left to the speech-verb rule.
const SCRIPT_LINE = /(?:^|\n)[ \t]*([A-Z][\w'\u2019-]*(?:[ ][A-Z][\w'\u2019-]*){0,2})(?:\s*\([^)\n]{0,30}\))?:[ \t]*["\u201c]([^"\u201c\u201d\n]{1,240})["\u201d]/g;

/**
 * What the character says in a scene: the Dialogue box, else a quoted line
 * in the shot description, else one in the shot notes.
 */
export function sceneDialogue({ prompt, controls } = {}) {
  const c = sanitizeControls(controls);
  return c.dialogue.trim() || quotedSpeech(prompt) || quotedSpeech(c.notes);
}

export function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of tags) {
    const tag = String(raw || '').toLowerCase().replace(/[^a-z0-9 \-]/g, '').trim().slice(0, 32);
    if (tag && !seen.has(tag)) { seen.add(tag); out.push(tag); }
    if (out.length >= 12) break;
  }
  return out;
}

/** Resolutions a model supports, capped by the catalog's max_resolution. */
export function resolutionsFor(maxResolution) {
  const cap = Number(String(maxResolution || '720').replace(/\D/g, '')) || 720;
  const allowed = RESOLUTIONS.filter((r) => r.rank <= cap);
  return allowed.length ? allowed : [RESOLUTIONS[0]];
}

/** The exact prompt sent to the provider: story prompt + camera language + style. */
export function buildProviderPrompt({ prompt, controls, style, sung = false, signText = '', episode = false }) {
  const c = sanitizeControls(controls);
  const parts = [String(prompt || '').trim()];
  // The feeling comes first: it shapes faces, bodies, light and colour.
  // Episodes get only the feeling, never the music-video gestures, crowd
  // ("confetti falling, everyone together") or party light.
  if (c.emotion) parts.push(emotionCues(c.emotion, c.intensity, { sung, crowd: !episode, drama: episode }));
  parts.push(`${c.shot}, ${MOVE_WORDS[c.movement] || c.movement.toLowerCase()}, ${c.angle.toLowerCase()}, ${c.lens.replace(/\s*\(.*\)/, '')} lens`);
  if (style) parts.push(String(style).trim());
  if (c.tags.length) parts.push(c.tags.join(', '));
  // Real footage has real writing: signs show sensible, correctly spelled words.
  parts.push(textRule(signWords(`${prompt || ''} ${style || ''}`, signText)));
  parts.push(TEXT_MOTION_RULE);
  parts.push(`${c.fps.replace(' fps', 'fps')} film cadence`);
  return parts.filter(Boolean).join('. ').replace(/\.\./g, '.').slice(0, 4800);
}

/** Flight Path health: good, warning, issue, or pending (not generated yet). */
export function sceneHealth(scene) {
  if (!scene) return 'pending';
  if (scene.status === 'failed') return 'issue';
  // An approved take is good; a take waiting for your review is a warning.
  if (scene.status === 'approved') return 'good';
  if (scene.status === 'needs_review' || scene.status === 'generating') return 'warning';
  if (scene.continuity_locked) return 'good';
  return 'pending';
}

/**
 * Timeline time labels that fit without overlapping: keeps a label only when
 * it sits at least minPx after the previous one and clear of the end label.
 */
export function rulerMarks(offsets = [], total = 0, widthPx = 0, minPx = 46) {
  if (!total || !widthPx) return offsets;
  const px = (t) => (t / total) * widthPx;
  const out = [];
  let last = -Infinity;
  for (const o of offsets) {
    const x = px(o.start);
    if (x - last < minPx || widthPx - x < minPx) continue;
    out.push(o);
    last = x;
  }
  return out;
}

/** Deterministic newest-first take order: version, then created_at, then id. */
export function orderVersions(versions = []) {
  const time = (version) => {
    const parsed = Date.parse(version?.created_at || '');
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return [...(versions || [])].sort((a, b) => (
    (Number(b?.version) || 0) - (Number(a?.version) || 0)
    || time(b) - time(a)
    || String(b?.id ?? '').localeCompare(String(a?.id ?? ''))
  ));
}

/** Review the newest take with output, then the approved take, then the newest take. */
export function previewTake(versions = []) {
  const ordered = orderVersions(versions);
  return ordered.find((version) => version.output_url)
    || ordered.find((version) => version.approved)
    || ordered[0]
    || null;
}

/** Continuity check between a scene and the next one. */
export function continuityBetween(scene, next) {
  if (!scene || !next) return { state: 'none', label: 'Final scene', matches: [] };
  const a = parseShotDirection(scene.shot_direction);
  const b = parseShotDirection(next.shot_direction);
  const matches = [];
  if (scene.continuity_locked && next.continuity_locked) matches.push('Location', 'Time', 'Character');
  else if (scene.continuity_locked || next.continuity_locked) matches.push('Character');
  if (a.lens === b.lens) matches.push('Lens');
  if (a.fps === b.fps) matches.push('Frame rate');
  const ok = scene.continuity_locked && next.continuity_locked;
  return { state: ok ? 'good' : 'warning', label: ok ? 'Good' : 'Review', matches };
}

export function formatClock(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

/** Deterministic pseudo-waveform for a scene id, so bars never jump between renders. */
export function waveformBars(seed, count = 48) {
  let h = 2166136261;
  for (const ch of String(seed || 'cinex')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const bars = [];
  for (let i = 0; i < count; i += 1) {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const n = ((h >>> 0) % 1000) / 1000;
    const envelope = 0.45 + 0.55 * Math.sin((i / count) * Math.PI);
    bars.push(Math.max(0.12, Math.min(1, n * envelope + 0.1)));
  }
  return bars;
}

/** Cumulative start offsets for each scene on the timeline. */
/**
 * How long a scene plays. Scenes timed to the song play exactly their slice
 * of it (the export does the same); duration_seconds is rounded up, and
 * summing it drifted the picture away from the song by seconds.
 */
export function sceneSeconds(scene) {
  const start = Number(scene?.start_ms);
  const end = Number(scene?.end_ms);
  if (scene?.start_ms !== null && scene?.start_ms !== undefined && Number.isFinite(start) && Number.isFinite(end) && end > start) return (end - start) / 1000;
  return Number(scene?.duration_seconds || 0);
}

export function timelineOffsets(scenes) {
  let t = 0;
  return scenes.map((scene) => {
    const synced = scene?.start_ms !== null && scene?.start_ms !== undefined && Number.isFinite(Number(scene.start_ms)) && Number(scene.end_ms) > Number(scene.start_ms);
    const start = synced ? Number(scene.start_ms) / 1000 : t;
    t = start + sceneSeconds(scene);
    return { id: scene.id, start, end: t };
  });
}

const CAMERA_WORDS = [
  ['shot', [['Extreme Close-Up', /extreme close[- ]?up|\bECU\b/i], ['Medium Close-Up', /medium close[- ]?up|\bMCU\b/i], ['Close-Up', /close[- ]?up/i], ['Over-the-Shoulder', /over[- ]the[- ]shoulder|\bOTS\b/i], ['Point of View', /\bPOV\b|point of view/i], ['Aerial', /aerial|drone/i], ['Extreme Wide Shot', /extreme wide/i], ['Full Shot', /full[- ]body|full shot/i], ['Medium Shot', /medium shot|\bmedium\b/i], ['Wide Shot', /wide shot|\bwide\b|establishing/i]]],
  ['movement', [['360 Orbit', /\b360\b|full orbit|circles? (all the way )?around/i], ['Drone Reveal', /drone|aerial reveal/i], ['Pull Back Reveal', /pull[- ]?(back|out)[^.,;]{0,20}reveal|reveal[^.,;]{0,20}pull[- ]?(back|out)/i], ['Static', /locked[- ]off|static|tripod|still frame/i], ['Slow Push In', /push[- ]?in|dolly in|slow push/i], ['Pull Out', /pull[- ]?(out|back)|dolly out/i], ['Orbit', /orbit|arc around/i], ['Handheld', /handheld|hand-held/i], ['Dolly Track', /track(ing)?|dolly/i], ['Crane Up', /crane/i], ['Pan Left', /pan left/i], ['Pan Right', /pan right|\bpans?\b/i], ['Tilt Up', /tilt up/i], ['Tilt Down', /tilt down/i]]],
  ['angle', [["Bird's Eye", /bird'?s[- ]eye|overhead|top[- ]down/i], ["Worm's Eye", /worm'?s[- ]eye/i], ['Dutch Angle', /dutch/i], ['Slight Low Angle', /slight(ly)? low/i], ['Low Angle', /low[- ]angle/i], ['High Angle', /high[- ]angle/i], ['Eye Level', /eye[- ]level/i]]],
];

/**
 * Camera settings named in the Director's own written direction ("Locked-off
 * 50mm medium close-up"). Only what the text names is returned, so the
 * feeling's default camera fills the rest. The shot size is read from the
 * written direction first, then the scene text.
 */
export function cameraFromText(direction = '', scene = '') {
  const out = {};
  for (const [key, options] of CAMERA_WORDS) {
    for (const text of [direction, scene]) {
      const hit = options.find(([, re]) => re.test(String(text || '')));
      if (hit) { out[key] = hit[0]; break; }
    }
  }
  const mm = String(direction || scene || '').match(/\b(14|24|35|40|50|85|135)\s?mm\b/i);
  if (mm) out.lens = LENSES.find((l) => l.startsWith(`${mm[1]}mm`));
  return out;
}
