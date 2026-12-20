// The video's own story, written by the Director from the lyrics.
//
// Without it, the shots between sung lines came from a fixed list of
// dance-party ideas that had nothing to do with the song. The concept gives
// the whole video one setting and look, a short story that follows the words,
// and a list of story shots in which the creator's own artists are the main
// characters. Pure functions only, so the build, the Director route and tests
// all share them.

export const MAX_CONCEPT_SHOTS = 12;
const MAX_PROMPT = 400;

export const SONG_CONCEPT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    story: { type: 'string' },
    setting: { type: 'string' },
    look: { type: 'string' },
    artists: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { key: { type: 'string' }, look: { type: 'string' } },
        required: ['key', 'look'],
      },
    },
    slots: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          index: { type: 'integer' },
          shot: { type: 'string', enum: ['close', 'medium', 'wide', 'story', 'dance'] },
          location: { type: 'string' },
          camera: { type: 'string' },
          prompt: { type: 'string' },
          features: { type: 'array', items: { type: 'string' } },
        },
        required: ['index', 'shot', 'location', 'camera', 'prompt', 'features'],
      },
    },
    shots: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { prompt: { type: 'string' }, features: { type: 'array', items: { type: 'string' } } },
        required: ['prompt', 'features'],
      },
    },
  },
  required: ['title', 'story', 'setting', 'look', 'artists', 'slots', 'shots'],
};

// When the creator lets the Director take over, it directs every slot of the
// song: which moments are lip-synced performance, which are epic wides, story
// beats or dance, where each one happens and how the camera moves.
export const TAKEOVER_BRIEF =
  'You are directing the whole video, slot by slot, like a top music-video director making something epic that people stop scrolling for. ' +
  'For every listed slot return index, shot, location, camera, prompt and features. ' +
  'shot: close (lip-synced close-up), medium (lip-synced waist-up performance), wide (epic wide performance: the artist singing in a huge location, too far for lip sync), story (a beat of the song\'s story), dance. ' +
  'Sung slots must be close, medium or wide; keep at least half of the sung slots close or medium so the vocal connects, and never put two close-ups in a row. Instrumental slots are story, dance or wide. ' +
  'Go big: several distinct, cinematic locations that belong to the song (for example a rain-soaked cemetery at dawn, a rooftop above the city at night, an empty cathedral lit by candles, a convoy of black cars on a desert road), dramatic light and weather, and camera moves such as drone reveal, crane up, slow push-in, orbit, low-angle hero, slow motion. ' +
  'Artists perform like stars on a big-budget video: grounded, magnetic presence and one clear, intentional action per shot (walking toward the lens, turning into the light, leaning on the car, singing up to the sky); never stiff and never over-acting (no constant gesturing, bouncing, pointing, clapping or grinning at the camera). Say what they are doing in every prompt. ' +
  'Open on the strongest image, build to the final chorus as the biggest moment, and return to a signature location for the chorus. ' +
  'Write every slot in one director\'s voice as one continuous story that follows the treatment beat by beat: each slot picks up where the last one left off, the lyric it plays under drives what we see, and outfits, places and light are restated in the same words each time so the whole video stays cohesive. ' +
  'Camera language: every slot moves. Open with a drone reveal of the first location; when the song moves to a new place, show it first with a wide pull back reveal, drone reveal or 360 orbit around the artist so the viewer sees the whole world; ' +
  'close and medium slots are a slow push-in or a slow arc, and the next slot after a close-up opens back out (wide, story or dance); use a 360 orbit around the artist on the biggest chorus lines. ' +
  'camera is one short line (shot size, lens, move). prompt is one or two sentences for an image model showing that exact moment; never name an artist (say "the artist" or "the second artist") and put their keys in features. ';

export const SONG_CONCEPT_BRIEF =
  'You are writing the treatment for a music video, from the song\'s own lyrics. ' +
  'First work out what the song is really about (its story, mood, people and world) and keep every choice true to it: never default to a party, club or dance floor unless the lyrics are about one. ' +
  'The listed artists are the main characters: they appear in most story shots, living the song\'s story, not only singing, always with the calm, magnetic presence of real artists (never stiff, never over-acting). ' +
  'Return: title; story (3 to 5 plain sentences a creator can read and edit); setting (one place and time of day that fits the song, written for an image model); ' +
  'look (palette, light and lens in one line); artists (for each listed artist key, one fixed outfit and look for the whole video, used only when the creator gave no description); ' +
  `shots: 6 to ${MAX_CONCEPT_SHOTS} story shots in song order, each one prompt of one or two sentences showing one clear moment from the lyrics in the setting. ` +
  'In shot prompts, never write an artist\'s name: say "the artist" or "the second artist", and list in features the keys of the artists who appear (empty for a shot with no artist). ' +
  'Real people only: natural faces, relaxed hands, believable movement; no fights, no fast running, no hugging or kissing, and no signs, banners or readable writing anywhere in a shot. ' +
  'It is a music video, so make people move to the song: include two or three dance shots in the song\'s own world (a trap song at a funeral gets a crew dancing by the hearse, not a nightclub), danced by a tight crew of trained dancers who belong in its story, with the artists in front or among them, choreographed like a professional video (clean unison, sharp hits on the accents, cool focused faces), written with the word "dance" or "dancing". Never generic party dancing. Only a slow ballad may skip them. ' +
  'Never mention vendors, models, credits or costs.';

