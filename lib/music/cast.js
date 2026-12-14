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
