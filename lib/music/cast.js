// Artists from the creator's own photos. A music video's main characters are
// the people whose photos the creator added: when no artist has a photo yet,
// each photo becomes an artist (the lead first, in the order they were added),
// named from the photo. Once any artist has a photo, the creator's choices win.

const MAX_ARTISTS = 4;
const DEFAULT_LABEL = /^(lead( artist| singer| vocal)?|artist( \d+)?|singer( \d+)?|vocalist( \d+)?)$/i;

/** "Nyarko XO - harmony" -> "Nyarko XO". */
export function artistNameFromPhoto(name = '') {
  const base = String(name || '').replace(/\.(jpe?g|png|webp|heic|gif)$/i, '');
  return base.split(/\s+[-–—|:]\s+|\s*\(|,/)[0].trim().slice(0, 60) || 'Artist';
}

export function autoCastFromPhotos(cast = [], faces = []) {
  const list = (Array.isArray(cast) ? cast : []).map((c) => ({ ...c }));
  const photos = (Array.isArray(faces) ? faces : []).filter((f) => f?.id);
  const singers = list.filter((c) => (c.role || 'singer') === 'singer');
  if (!photos.length || singers.some((c) => c.face_asset_id)) return list;
  const free = [...photos];
  for (const c of singers) {
    const f = free.shift();
    if (!f) break;
    c.face_asset_id = f.id;
    if (!String(c.label || '').trim() || DEFAULT_LABEL.test(String(c.label).trim())) c.label = artistNameFromPhoto(f.name);
  }
  let n = 2;
  while (free.length && list.filter((c) => (c.role || 'singer') === 'singer').length < MAX_ARTISTS) {
    while (list.some((c) => c.key === `artist-${n}`)) n += 1;
    const f = free.shift();
    list.push({ key: `artist-${n}`, role: 'singer', label: artistNameFromPhoto(f.name), description: '', face_asset_id: f.id });
  }
  return list;
}

/** The project's usable face photos, oldest first (server side). */
export async function projectFacePhotos(selectRows, projectId) {
  const rows = await selectRows(
    'project_assets',
    { project_id: `eq.${projectId}`, kind: 'eq.character', likeness_consent: 'eq.true', storage_path: 'not.is.null', order: 'created_at.asc' },
    'id,name,created_at'
  );
  return Array.isArray(rows) ? rows : [];
}

/** Which artist a built music-video scene shows: its singer, or who its words name. */
export function artistKeyForScene(scene, cast = []) {
  const singers = cast.filter((c) => (c.role || 'singer') === 'singer');
  if (scene?.lip_sync && scene.vocalist && singers.some((c) => c.key === scene.vocalist)) return scene.vocalist;
  const text = String(scene?.prompt || '');
  const nth = { second: 1, third: 2, fourth: 3 };
  const m = text.match(/\b(second|third|fourth) artist\b/i);
  if (m) return singers[nth[m[1].toLowerCase()]]?.key || null;
  if (scene?.lip_sync || /\bthe artist\b|\bartists\b/i.test(text)) return singers[0]?.key || null;
  return null;
}

/**
 * Self-heal for music videos whose scenes were built before any artist photo
 * was added: the first time a picture is made, every scene showing an artist
 * is linked to that artist's photo (and the cast is saved), so uploaded
 * photos are always used. Runs only while no scene has a face yet, so a
 * creator's own per-scene choices are never overridden.
 * Returns the face asset id for sceneId, or null.
 */
export async function healProjectFaces(db, sceneId) {
  const { selectOne, selectRows, updateRows } = db;
  const scene = await selectOne('scenes', { id: `eq.${sceneId}` }, 'id,project_id');
  if (!scene?.project_id) return null;
  const project = await selectOne('projects', { id: `eq.${scene.project_id}` }, 'id,lane,director_plan');
  if (project?.lane !== 'music_video') return null;
  const scenes = await selectRows('scenes', { project_id: `eq.${project.id}` }, 'id,prompt,lip_sync,vocalist,character_asset_id');
  if (!Array.isArray(scenes) || !scenes.length || scenes.some((s) => s.character_asset_id)) return null;
  const photos = await projectFacePhotos(selectRows, project.id);
  if (!photos.length) return null;
  const music = project.director_plan?.music || {};
  const cast = autoCastFromPhotos(music.cast?.length ? music.cast : [{ key: 'lead', role: 'singer', label: 'Lead artist', description: '', face_asset_id: null }], photos);
  const faceOf = (key) => cast.find((c) => c.key === key)?.face_asset_id || null;
  let mine = null;
  for (const s of scenes) {
    const face = faceOf(artistKeyForScene(s, cast));
    if (!face) continue;
    await updateRows('scenes', { id: `eq.${s.id}` }, { character_asset_id: face });
    if (s.id === sceneId) mine = face;
  }
  await updateRows('projects', { id: `eq.${project.id}` }, { director_plan: { ...(project.director_plan || {}), music: { ...music, cast } } });
  return mine;
}
