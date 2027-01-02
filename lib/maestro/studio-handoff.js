// Hands a Maestro show to the CineXVideo Studio, where its episodes are made
// with AI video (the same paid pipeline, prices and approvals as every other
// Studio episode). Pure: turns a Showrunner plan into the Studio's series
// outline, character bible and per-episode Director plans. Free to run.
//
// The Studio makes each scene as one still (its first frame) and one AI
// video take of 4-10 seconds, at most 12 scenes per episode, so Maestro's
// short shots are grouped into Studio scenes of about 5-10 seconds.

import { actingFor } from './acting.js';
import { actionSeconds } from './treatment.js';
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
    `original anime character, ${buildWords(r.build)}`,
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
  // The creator's own words (typed, or read from their treatment) win over
  // the storyboard rig: they are what every shot is drawn from.
  const typed = String(member.look_text || member.looks || '').trim();
  const look = typed ? `original anime character, ${typed}` : d.look;
  const powers = String(member.powers || '').trim();
  return {
    name: String(member.name || member.rig?.name || '').slice(0, 60),
    role: [member.role, member.alias ? `known as ${member.alias}` : '', member.age ? `age ${member.age}` : ''].filter(Boolean).join(', ').slice(0, 200),
    look: (powers && look.length < 300 ? `${look}; powers on screen: ${powers}` : look).slice(0, 400),
    outfit: String(member.outfit_text || '').trim().slice(0, 300) || d.outfit,
    voice: [d.voice, member.voice_text].filter(Boolean).join('; ').slice(0, 200),
    personality: [member.rig?.personality, member.goal ? `wants ${member.goal}` : '', member.flaw ? `flaw: ${member.flaw}` : '', member.weakness ? `weakness: ${member.weakness}` : '', member.continuity ? `track: ${member.continuity}` : ''].filter(Boolean).join('; ').slice(0, 300),
    relationships: String(member.relationships || '').slice(0, 400),
  };
}

const ACTION_WORDS = 'Dynamic anime action: big poses, speed lines, motion blur, glowing energy effects.';
const PURPOSE_EMOTION = { hook: 'tension', setup: 'playful', complication: 'tension', turn: 'sadness', climax: 'defiance', cliffhanger: 'tension', finale: 'release' };
const FRAMING = { wide: 'wide shot', two: 'two-shot', medium: 'medium shot', close: 'close-up', over: 'over-the-shoulder shot' };
const MOVE = { static: 'locked-off camera', push: 'slow push in', pull: 'slow pull back', pan: 'gentle pan' };

