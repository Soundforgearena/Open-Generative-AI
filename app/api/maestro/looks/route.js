import { deleteRows, guard, insertRows, safeError, selectRows } from '../../../../lib/cinexvideo-server';
import { checkUnique, lookFingerprint, lookOptions, lookVector, nameAllowed } from '../../../../lib/maestro/uniqueness.js';
import { normalizeRig } from '../../../../lib/maestro/characters.js';
import { slug, text } from '../../../../lib/maestro/util.js';

// One-of-a-kind character registry. Off unless CINEX_MAESTRO_LOOKS=on (set
// only after the maestro_character_looks migration is applied). Stores each
// saved look's fingerprint and number vector, never the rig, the name or the
// story, and never shows one creator's looks to another: answers only say
// whether a look is taken and how close the nearest one is.
const enabled = () => process.env.CINEX_MAESTRO_LOOKS === 'on';
const REGISTRY_LIMIT = 20000;

async function othersLooks(userId) {
  const rows = await selectRows('maestro_character_looks', { user_id: `neq.${userId}`, order: 'created_at.desc', limit: String(REGISTRY_LIMIT) }, 'fingerprint,vector');
  return Array.isArray(rows) ? rows : [];
}

/**
 * POST { action: 'check', rig }            -> { unique, nearest, name_ok }
 * POST { action: 'claim', rig, asset_id }  -> { claimed: true } or 409 when taken
 * POST { action: 'options', name, role, gender, seed, count } -> { options: [rig] }
 * Free: no credits involved.
 */
export async function POST(request) {
  if (!enabled()) return safeError('Unique character checks are not enabled here.', 503);
  const { user, error } = await guard(request);
  if (error) return error;
  let body;
  try {
    body = await request.json();
  } catch {
    return safeError('Invalid request.');
  }
  try {
    const action = body?.action;
    if (action === 'options') {
      const name = text(body.name, 40);
      if (!name) return safeError('Name the character first.');
      const named = nameAllowed(name);
      if (!named.ok) return safeError(named.reason, 422);
      const registered = await othersLooks(user.id);
      const options = lookOptions({ name, role: text(body.role, 60) || 'character', gender: body.gender === 'f' || body.gender === 'm' ? body.gender : undefined, seed: `${user.id}:${text(body.seed, 40)}`, count: Math.max(1, Math.min(6, Number(body.count) || 4)), registered });
      return Response.json({ options });
    }
    if (action !== 'check' && action !== 'claim') return safeError('Unknown action.');
    const rig = normalizeRig(body.rig);
    const named = nameAllowed(rig.name);
    const registered = await othersLooks(user.id);
    const result = checkUnique(rig, registered);
    if (action === 'check') return Response.json({ unique: result.unique, nearest: result.nearest, name_ok: named.ok, name_reason: named.reason || null });
    if (!named.ok) return safeError(named.reason, 422);
    if (!result.unique) return Response.json({ error: 'Another creator already has a character that looks like this. Change the hair, outfit or colours, or pick one of the options.', unique: false, nearest: result.nearest }, { status: 409 });
    const assetId = slug(text(body.asset_id, 80), 80) || `chr_${lookFingerprint(rig)}`;
    // Re-saving a character replaces its own earlier look.
    await deleteRows('maestro_character_looks', { user_id: `eq.${user.id}`, asset_id: `eq.${assetId}` });
    await insertRows('maestro_character_looks', { user_id: user.id, asset_id: assetId, fingerprint: result.fingerprint, vector: lookVector(rig) });
    return Response.json({ claimed: true, fingerprint: result.fingerprint });
  } catch (err) {
    console.error('maestro looks', err);
    return safeError('The uniqueness check could not run. Try again.', 500);
  }
}