function text(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** What the Director reads: the song, the artists and the creator's notes. */
/** The song's slots, as the Director sees them (takeover only). */
export function slotList(timeline = []) {
  return timeline.map((t, i) => {
    const at = `${(t.start_ms / 1000).toFixed(1)}-${(t.end_ms / 1000).toFixed(1)}s`;
    return `${i}. ${at} ${t.section ? `[${t.section}] ` : ''}${t.lip_sync ? `sung: "${String(t.lyric_text || '').slice(0, 140)}"` : t.chant ? `chant: "${String(t.chant).slice(0, 80)}"` : 'instrumental'}`;
  }).join('\n');
}

export function songConceptInput({ lyrics = '', cast = [], title = '', style = '', notes = '', slots = '' } = {}) {
  const singers = cast.filter((c) => (c.role || 'singer') === 'singer');
  const artists = singers.map((c) => `- key ${c.key}: ${c.label}${c.description ? ` (${text(c.description, 300)})` : ''}`).join('\n');
  return [
    title ? `Song title: ${text(title, 200)}` : null,
    style ? `Visual style the creator picked: ${text(style, 300)}` : null,
    notes ? `Creator's idea for the video: ${text(notes, 1500)}` : null,
    `Artists (main characters):\n${artists || '- key lead: the lead artist'}`,
    `Lyrics:\n${String(lyrics).slice(0, 9000)}`,
    slots ? `Slots of the song to direct (index. time, then what is heard):\n${slots}` : null,
  ].filter(Boolean).join('\n\n');
}

/** Clean what the Director returned, keeping only known artist keys. */
export function normalizeSongConcept(raw, cast = []) {
  if (!raw || typeof raw !== 'object') return null;
  const keys = new Set(cast.filter((c) => (c.role || 'singer') === 'singer').map((c) => c.key));
  const shots = (Array.isArray(raw.shots) ? raw.shots : [])
    .map((s) => ({
      prompt: text(s?.prompt, MAX_PROMPT),
      features: [...new Set((Array.isArray(s?.features) ? s.features : []).map(String).filter((k) => keys.has(k)))].slice(0, 2),
    }))
    .filter((s) => s.prompt)
    .slice(0, MAX_CONCEPT_SHOTS);
  const SHOTS = ['close', 'medium', 'wide', 'story', 'dance'];
  const slots = (Array.isArray(raw.slots) ? raw.slots : [])
    .filter((t) => Number.isInteger(t?.index) && t.index >= 0 && SHOTS.includes(t.shot) && text(t.prompt, MAX_PROMPT))
    .map((t) => ({
      index: t.index,
      shot: t.shot,
      location: text(t.location, 200),
      camera: text(t.camera, 160),
      prompt: text(t.prompt, MAX_PROMPT),
      features: [...new Set((Array.isArray(t.features) ? t.features : []).map(String).filter((k) => keys.has(k)))].slice(0, 2),
    }))
    .slice(0, 80);
  if (!shots.length && !slots.length) return null;
  return {
    ...(slots.length ? { slots, slot_sig: typeof raw.slot_sig === 'string' ? raw.slot_sig.slice(0, 200) : '' } : {}),
    title: text(raw.title, 120),
    story: text(raw.story, 1500),
    setting: text(raw.setting, 300),
    look: text(raw.look, 300),
    artists: (Array.isArray(raw.artists) ? raw.artists : [])
      .filter((a) => keys.has(String(a?.key)))
      .map((a) => ({ key: String(a.key), look: text(a.look, 300) }))
      .filter((a) => a.look),
    shots: shots.length ? shots : slots.filter((t) => t.shot === 'story' || t.shot === 'dance').map((t) => ({ prompt: t.prompt, features: t.features })),
  };
}

/** The creator's edits to a saved concept (free). Shots keep their order. */
export function editSongConcept(saved, edit = {}, cast = []) {
  if (!saved) return null;
  const merged = {
    ...saved,
    ...(typeof edit.story === 'string' ? { story: edit.story } : {}),
    ...(typeof edit.setting === 'string' ? { setting: edit.setting } : {}),
    ...(Array.isArray(edit.shots) ? { shots: edit.shots } : {}),
  };
  return normalizeSongConcept(merged, cast) || saved;
}

/** Identifies a timeline, so slot directions are only used for the cut they were written for. */
export function timelineSignature(timeline = []) {
  return `${timeline.length}:${timeline.map((t) => `${Math.round(t.start_ms / 100)}-${Math.round(t.end_ms / 100)}${t.lip_sync ? "s" : "i"}`).join('.')}`.slice(0, 200);
}
