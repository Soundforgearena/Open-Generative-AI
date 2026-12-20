import { guard, requireSecret, safeError } from '../../../../lib/cinexvideo-server';
import { isAtCostUser } from '../../../../lib/billing/at-cost';
import { ELEVEN_VOICES, episodeDialogue, voiceQuote } from '../../../../lib/maestro/cloud-voices.js';
import { charged, recordScene } from '../../../../lib/maestro/voice-service.js';

// Studio voices for Maestro: ElevenLabs acted dialogue through MUAPI.
// quote    free: what recording an episode's voices costs (typical and max).
// record   paid: reserves the max in purchased credits, records each scene,
//          settles at MUAPI's reported cost plus margin (never above the max),
//          releases everything if nothing was recorded.
// audition paid (1 credit at most): one line in one voice, for casting.
// Off unless CINEX_MAESTRO_VOICES=on.
const enabled = () => process.env.CINEX_MAESTRO_VOICES === 'on';
const MAX_SCENES = 14;
const VOICE_IDS = new Set(ELEVEN_VOICES.map((v) => v.id));

function readPlan(body) {
  const plan = body?.plan;
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.episodes) || !Array.isArray(plan.cast)) return null;
  if (JSON.stringify(plan).length > 900_000) return null;
  return plan;
}

export async function POST(request) {
  if (!enabled()) return safeError('Studio voices are not open yet.', 503);
  const { user, superAdmin, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  const atCost = isAtCostUser({ superAdmin });
  try {
    const body = await request.json();
    const key = String(body.idempotency_key || '').slice(0, 120);

    if (body.action === 'audition') {
      const voiceId = String(body.voice_id || '');
      const text = String(body.text || '').replace(/[[\]]/g, '').trim().slice(0, 160);
      if (!VOICE_IDS.has(voiceId) || !text) return safeError('Pick a voice and a line to hear.');
      const req = { body: { dialogue: [{ text, voice_id: voiceId }], stability: 0.5 } };
      const quote = voiceQuote([req], { atCost });
      if (body.quote_only) return Response.json({ quote });
      if (!key) return safeError('Missing request key.');
      return charged(user, atCost, quote, `maestro-audition:${key}`, 'maestro_voice_audition', async () => {
        const apiKey = requireSecret('MUAPI_API_KEY');
        const base = process.env.MUAPI_BASE_URL || 'https://api.muapi.ai';
        try {
          const r = await recordScene(base, apiKey, req.body);
          return { results: [{ sceneId: 'audition', audio: r.audio, mime: r.mime }], cents: r.cents };
        } catch (err) {
          console.warn('maestro audition failed', String(err?.message || err).slice(0, 200));
          return { results: [{ sceneId: 'audition', audio: null }], cents: null };
        }
      });
    }

    const plan = readPlan(body);
    if (!plan) return safeError('Plan your show first.');
    const requests = episodeDialogue(plan, Number(body.episode)).slice(0, MAX_SCENES);
    if (!requests.length) return safeError('This episode has no lines to record.');
    const quote = voiceQuote(requests, { atCost });
    if (body.action === 'quote') return Response.json({ quote, voices: requests.map((r) => ({ sceneId: r.sceneId, lines: r.lines.length })) });
    if (body.action !== 'record') return safeError('Unknown action.');
    if (!key) return safeError('Missing request key.');

    return charged(user, atCost, quote, `maestro-voices:${key}`, 'maestro_voices', async () => {
      const apiKey = requireSecret('MUAPI_API_KEY');
      const base = process.env.MUAPI_BASE_URL || 'https://api.muapi.ai';
      const settled = await Promise.allSettled(requests.map((r) => recordScene(base, apiKey, r.body)));
      let cents = 0;
      let known = true;
      const results = settled.map((s, i) => {
        const r = requests[i];
        if (s.status !== 'fulfilled') {
          console.warn('maestro scene voice failed', r.sceneId, String(s.reason?.message || s.reason).slice(0, 200));
          return { sceneId: r.sceneId, lines: r.lines, audio: null };
        }
        if (s.value.cents == null) known = false; else cents += s.value.cents;
        return { sceneId: r.sceneId, lines: r.lines, audio: s.value.audio, mime: s.value.mime };
      });
      return { results, cents: known ? cents : null };
    });
  } catch (err) {
    console.error('maestro voices failed', err);
    return safeError('Studio voices are not available right now.', 502);
  }
}
