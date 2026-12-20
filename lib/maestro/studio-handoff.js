// Hands a Maestro show to the CineXVideo Studio, where its episodes are made
// with AI video (the same paid pipeline, prices and approvals as every other
// Studio episode). Pure: turns a Showrunner plan into the Studio's series
// outline, character bible and per-episode Director plans. Free to run.
//
// The Studio makes each scene as one still (its first frame) and one AI
// video take of 4-10 seconds, at most 12 scenes per episode, so Maestro's
// short shots are grouped into Studio scenes of about 5-10 seconds.

import { arr } from './util.js';
import { normalizeRig } from './characters.js';
import { elevenVoiceFor, elevenVoiceWords } from './voices.js';

export const STUDIO_SCENE_MIN = 4;
export const STUDIO_SCENE_MAX = 10;
export const STUDIO_SCENES_MAX = 12;
export const STUDIO_STYLE = 'Animation';

const SKIN = [
  ['#f6d3b3', 'fair'], ['#eab48c', 'light'], ['#d29a6c', 'warm tan'], ['#b57a4f', 'medium brown'],
  ['#8d5a3b', 'brown'], ['#6b3f28', 'deep brown'], ['#4a2a1a', 'very dark brown'],
];
const NAMED = [
  ['#000000', 'black'], ['#1b1412', 'black'], ['#3b2416', 'dark brown'], ['#6a3e1f', 'brown'], ['#a8662c', 'auburn'],
  ['#d9a74a', 'golden blonde'], ['#c9c3bd', 'silver grey'], ['#7b2f3a', 'burgundy'], ['#2c3e7a', 'navy'],
  ['#e4572e', 'orange-red'], ['#2e86ab', 'steel blue'], ['#f3a712', 'mustard yellow'], ['#29335c', 'dark navy'],
  ['#a1c181', 'sage green'], ['#7b4b94', 'purple'], ['#e9d8a6', 'cream'], ['#c8553d', 'rust'], ['#3f88c5', 'sky blue'],
  ['#44bba4', 'teal'], ['#f2f4f3', 'white'], ['#22223b', 'charcoal'], ['#ffffff', 'white'], ['#808080', 'grey'],
  ['#cc0000', 'red'], ['#2e7d32', 'green'], ['#4b6cb7', 'blue'], ['#f06292', 'pink'], ['#795548', 'brown'],
];

function rgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function nearest(hex, table) {
  const [r, g, b] = rgb(hex);
  let best = table[0][1];
  let bestD = Infinity;
  for (const [h, name] of table) {
    const [r2, g2, b2] = rgb(h);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bestD) { bestD = d; best = name; }
  }
  return best;
}

export const colourName = (hex) => nearest(hex, NAMED);

const HAIR = {
  short: 'short hair', long: 'long straight hair', curly: 'curly hair', bun: 'hair in a bun', ponytail: 'hair in a high ponytail',
  afro: 'a full afro', bald: 'a bald head', spiky: 'spiky hair', bob: 'a bob haircut', buzz: 'a buzz cut', locs: 'shoulder-length locs', wavy: 'wavy hair',
};
const TOPS = { tee: 't-shirt', hoodie: 'hoodie', jacket: 'zip jacket', dress: 'dress', suit: 'suit jacket and shirt', coat: 'long coat', sweater: 'sweater', shirt: 'button-up shirt', vest: 'vest' };
const BOTTOMS = { pants: 'trousers', jeans: 'jeans', skirt: 'skirt', shorts: 'shorts' };
const SHOES = { sneakers: 'sneakers', boots: 'boots', shoes: 'shoes', heels: 'heels', sandals: 'sandals' };
const ACCESSORY = { glasses: 'round glasses', cap: 'a cap', beanie: 'a beanie', headphones: 'headphones around the neck', scarf: 'a scarf', bag: 'a messenger bag across the body', badge: 'a badge', none: '' };

function buildWords(b) {
  const tall = b.height >= 1.08 ? 'tall' : b.height <= 0.86 ? 'short' : 'average height';
  const frame = b.width >= 1.15 ? 'broad build' : b.width <= 0.88 ? 'slim build' : 'medium build';
  return `${tall}, ${frame}`;
}

