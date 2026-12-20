// The song's lead vocal on its own, for lip sync and lyric timing.
//
// Lip-sync models move the mouth on whatever they hear. Fed the full mix
// they chatter on kicks, snares and 808s and lose the words under the beat;
// every lip-sync vendor's own guidance is "upload only the vocals". So each
// song is separated once on our own server (scripts/vocal_separate.py, the
// MDX-Net model Kim_Vocal_2 baked into the image, no provider cost), the
// vocal stem is stored next to the song, and sung shots get their slice of
// the voice instead of the mix. The finished video always plays the real
// song: the stem only drives the mouth.
//
// Never blocks: if separation is unavailable or fails, the full mix is used,
// exactly as before.

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { run } from '../exports/render-video.js';

export const STEM_POLICY = 'vocals-kim2-2026-12-20';
const MAX_STEM_BYTES = 60 * 1024 * 1024;

export function separationReady(env = process.env) {
  const py = env.LYRIC_TIMING_PYTHON;
  const model = env.VOCAL_SEPARATION_MODEL;
  return Boolean(py && model && existsSync(py) && existsSync(model));
}

export function stemPath(ownerId, projectId, songId) {
  return `${ownerId}/${projectId}/stems/${songId}-vocals.flac`;
}

/** The saved stem for this song, if it was made from this exact upload. */
export function savedStem(music, song) {
  const v = music?.vocals;
  return v && song?.id && v.song_id === song.id && v.storage_path && v.policy === STEM_POLICY ? v : null;
}

/** A song-like object the slice helpers can read (they only need storage_path). */
export function stemAsSong(stem, song) {
  return stem ? { id: `${song?.id || 'song'}-vocals`, name: `${song?.name || 'song'} (vocals)`, storage_path: stem.storage_path } : song;
}

/**
 * Separate the lead vocal of `file` into `dir`. Returns the FLAC path
 * (44.1 kHz stereo, same length as the song).
 */
export async function separateFile({ file, dir, runTool = run, env = process.env }) {
  const mix = path.join(dir, 'mix.f32');
  const voice = path.join(dir, 'vocals.f32');
  const out = path.join(dir, 'vocals.flac');
  await runTool('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vn', '-ac', '2', '-ar', '44100', '-f', 'f32le', mix], { timeoutMs: 120_000 });
  await runTool(env.LYRIC_TIMING_PYTHON, [path.join(process.cwd(), 'scripts/vocal_separate.py'), env.VOCAL_SEPARATION_MODEL, mix, voice], { timeoutMs: 900_000 });
  await runTool('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', '44100', '-ac', '2', '-i', voice, '-c:a', 'flac', '-sample_fmt', 's16', out], { timeoutMs: 120_000 });
  return out;
}

/** Upload a separated stem and return the record saved on the project. */
export async function storeStem({ flac, ownerId, projectId, song }) {
  const { uploadStorageObject } = await import('../cinexvideo-server.js');
  const { SONG_BUCKET } = await import('./audio.js');
  const body = await readFile(flac);
  if (body.length > MAX_STEM_BYTES) throw new Error('vocal stem too large');
  const storagePath = stemPath(ownerId, projectId, song.id);
  const ok = await uploadStorageObject(SONG_BUCKET, storagePath, body, 'audio/flac');
  if (!ok) throw new Error('vocal stem upload failed');
  return { song_id: song.id, storage_path: storagePath, policy: STEM_POLICY, made_at: new Date().toISOString() };
}

/** Save the stem record on the project's music plan (fresh read, so nothing else is lost). */
export async function rememberStem(projectId, stem) {
  const { selectOne, updateRows } = await import('../cinexvideo-server.js');
  const fresh = await selectOne('projects', { id: `eq.${projectId}` }, 'id,director_plan');
  if (!fresh) return;
  const plan = fresh.director_plan || {};
  await updateRows('projects', { id: `eq.${projectId}` }, { director_plan: { ...plan, music: { ...(plan.music || {}), vocals: stem } } });
}

// One separation per song at a time on this server, however many sung
// shots ask for it at once.
const running = new Map();

/**
 * The song's vocal stem, made now if needed. Returns a song-like object for
 * the slice helpers: the stem when available, otherwise the song itself.
 */
export async function voiceForLipSync({ song, ownerId, projectId, waitMs = 150_000 }) {
  // A recorded dialogue track (Maestro episodes) is already voice only.
  if (song?.dialogue) return song;
  if (!song?.id || !projectId || !ownerId) return song;
  try {
    const { selectOne } = await import('../cinexvideo-server.js');
    const { withSongFile } = await import('./audio.js');
    const project = await selectOne('projects', { id: `eq.${projectId}` }, 'id,director_plan');
    const saved = savedStem(project?.director_plan?.music, song);
    if (saved) return stemAsSong(saved, song);
    if (!separationReady()) return song;
    if (!running.has(song.id)) {
      const job = withSongFile(song, async ({ file, dir }) => {
        const flac = await separateFile({ file, dir });
        const stem = await storeStem({ flac, ownerId, projectId, song });
        await rememberStem(projectId, stem);
        return stem;
      }).catch((error) => { console.warn('vocal separation failed', error?.message); return null; })
        .finally(() => running.delete(song.id));
      running.set(song.id, job);
    }
    // A sung shot waits for the stem up to waitMs; past that it uses the mix
    // and the separation finishes in the background for the next shot.
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
    const stem = await Promise.race([running.get(song.id), late]).finally(() => clearTimeout(timer));
    if (!stem) console.warn('vocal stem still being made, this shot uses the full mix');
    return stem ? stemAsSong(stem, song) : song;
  } catch (error) {
    console.warn('vocal stem unavailable, using the full mix', error?.message);
    return song;
  }
}