/** Series outline + bible for the Studio's createSeries (free bookkeeping). */
export function studioSeriesPlan(plan) {
  return {
    title: plan.series?.title || 'Untitled show',
    logline: plan.series?.logline || '',
    tone: [`${plan.series?.genre_words || plan.series?.genre || 'comedy'} anime series; modern Japanese TV anime style: crisp line art, cel shading, lush hand-painted backgrounds, cinematic angles, dynamic action`, plan.series?.setting ? `Setting: ${plan.series.setting}` : '', plan.series?.tone ? `Tone: ${plan.series.tone}` : ''].filter(Boolean).join('. ').slice(0, 400),
    characters: arr(plan.cast).map(bibleCharacter),
    locations: arr(plan.locations).map((l) => ({ name: l.name, look: `${l.description || l.name}, lush hand-painted anime background with atmospheric light` })),
    plot_threads: [
      ...arr(plan.series?.threads).map((t) => ({ name: typeof t === 'string' ? t : t?.name, setup: typeof t === 'string' ? '' : t?.setup || '' })),
      ...arr(plan.series?.continuity_rules).map((r) => ({ name: `Continuity: ${String(r).slice(0, 100)}`, setup: String(r) })),
    ].filter((t) => t.name),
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
  const short = Object.fromEntries(cast.map((c) => [c.id, c.short || String(c.name || '').split(' ')[0]]));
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
      // One character acts per shot: the speaker, or whoever is on screen first.
      const lead = arr(first.blocking).find((b) => b.id === spoken[0]?.speaker) || arr(first.blocking)[0];
      const action = group.map((s) => s.action).filter(Boolean).join(' ') || sc.summary || '';
      const prompt = [
        `${FRAMING[first.framing] || 'medium shot'} in ${loc.name || sc.location_name || 'the set'}${loc.description ? ` (${loc.description})` : ''}.`,
        who ? `${who}.` : '',
        action,
        lead ? `${short[lead.id] || 'They'}: ${actingFor(lead.expression)}.` : '',
        sc.purpose === 'climax' ? ACTION_WORDS : '',
        spoken.length ? `${short[spoken[0].speaker] || 'They'} talks${spoken.length > 1 ? ' and the others answer' : ''}.` : '',
      ].filter(Boolean).join(' ').slice(0, 2400);
      scenes.push({
        title: `${sc.location_name || loc.name || 'Scene'} ${scenes.length + 1}`.slice(0, 200),
        purpose: String(sc.summary || '').slice(0, 2000),
        emotion: PURPOSE_EMOTION[sc.purpose] || 'playful',
        intensity: sc.purpose === 'climax' ? 8 : 6,
        viewer_feeling: '',
        duration_seconds: Math.min(STUDIO_SCENE_MAX, Math.max(STUDIO_SCENE_MIN, seconds)),
        shot_direction: `${FRAMING[first.framing] || 'medium shot'}, ${MOVE[first.move] || 'locked-off camera'}. Anime.`,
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

// ---------------------------------------------------------------------------
// Voiced hand-off: the acted voices are recorded first, then every scene in
// the Studio is built around them. Each speaking turn becomes its own scene
// framed on the speaker and lip-synced to that exact recording (the Studio's
// one-step performance path); scenes without lines are animated silently.

export const VOICE_LEAD_MS = 300; // the line starts just after the cut
export const VOICE_GAP_MS = 200; // between lines of the same turn

const estimateSeconds = (text) => Math.max(0.7, String(text || '').split(/\s+/).filter(Boolean).length / 2.6 + 0.2);

const audioSecondsOf = (secs) => (lines) => lines.reduce((a, l) => a + secs(l), 0) + (VOICE_GAP_MS / 1000) * Math.max(0, lines.length - 1);
const escapeRe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * An episode's beats in story order. Scenes from a creator's treatment
 * (sc.sequence) keep every action beat where they wrote it, between the
 * lines; other scenes get an establishing moment, then their turns.
 * Beats: establish | action | turn ({ sc, where, present, lines? }).
 */
// Words that make a following name a picture, not a person in the room.
const PICTURE_OF = /\b(image|screen|photo|photograph|picture|footage|hologram|holographic|poster|file|record|records|portrait|surveillance|feed)\b[^.]*$/i;

export function episodeBeats(plan, ep, secs = (l) => estimateSeconds(l.text)) {
  const audioSeconds = audioSecondsOf(secs);
  const cast = arr(plan.cast);
  const locations = Object.fromEntries(arr(plan.locations).map((l) => [l.id, l]));
  const beats = [];
  for (const sc of arr(ep.scenes)) {
    const loc = locations[sc.location] || {};
    const where = `${loc.name || sc.location_name || 'the set'}${loc.description ? ` (${loc.description})` : ''}`;
    const lines = arr(sc.lines).filter((l) => String(l.text || '').trim());
    const present = [...new Set(arr(sc.shots).flatMap((s) => arr(s.blocking).map((b) => b.id)).concat(arr(sc.characters)))];
    let turn = null;
    if (Array.isArray(sc.sequence) && sc.sequence.length) {
      const byId = Object.fromEntries(lines.map((l) => [l.id, l]));
      // Named in the words, unless only as a picture ("a surveillance image of Kato").
      const mentioned = (words) => cast.filter((c) => [c.short, c.alias].filter(Boolean).some((w) => {
        const m = new RegExp(`\\b${escapeRe(w)}\\b`, 'i').exec(words);
        return m && !PICTURE_OF.test(words.slice(Math.max(0, m.index - 40), m.index));
      })).map((c) => c.id);
      // Who is physically in the scene so far, and who "he"/"she" points at.
      const seen = new Set();
      let last = null;
      if (sc.sequence[0]?.kind === 'line' && !sc.continued) beats.push({ kind: 'establish', sc, where, present, action: sc.summary || '', seconds: 4 });
      for (const item of sc.sequence) {
        if (item.kind === 'action') {
          turn = null;
          const prev = beats.at(-1);
          const joined = prev?.kind === 'action' && prev.sc === sc ? `${prev.action} ${item.text}` : null;
          if (joined && actionSeconds(joined) <= 9 && joined.length <= 600) {
            prev.action = joined;
            prev.seconds = actionSeconds(joined);
            const who = mentioned(item.text);
            prev.present = [...new Set([...prev.present, ...who])];
            who.forEach((id) => seen.add(id));
            if (who.length) last = who.at(-1);
          } else {
            const who = mentioned(item.text);
            const pronoun = /\b(he|she|they|him|her|them|his)\b/i.test(item.text);
            if (/^title card\b/i.test(item.text)) { beats.push({ kind: 'action', sc, where, present: [], action: item.text, seconds: actionSeconds(item.text) }); continue; }
            const people = [...new Set([...(pronoun && last && !who.includes(last) && /^(he|she|they|his|her)\b/i.test(item.text) ? [last] : []), ...(who.length ? who : pronoun ? [last || present[0]].filter(Boolean) : [])])];
            people.forEach((id) => seen.add(id));
            if (who.length) last = who.at(-1);
            beats.push({ kind: 'action', sc, where, present: people, action: item.text, seconds: actionSeconds(item.text) });
          }
          continue;
        }
        const l = byId[item.id];
        if (!l) continue;
        if (!l.offscreen) { seen.add(l.speaker); last = l.speaker; }
        if (turn && turn.speaker === l.speaker && Boolean(turn.offscreen) === Boolean(l.offscreen) && audioSeconds([...turn.lines, l]) <= 9.2) turn.lines.push(l);
        else { turn = { kind: 'turn', sc, where, present: [...seen], speaker: l.speaker, lines: [l], ...(l.offscreen ? { offscreen: true } : {}) }; beats.push(turn); }
      }
      continue;
    }
    const silentShots = arr(sc.shots).filter((s) => !arr(s.lines).length);
    const action = silentShots.map((s) => s.action).filter(Boolean).join(' ') || sc.summary || '';
    beats.push({ kind: 'establish', sc, where, present, action, seconds: lines.length ? 4 : Math.max(4, Math.min(8, silentShots.reduce((a, s) => a + (Number(s.duration) || 3), 0))) });
    for (const l of lines) {
      if (turn && turn.speaker === l.speaker && audioSeconds([...turn.lines, l]) <= 9.2) turn.lines.push(l);
      else { turn = { kind: 'turn', sc, where, present, speaker: l.speaker, lines: [l] }; beats.push(turn); }
    }
  }
  return beats;
}

/** Seconds each beat runs (turns from their voices, 4-10 s). */
export function beatSecondsOf(b, secs = (l) => estimateSeconds(l.text)) {
  return b.kind === 'turn' ? Math.min(10, Math.max(4, Math.ceil(audioSecondsOf(secs)(b.lines) + 0.7))) : b.seconds;
}

/**
 * Long episodes in parts the Studio can make (at most 12 scenes, about two
 * minutes, each). A treatment scene too long for one part is split between
 * beats; every line and action beat is kept, in order. Parts become the
 * Studio series' episodes ("Episode 1, part 2"), which continue one into the
 * next. Plans that already fit are returned unchanged.
 */
export function partsPlan(plan, max = STUDIO_SCENES_MAX) {
  const count = (scenes) => episodeBeats(plan, { scenes }).length;
  const out = [];
  let changed = false;
  for (const ep of arr(plan.episodes)) {
    const pieces = [];
    for (const sc of arr(ep.scenes)) {
      if (!Array.isArray(sc.sequence) || count([sc]) <= max) { pieces.push(sc); continue; }
      changed = true;
      let rest = sc.sequence;
      let k = 1;
      while (rest.length) {
        let take = rest.length;
        const piece = (items, n) => ({ ...sc, id: `${sc.id}_${n}`, continued: n > 1, sequence: items, lines: arr(sc.lines).filter((l) => items.some((x) => x.kind === 'line' && x.id === l.id)) });
        while (take > 1 && count([piece(rest.slice(0, take), k)]) > max) take -= 1;
        pieces.push(piece(rest.slice(0, take), k));
        rest = rest.slice(take);
        k += 1;
      }
    }
    const groups = [[]];
    for (const p of pieces) {
      const next = [...groups.at(-1), p];
      if (groups.at(-1).length && count(next) > max) groups.push([p]);
      else groups[groups.length - 1] = next;
    }
    if (groups.length > 1) changed = true;
    groups.forEach((scenes, j) => out.push({ ...ep, scenes, part_of: ep.number, part: j + 1, parts: groups.length, title: groups.length > 1 ? `${ep.title}, part ${j + 1}` : ep.title, estimated_seconds: Math.round(episodeBeats(plan, { scenes }).reduce((a, b) => a + beatSecondsOf(b), 0)) }));
  }
  if (!changed) return plan;
  return { ...plan, episodes: out.map((e, i) => ({ ...e, number: i + 1 })) };
}

/**
 * One episode as voiced Studio scenes.
 * lineSeconds: { [lineId]: seconds of its recorded voice } (estimates are
 * used for lines missing from it, e.g. when pricing before recording).
 * Returns { plan, windows, dropped }: windows[i] belongs to plan.scenes[i]
 * ({ startMs, endMs, lipSync, lineIds }); dropped counts lines left out
 * because the episode would need more than 12 scenes.
 */
export function studioVoicedEpisodePlan(plan, episodeNumber, lineSeconds = {}) {
  const ep = arr(plan.episodes).find((e) => e.number === episodeNumber);
  if (!ep) return null;
  const cast = arr(plan.cast);
  const full = Object.fromEntries(cast.map((c) => [c.id, c.name]));
  const short = Object.fromEntries(cast.map((c) => [c.id, c.short || String(c.name || '').split(' ')[0]]));
  const locations = Object.fromEntries(arr(plan.locations).map((l) => [l.id, l]));
  const secs = (l) => Number(lineSeconds[l.id]) > 0 ? Number(lineSeconds[l.id]) : estimateSeconds(l.text);
  const audioSeconds = (lines) => lines.reduce((a, l) => a + secs(l), 0) + (VOICE_GAP_MS / 1000) * Math.max(0, lines.length - 1);

  const beats = episodeBeats(plan, ep, secs);
  const beatSeconds = (b) => (b.kind === 'turn' ? Math.min(10, Math.max(4, Math.ceil(audioSeconds(b.lines) + 0.7))) : b.seconds);

  // At most 12 scenes: drop establishing beats after the first, then merge
  // the shortest neighbouring turns of one scene that still fit in 10 s.
  let list = beats;
  while (list.length > STUDIO_SCENES_MAX) {
    const i = list.findIndex((b, k) => k > 0 && b.kind === 'establish' && list[k + 1]?.kind === 'turn');
    if (i < 0) break;
    list = list.filter((_, k) => k !== i);
  }
  while (list.length > STUDIO_SCENES_MAX) {
    let best = -1;
    let bestLen = Infinity;
    for (let k = 0; k < list.length - 1; k += 1) {
      const a = list[k];
      const b = list[k + 1];
      if (a.kind !== 'turn' || b.kind !== 'turn' || a.sc !== b.sc) continue;
      const len = audioSeconds([...a.lines, ...b.lines]);
      if (len <= 9.2 && len < bestLen) { best = k; bestLen = len; }
    }
    if (best < 0) break;
    const a = list[best];
    const b = list[best + 1];
    list = [...list.slice(0, best), { ...a, speaker: a.speaker === b.speaker ? a.speaker : null, speakers: [...new Set([a.speaker, b.speaker])], lines: [...a.lines, ...b.lines] }, ...list.slice(best + 2)];
  }
  const kept = list.slice(0, STUDIO_SCENES_MAX);
  const dropped = list.slice(STUDIO_SCENES_MAX).reduce((a, b) => a + (b.lines?.length || 0), 0);

  const scenes = [];
  const windows = [];
  let t = 0;
  let before = null;
  for (const b of kept) {
    const seconds = beatSeconds(b);
    // A shot starts on the last frame of the one before it only when it is
    // the same place and neither is a comms cutaway. A new place (or the
    // first shot of an episode or part, unless it carries on the same scene)
    // is a cut, so nobody from the last place is carried into the new one.
    const flow = before
      ? (before.where === b.where && !before.offscreen && !b.offscreen ? 'continue' : 'cut')
      : (b.sc.continued ? 'continue' : 'cut');
    before = b;
    const names = (ids) => ids.map((id) => full[id] || id).join(' and ');
    let prompt;
    let shot;
    if (b.kind === 'action') {
      const big = b.sc.purpose === 'climax' || /\b(energy|blast|explod|crash|leap|punch|shockwave|fires?|charges?|collide|strike|hurl|slam|erupt|launch)/i.test(b.action);
      shot = `${big ? 'dynamic wide shot, fast tracking camera' : 'cinematic medium-wide shot, slow push in'}. Anime.`;
      prompt = `Cinematic anime shot in ${b.where}: ${b.action}${b.present.length ? ` On screen: ${names(b.present)}.` : ''}${big ? ` ${ACTION_WORDS}` : ''}`.trim();
    } else if (b.kind === 'establish') {
      shot = 'wide shot, slow push in. Anime.';
      prompt = `Wide establishing shot of ${b.where}.${b.present.length ? ` ${names(b.present)} ${b.present.length > 1 ? 'are' : 'is'} here.` : ''} ${b.action}${b.sc.purpose === 'climax' ? ` ${ACTION_WORDS}` : ''}`.trim();
    } else if (b.speaker && b.offscreen) {
      // Heard over comms: cut to the speaker at their own radio or screen,
      // away from the scene, so the voice still has a face to sync to.
      const expression = b.lines[0].expression || 'neutral';
      shot = `medium close-up on ${full[b.speaker] || b.speaker}, locked-off camera. Anime.`;
      prompt = `Medium close-up of ${full[b.speaker] || b.speaker} talking into a headset microphone over comms (${expression}), in a dim room lit by glowing monitors, away from the action. Acting: ${actingFor(expression)}. Only ${short[b.speaker] || 'they'} is in this shot.`;
    } else if (b.speaker) {
      const listeners = b.present.filter((id) => id !== b.speaker);
      const expression = b.lines[0].expression || 'neutral';
      shot = `${listeners.length ? 'medium shot' : 'medium close-up'} on ${full[b.speaker] || b.speaker}, locked-off camera. Anime.`;
      prompt = `Medium shot of ${full[b.speaker] || b.speaker} in ${b.where}, facing camera three-quarters, talking (${expression}).${listeners.length ? ` ${names(listeners)} listening at the edge of frame, back to camera or turned away.` : ''} Acting: ${actingFor(expression)}. Only ${short[b.speaker] || 'they'} speaks in this shot.`;
    } else {
      shot = 'two-shot, locked-off camera. Anime.';
      prompt = `Two-shot of ${names(b.speakers)} in ${b.where}, talking to each other.`;
    }
    scenes.push({
      title: `${b.sc.location_name || 'Scene'} ${scenes.length + 1}`.slice(0, 200),
      purpose: String(b.sc.summary || '').slice(0, 2000),
      emotion: PURPOSE_EMOTION[b.sc.purpose] || 'playful',
      intensity: b.sc.purpose === 'climax' ? 8 : 6,
      viewer_feeling: '',
      duration_seconds: seconds,
      shot_direction: shot,
      flow,
      prompt: prompt.slice(0, 2400),
      dialogue: b.lines ? scriptLines(b.lines, short) : '',
    });
    windows.push({ startMs: Math.round(t * 1000), endMs: Math.round((t + seconds) * 1000), lipSync: Boolean(b.lines?.length), lineIds: (b.lines || []).map((l) => l.id) });
    t += seconds;
  }
  return {
    plan: {
      creative_title: ep.title,
      logline: ep.logline || '',
      visual_identity: {
        palette: [],
        lighting: 'Bright, readable animation lighting with soft shadows; warm interiors, colourful exteriors.',
        camera_language: 'Classic TV animation coverage: an establishing wide, then each speaker in their own shot (shot / reverse shot).',
      },
      characters: cast.map((c) => c.name),
      locations: [...new Set(arr(ep.scenes).map((sc) => locations[sc.location]?.name || sc.location_name).filter(Boolean))],
      outfits: [],
      scenes,
      emotional_arc: { audience_feeling: '', journey: '' },
    },
    windows,
    dropped,
    total_ms: Math.round(t * 1000),
  };
}

/** Where each line's recording sits on the episode's dialogue track (ms). */
export function dialogueLayout(windows, lineSeconds) {
  const placed = [];
  for (const w of windows) {
    let at = w.startMs + VOICE_LEAD_MS;
    for (const id of w.lineIds) {
      placed.push({ lineId: id, atMs: at });
      at += Math.round((Number(lineSeconds[id]) || 0) * 1000) + VOICE_GAP_MS;
    }
  }
  return placed;
}