/** The fixed look, outfit and voice text the Studio writes into every shot. */
export function describeRig(rigInput, who = {}) {
  const r = normalizeRig(rigInput);
  const f = r.face;
  const look = [
    `2D cartoon character, ${buildWords(r.build)}`,
    `${nearest(r.skin, SKIN)} skin`,
    r.hair.style === 'bald' ? 'bald' : `${colourName(r.hair.color)} ${HAIR[r.hair.style] || 'hair'}`,
    `${colourName(r.eyes.color)} ${f.eyes} eyes`,
    `${f.shape} face`,
    f.freckles ? 'freckles' : '',
    f.facialHair !== 'none' ? `a ${f.facialHair.replace(/_/g, ' ')}` : '',
  ].filter(Boolean).join(', ');
  const o = r.outfit;
  const outfit = [
    `a ${colourName(o.top.color)} ${TOPS[o.top.style] || o.top.style} with ${colourName(o.top.accent)} details`,
    o.top.style === 'dress' ? '' : `${colourName(o.bottom.color)} ${BOTTOMS[o.bottom.style] || o.bottom.style}`,
    `${colourName(o.shoes.color)} ${SHOES[o.shoes.style] || o.shoes.style}`,
    ACCESSORY[r.accessory] || '',
  ].filter(Boolean).join(', ');
  const finalVoice = elevenVoiceWords(elevenVoiceFor(r.voice, who.name || '', who.role || ''));
  const voice = `${finalVoice ? `a ${finalVoice}` : `${r.voice.variant.startsWith('f') ? 'a female' : 'a male'} ${r.voice.pitch >= 62 ? 'higher' : r.voice.pitch <= 35 ? 'low' : 'mid-range'} voice`}, ${r.voice.delivery} delivery${r.voice.accent && r.voice.accent !== 'us' && !finalVoice ? `, ${r.voice.accent} accent` : ''}`;
  return { look: look.slice(0, 400), outfit: outfit.slice(0, 300), voice: voice.slice(0, 200) };
}

/** The Studio's character card for one Maestro cast member. */
export function bibleCharacter(member) {
  const d = describeRig(member.rig, member);
  return {
    name: String(member.name || member.rig?.name || '').slice(0, 60),
    role: String(member.role || '').slice(0, 200),
    look: d.look,
    outfit: d.outfit,
    voice: d.voice,
    personality: [member.rig?.personality, member.goal ? `wants ${member.goal}` : '', member.flaw ? `flaw: ${member.flaw}` : ''].filter(Boolean).join('; ').slice(0, 300),
    relationships: '',
  };
}

const PURPOSE_EMOTION = { hook: 'tension', setup: 'playful', complication: 'tension', turn: 'sadness', climax: 'defiance', cliffhanger: 'tension', finale: 'release' };
const FRAMING = { wide: 'wide shot', two: 'two-shot', medium: 'medium shot', close: 'close-up', over: 'over-the-shoulder shot' };
const MOVE = { static: 'locked-off camera', push: 'slow push in', pull: 'slow pull back', pan: 'gentle pan' };

/** Series outline + bible for the Studio's createSeries (free bookkeeping). */
export function studioSeriesPlan(plan) {
  return {
    title: plan.series?.title || 'Untitled show',
    logline: plan.series?.logline || '',
    tone: `${plan.series?.genre || 'comedy'} animated series; 2D cartoon style with clean line art and cel shading`,
    characters: arr(plan.cast).map(bibleCharacter),
    locations: arr(plan.locations).map((l) => ({ name: l.name, look: `${l.description || l.name}, painted 2D animation background` })),
    plot_threads: arr(plan.series?.threads).map((t) => ({ name: typeof t === 'string' ? t : t?.name, setup: typeof t === 'string' ? '' : t?.setup || '' })).filter((t) => t.name),
    episodes: arr(plan.episodes).map((e) => ({
      number: e.number,
      title: e.title,
      logline: e.logline || '',
      summary: arr(e.scenes).map((s) => s.summary).filter(Boolean).join(' ').slice(0, 1200) || e.logline || e.title,
      threads: [],
      cliffhanger: arr(e.scenes).at(-1)?.turn || '',
    })),
  };
}

/** Splits a list of shots into groups of about 5-10 seconds. */
function groupShots(shots, maxGroups) {
  const total = shots.reduce((a, s) => a + (Number(s.duration) || 3), 0);
  const groups = Math.max(1, Math.min(maxGroups, Math.max(Math.ceil(total / STUDIO_SCENE_MAX), Math.round(total / 7) || 1)));
  const target = total / groups;
  const out = [[]];
  let acc = 0;
  for (const sh of shots) {
    const d = Number(sh.duration) || 3;
    if (out.at(-1).length && acc + d / 2 > target * out.length && out.length < groups) out.push([]);
    out.at(-1).push(sh);
    acc += d;
  }
  return out;
}

