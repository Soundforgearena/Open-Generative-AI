/**
 * Each scene's take for the finished cut: the newest finished take, which is
 * exactly what the Studio shows for that scene. A sung scene whose newest
 * take isn't lip-synced is listed in `unsynced` so the Studio can warn.
 * Song-timed scenes carry start_ms/end_ms so the renderer cuts them exactly.
 */
export function chooseTakes(scenes, versions) {
  const missing = [];
  const unsynced = [];
  const takes = [];
  for (const scene of scenes) {
    const mine = versions
      .filter((v) => v.scene_id === scene.id && v.output_url)
      .sort((a, b) => Number(b.version) - Number(a.version));
    // What you see is what you get: the finished video uses exactly the take
    // the Studio shows for the scene, its newest finished take (a lip-synced
    // take is made after its source, so it is the newest when it exists).
    // An older synced take never beats a newer remake (owner, 2026-12-17:
    // "it is pulling old scenes").
    const pick = mine[0] || null;
    const label = `Scene ${scene.position}${scene.title ? ` (${scene.title})` : ''}`;
    if (!pick) { missing.push(label); continue; }
    if (scene.lip_sync && pick.kind !== 'lip_sync') unsynced.push(label);
    const timed = Number.isFinite(Number(scene.start_ms)) && scene.start_ms !== null && Number(scene.end_ms) > Number(scene.start_ms);
    takes.push({
      scene_id: scene.id,
      version_id: pick.id,
      url: pick.output_url,
      lipSync: pick.kind === 'lip_sync',
      duration: timed ? (Number(scene.end_ms) - Number(scene.start_ms)) / 1000 : Number(scene.duration_seconds) || 0,
      ...(timed ? { start_ms: Number(scene.start_ms), end_ms: Number(scene.end_ms) } : {}),
    });
  }
  return { takes, missing, unsynced };
}
