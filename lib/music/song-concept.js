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
  required: ['title', 'story', 'setting', 'look', 'artists', 'shots'],
};

export const SONG_CONCEPT_BRIEF =
  'You are writing the treatment for a music video, from the song\'s own lyrics. ' +
  'First work out what the song is really about (its story, mood, people and world) and keep every choice true to it: never default to a party, club or dance floor unless the lyrics are about one. ' +
  'The listed artists are the main characters: they appear in most story shots, living the song\'s story, not only singing. ' +
  'Return: title; story (3 to 5 plain sentences a creator can read and edit); setting (one place and time of day that fits the song, written for an image model); ' +
  'look (palette, light and lens in one line); artists (for each listed artist key, one fixed outfit and look for the whole video, used only when the creator gave no description); ' +
  `shots: 6 to ${MAX_CONCEPT_SHOTS} story shots in song order, each one prompt of one or two sentences showing one clear moment from the lyrics in the setting. ` +
  'In shot prompts, never write an artist\'s name: say "the artist" or "the second artist", and list in features the keys of the artists who appear (empty for a shot with no artist). ' +
  'Real people only: natural faces, relaxed hands, believable movement; no fights, no fast running, no hugging or kissing, and no signs, banners or readable writing anywhere in a shot. ' +
  'It is a music video, so make people move to the song: include two or three dance shots, danced in the song\'s own world by the artists and people who belong in its story (a trap song at a funeral gets mourners and the artists dancing by the hearse, not a nightclub), written with the word "dance" or "dancing". Only a slow ballad may skip them. ' +
  'Never mention vendors, models, credits or costs.';

function text(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** What the Director reads: the song, the artists and the creator's notes. */
export function songConceptInput({ lyrics = '', cast = [], title = '', style = '', notes = '' } = {}) {
  const singers = cast.filter((c) => (c.role || 'singer') === 'singer');
  const artists = singers.map((c) => `- key ${c.key}: ${c.label}${c.description ? ` (${text(c.description, 300)})` : ''}`).join('\n');
  return [
    title ? `Song title: ${text(title, 200)}` : null,
    style ? `Visual style the creator picked: ${text(style, 300)}` : null,
    notes ? `Creator's idea for the video: ${text(notes, 1500)}` : null,
    `Artists (main characters):\n${artists || '- key lead: the lead artist'}`,
    `Lyrics:\n${String(lyrics).slice(0, 9000)}`,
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
  if (!shots.length) return null;
  return {
    title: text(raw.title, 120),
    story: text(raw.story, 1500),
    setting: text(raw.setting, 300),
    look: text(raw.look, 300),
    artists: (Array.isArray(raw.artists) ? raw.artists : [])
      .filter((a) => keys.has(String(a?.key)))
      .map((a) => ({ key: String(a.key), look: text(a.look, 300) }))
      .filter((a) => a.look),
    shots,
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