function scriptLines(lines, names) {
  let text = '';
  for (const l of lines) {
    const next = `${text ? ' ' : ''}${names[l.speaker] || 'Someone'}: ${String(l.text || '').replace(/["\u201c\u201d:]/g, '')}`;
    if ((text + next).length > 230) break;
    text += next;
  }
  return text;
}

/** One episode as a Studio Director plan (scenes of 4-10 s, at most 12). */
export function studioEpisodePlan(plan, episodeNumber) {
  const ep = arr(plan.episodes).find((e) => e.number === episodeNumber);
  if (!ep) return null;
  const cast = arr(plan.cast);
  const full = Object.fromEntries(cast.map((c) => [c.id, c.name]));
  const short = Object.fromEntries(cast.map((c) => [c.id, String(c.name || '').split(' ')[0]]));
  const locations = Object.fromEntries(arr(plan.locations).map((l) => [l.id, l]));
  const sceneList = arr(ep.scenes);
  // Budget the 12 Studio scenes across Maestro scenes by length.
  // Shot lengths in the plan are before dialogue is timed; scale them to
  // the episode's estimated running time.
  const raw = sceneList.map((sc) => arr(sc.shots).reduce((a, s) => a + (Number(s.duration) || 3), 0));
  const rawTotal = raw.reduce((a, b) => a + b, 0) || 1;
  const scale = Math.max(1, (Number(ep.estimated_seconds) || Number(ep.target_seconds) || rawTotal) / rawTotal);
  const lengths = raw.map((len) => len * scale);
  const budget = lengths.map((len) => Math.max(1, Math.ceil(len / STUDIO_SCENE_MAX), Math.round(len / 7)));
  while (budget.reduce((a, b) => a + b, 0) > STUDIO_SCENES_MAX) budget[budget.indexOf(Math.max(...budget))] -= 1;
  const scenes = [];
  sceneList.forEach((sc, i) => {
    const loc = locations[sc.location] || {};
    const shots = arr(sc.shots).map((s) => ({ ...s, duration: (Number(s.duration) || 3) * scale }));
    for (const group of groupShots(shots, budget[i])) {
      if (!group.length) continue;
      const seconds = Math.round(group.reduce((a, s) => a + s.duration, 0));
      const first = group[0];
      const lines = group.flatMap((s) => arr(s.lines).map((id) => arr(sc.lines).find((l) => l.id === (id?.id || id)) || null)).filter(Boolean);
      const spoken = lines.length ? lines : [];
      const who = arr(first.blocking).map((b) => `${full[b.id] || b.id} (${b.expression || 'neutral'}, ${b.to === 'left' ? 'on the left' : b.to === 'right' ? 'on the right' : 'in the centre'})`).join(' and ');
      const action = group.map((s) => s.action).filter(Boolean).join(' ') || sc.summary || '';
      const prompt = [
        `${FRAMING[first.framing] || 'medium shot'} in ${loc.name || sc.location_name || 'the set'}${loc.description ? ` (${loc.description})` : ''}.`,
        who ? `${who}.` : '',
        action,
        spoken.length ? `${short[spoken[0].speaker] || 'They'} talks${spoken.length > 1 ? ' and the others answer' : ''}.` : '',
      ].filter(Boolean).join(' ').slice(0, 2400);
      scenes.push({
        title: `${sc.location_name || loc.name || 'Scene'} ${scenes.length + 1}`.slice(0, 200),
        purpose: String(sc.summary || '').slice(0, 2000),
        emotion: PURPOSE_EMOTION[sc.purpose] || 'playful',
        intensity: sc.purpose === 'climax' ? 8 : 6,
        viewer_feeling: '',
        duration_seconds: Math.min(STUDIO_SCENE_MAX, Math.max(STUDIO_SCENE_MIN, seconds)),
        shot_direction: `${FRAMING[first.framing] || 'medium shot'}, ${MOVE[first.move] || 'locked-off camera'}. 2D animation.`,
        prompt,
        dialogue: scriptLines(spoken, short),
      });
    }
  });
  return {
    creative_title: ep.title,
    logline: ep.logline || '',
    visual_identity: {
      palette: [],
      lighting: 'Bright, readable animation lighting with soft shadows; warm interiors, colourful exteriors.',
      camera_language: 'Classic TV animation coverage: establishing wides, two-shots and medium shots, close-ups for reactions.',
    },
    characters: cast.map((c) => c.name),
    locations: [...new Set(sceneList.map((sc) => locations[sc.location]?.name || sc.location_name).filter(Boolean))],
    outfits: [],
    scenes: scenes.slice(0, STUDIO_SCENES_MAX),
    emotional_arc: { audience_feeling: '', journey: '' },
  };
}
