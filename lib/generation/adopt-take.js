// A finished take becomes the scene's take right away, so a remade scene is
// what Watch, Download and the Final cut use (owner, 2026-12-17: "when you
// update the scenes, they don't show up in the final rendered video").
// The creator can still go back to an older take with "Use this take".

export async function adoptFinishedTake({ sceneId, version, updateRows }) {
  if (!sceneId || !Number.isFinite(Number(version))) return;
  await updateRows('scene_versions', { scene_id: `eq.${sceneId}`, approved: 'eq.true' }, { approved: false });
  await updateRows('scene_versions', { scene_id: `eq.${sceneId}`, version: `eq.${Number(version)}` }, { approved: true });
  await updateRows('scenes', { id: `eq.${sceneId}` }, { status: 'approved', active_version: Number(version) });
}
