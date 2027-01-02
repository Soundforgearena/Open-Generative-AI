import { autoCastFromPhotos, projectFacePhotos } from '../../../lib/music/cast.js';
import { projectSong } from '../../../lib/music/audio.js';
import { songBeatGrid } from '../../../lib/music/beat-slice.js';
import { savedBeat } from '../../../lib/music/beat.js';
import { callRpc, guard, requireSecret, safeError, insertRows, selectOne, selectRows, updateRows } from '../../../lib/cinexvideo-server';
import { runDirectorOnce } from '../../../lib/director-idempotency';
import { blockedMessage, moderate } from '../../../lib/moderation/moderate.js';
import { handleModeration } from '../../../lib/moderation/cases.js';
import { blockedPayload, suggestSafeAlternative } from '../../../lib/moderation/alternative.js';

/** What the user typed for the Director (not the project context). */
function directorText(body) {
  return [body.prompt, body.value, body.instruction].filter((v) => typeof v === 'string' && v.trim()).join('\n').slice(0, 24000);
}
import { AT_COST_POLICY, isAtCostUser } from '../../../lib/billing/at-cost';
import {
  CHARS_PER_TOKEN,
  DIRECTOR_PRICING_POLICY,
  DIRECTOR_TOKEN_BUDGET,
  isReasoningModel,
  maxDirectorCredits,
  ratesFor,
  settledDirectorCredits,
  typicalDirectorCredits,
} from '../../../lib/billing/director-pricing';
import {
  DIRECTOR_ACTION_BRIEFS,
  DIRECTOR_FIELD_BRIEFS,
  DIRECTOR_PERSONA,
  actionRequiresExistingText,
  isDirectorAction,
} from '../../../lib/director-actions';
import { rateLimit } from '../../../lib/rate-limit';
import { EMOTION_KEYS } from '../../../lib/director/emotion';
import { EPISODE_FLOW_BRIEF, normalizeDirectorPlan, SERIES_FLOW_BRIEF, SHOT_CRAFT_BRIEF } from '../../../lib/director/plan-normalize.js';
import { ANIMATION_DIRECTING_BRIEF, DIRECTING_BRIEF, MUSIC_VIDEO_CRAFT_BRIEF, fieldCraft } from '../../../lib/director/film-craft.js';
import { isAnimated } from '../../../lib/generation/render-style.js';
import { estimateProduction, liveQuote } from '../../../lib/director/production-estimate.js';
import { cleanVideoTier } from '../../../lib/generation/video-tiers.js';
import { directorModel } from '../../../lib/openai-models.js';
import {
  SERIES_BRIEF,
  SERIES_EPISODE_BRIEF,
  SERIES_SCHEMA,
  episodeCount,
  lockCharacters,
  mergeBibleUpdates,
  normalizeSeriesEpisodeFields,
  normalizeSeriesPlan,
  placeholderEpisodeScenes,
  seriesContextText,
  seriesEpisodeSchema,
} from '../../../lib/director/series.js';
import { loadSeriesForEpisode } from '../../../lib/series-store.js';
import { canWrite } from '../../../lib/studio/access';
import { SONG_CONCEPT_BRIEF, SONG_CONCEPT_SCHEMA, TAKEOVER_BRIEF, normalizeSongConcept, slotList, songConceptInput, timelineSignature } from '../../../lib/music/song-concept.js';
import { buildTimeline } from '../../../lib/music/lyrics.js';
import { MAESTRO_DIALOGUE_BRIEF, MAESTRO_DIALOGUE_SCHEMA, maestroDialogueText } from '../../../lib/maestro/director-dialogue.js';
import { MAESTRO_CHARACTER_BRIEF, MAESTRO_CHARACTER_SCHEMA, MAESTRO_CONCEPT_BRIEF, MAESTRO_CONCEPT_SCHEMA } from '../../../lib/maestro/director-concept.js';
import { MAESTRO_TREATMENT_BRIEF, MAESTRO_TREATMENT_SCHEMA, normalizeTreatment } from '../../../lib/maestro/treatment.js';

const DIRECTOR_MODEL = directorModel();

const ASSIST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    suggestion: { type: 'string' },
    whatChanged: { type: 'string' },
    craftNote: { type: 'string' },
    followUpPrompts: { type: 'array', items: { type: 'string' } },
  },
  required: ['suggestion', 'whatChanged', 'craftNote', 'followUpPrompts'],
};

/** Keep every request inside its priced input budget. */
function fitInput(text, kind) {
  const maxChars = Math.floor(DIRECTOR_TOKEN_BUDGET[kind].input * CHARS_PER_TOKEN);
  return String(text || '').slice(0, maxChars);
}

async function callDirectorModel({ kind, system, user, schemaName, schema }) {
  const apiKey = requireSecret('OPENAI_API_KEY');
  const budget = DIRECTOR_TOKEN_BUDGET[kind];
  const systemText = fitInput(system, kind);
  const userText = fitInput(user, kind).slice(0, Math.max(0, Math.floor(budget.input * CHARS_PER_TOKEN) - systemText.length));
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: DIRECTOR_MODEL,
      input: [
        { role: 'system', content: systemText },
        { role: 'user', content: userText },
      ],
      max_output_tokens: budget.output,
      ...(isReasoningModel(DIRECTOR_MODEL) ? { reasoning: { effort: 'low' } } : {}),
      text: { format: { type: 'json_schema', name: schemaName, strict: true, schema } },
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('director model call failed', response.status, detail.slice(0, 500));
    return null;
  }
  const result = await response.json();
  if (result.status && result.status !== 'completed') {
    console.error('director model incomplete', result.status, result.incomplete_details);
    return null;
  }
  const text =
    result.output_text ||
    result.output?.flatMap((item) => item.content || []).find((item) => item.type === 'output_text')?.text;
  if (!text) return null;
  return { data: JSON.parse(text), usage: result.usage || null };
}

/** Checks run before any credits are reserved, so bad requests are never charged. */
function validateAssist(body) {
  const { action, value, instruction = '' } = body;
  if (!isDirectorAction(action)) return safeError('That Director action is not available.', 400);

  const currentText = String(value || '').trim();
  // An empty field is a valid starting point: the Director drafts it from the
  // project context. Only the actions that genuinely operate on existing prose
  // (tightening, pacing, dialogue) still need something to work with.
  if (!currentText && actionRequiresExistingText(action)) {
    return safeError('Add some text first, or ask the Director to draft this field for you.', 400);
  }
  if (action === 'applyDirectorInstruction' && !String(instruction).trim()) {
    return safeError('Tell the Director what you need.', 400);
  }

  return null;
}

/**
 * Writing assistance for a single field.
 *
 * The Director panel previously disabled every button outside local demo mode,
 * so signed-in customers had no working assistant at all. This path gives the
 * panel a real server-side Director. Every call is charged in credits: the
 * route reserves them before the model runs, settles on success and releases
 * them automatically if the Director fails.
 */
async function handleAssist(body) {
  const { action, field_type: fieldType, value, instruction = '', context = {} } = body;
  const currentText = String(value || '').trim();
  const fieldBrief = DIRECTOR_FIELD_BRIEFS[fieldType] || DIRECTOR_FIELD_BRIEFS.scene;
  const system = [
    DIRECTOR_PERSONA,
    fieldBrief,
    fieldCraft(fieldType, { animated: context.animated === true }),
    `Task: ${DIRECTOR_ACTION_BRIEFS[action]}`,
    'Return only the rewritten or newly drafted text in `suggestion`, ready to drop straight into the field — no preamble, headings or quotes.',
    'Explain the edit in `whatChanged`, give one short teaching point in `craftNote`, and offer one or two follow-up questions.',
    'Never mention vendors, models, APIs, credits, costs or internal business rules.',
  ].filter(Boolean).join(' ');

  const details = [
    currentText
      ? `Current text:\n${currentText.slice(0, 4000)}`
      : 'The field is currently empty. Write the first draft from the project context below.',
    context.projectTitle ? `Project title: ${String(context.projectTitle).slice(0, 200)}` : null,
    context.logline ? `Project logline: ${String(context.logline).slice(0, 600)}` : null,
    context.fieldLabel ? `Field being written: ${String(context.fieldLabel).slice(0, 100)}` : null,
    context.style ? `Visual style: ${context.style}` : null,
    context.genre ? `Genre: ${context.genre}` : null,
    context.sceneContext ? `Scene context: ${String(context.sceneContext).slice(0, 1000)}` : null,
    context.duration ? `Target duration: ${context.duration} seconds` : null,
    context.feeling ? `Target feeling for the audience: ${String(context.feeling).slice(0, 300)}` : null,
    instruction ? `Writer's instruction: ${String(instruction).slice(0, 1000)}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const model = await callDirectorModel({
    kind: 'assist',
    system,
    user: details,
    schemaName: 'cinexvideo_director_assist',
    schema: ASSIST_SCHEMA,
  });
  if (!model) return { response: safeError('Director service is temporarily unavailable.', 502) };
  const plan = model.data;

  return {
    usage: model.usage,
    response: Response.json({
      suggestion: plan.suggestion,
      whatChanged: plan.whatChanged,
      craftNote: plan.craftNote,
      followUpPrompts: Array.isArray(plan.followUpPrompts) ? plan.followUpPrompts.slice(0, 3) : [],
    }),
  };
}

const PLAN_SCHEMA = { type: 'object', additionalProperties: false, properties: { creative_title: { type: 'string' }, logline: { type: 'string' }, visual_identity: { type: 'object', additionalProperties: false, properties: { palette: { type: 'array', items: { type: 'string' } }, lighting: { type: 'string' }, camera_language: { type: 'string' } }, required: ['palette','lighting','camera_language'] }, characters: { type: 'array', items: { type: 'string' } }, locations: { type: 'array', items: { type: 'string' } }, outfits: { type: 'array', items: { type: 'string' } }, scenes: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { title: { type: 'string' }, purpose: { type: 'string' }, emotion: { type: 'string', enum: EMOTION_KEYS }, intensity: { type: 'integer' }, viewer_feeling: { type: 'string' }, duration_seconds: { type: 'integer' }, shot_direction: { type: 'string' }, prompt: { type: 'string' }, dialogue: { type: 'string' } }, required: ['title','purpose','emotion','intensity','viewer_feeling','duration_seconds','shot_direction','prompt','dialogue'] } }, emotional_arc: { type: 'object', additionalProperties: false, properties: { audience_feeling: { type: 'string' }, journey: { type: 'string' } }, required: ['audience_feeling','journey'] } }, required: ['creative_title','logline','visual_identity','characters','locations','outfits','scenes','emotional_arc'] };

// Before any image: how should the audience feel, scene by scene?
const EMOTION_BRIEF =
  'Start with the emotion. Decide the overall feeling you want the audience to leave with (emotional_arc.audience_feeling) ' +
  'and how it travels from start to finish (emotional_arc.journey): it must rise and fall and build to a clear peak. ' +
  'For every scene pick its emotion, intensity 1-10 and one short sentence on what the viewer should feel (viewer_feeling). ' +
  'Then let that feeling drive the scene: write what the performers\' faces and bodies do with genuine human expressions, ' +
  'and put framing, lens, camera movement, light and colour in shot_direction. Prompts must describe real people, never generic stock poses. Keep readable writing out of shots: image models garble lettering. Only when the story needs a sign, give it one or two short real words written exactly as: a sign reading "WORD" (for example a bar sign reading "RUM BAR").';

const LANE_BRIEF = {
  music_video:
    'You are planning a music video. Open on the strongest image within the first two seconds. ' +
    'Map scenes to the song: verses carry story or atmosphere, choruses return to the artist\'s performance with bigger, brighter framing, ' +
    'and the final chorus is the visual peak. Alternate performance shots with story and texture shots so the edit can cut on the beat; ' +
    'faster sections get shorter scenes and more camera energy, breakdowns hold longer and stiller. ' +
    'Give the artist one signature look and one recurring visual motif the audience will remember. ' +
    'Direct it like a top music-video director: ' +
    'performance shots are the spine. The artist sings straight down the lens with full conviction, and each return to performance is bigger than the last (new location, wardrobe change, more light, more people, wider and higher camera). ' +
    'Vary the coverage so no two neighbouring scenes share a shot size or camera move: tight close-up on the voice, low-angle hero wide, 360 orbit around the artist, pull back reveal from the face to the whole location, overhead or drone reveal, handheld push through the crowd, slow-motion detail (hands, hair, fabric, sparks, rain), silhouette against strong backlight. ' +
    'Give the video a hook in the first chorus: one memorable signature image or move the viewer will screenshot, and pay it off bigger in the final chorus. ' +
    'Use contrast for impact: a quiet, intimate pre-chorus before a chorus that explodes in scale, colour and movement; a bridge that changes the look (new palette or location) before the last lift. ' +
    'Plan at least one show-stopper moment (a dramatic weather or light change, a one-take walk-and-sing, a choreographed dance break by a trained crew) and end on a final image that lingers. ' +
    'Every person moves like a real human: real weight, real balance, no impossible or robotic motion. ' +
    'Performances have star presence, not pantomime: one clear action per shot, gestures only on key words, no mugging, pointing, clapping or grinning at the camera, no generic party dancing. ' +
    'Leave dialogue empty in every scene: the song is the soundtrack.',
  episode:
    'You are planning one episode of a series. Build it like a scripted drama: a hook in the first scene that poses a question, ' +
    'rising conflict scene by scene, a turn or reveal near the end, and a final scene that ends on an unresolved cliffhanger so viewers want the next episode. ' +
    'Keep characters, wardrobe and places consistent so the series feels continuous. ' +
    'Make it look like a big-budget series people stop scrolling for: open on a striking establishing wide, use distinct, cinematic locations with dramatic light and weather, move the camera with purpose (drone reveal, pull back reveal, 360 orbit, slow push-in, tracking, low-angle hero), and mix wides, mediums and close-ups with never more than two close-ups in a row. ' +
    'Every scene has real action: characters walk, search, confront, arrive, leave, react with their whole body; even a dialogue scene shows the speaker doing something in the location (walking and talking, turning to face someone, stepping out of a car), filmed over the shoulder or with a slow orbit, not a static talking head. ' +
    'Characters speak: give scenes where someone talks a dialogue line, the exact words the on-screen character says aloud, ' +
    'written like a screenwriter: subtext over exposition, natural spoken rhythm, one line per shot that fits its duration (about two and a half words per second, never more than 25 words). ' +
    'The prompt must show that character on screen, facing the camera or in profile, mouth visible. Leave dialogue empty for silent, visual beats. ' +
    'If the brief frames the episode for 9:16, plan a vertical drama: the hook lands within three seconds, ' +
    'favour medium shots and close-ups with faces and key action in the centre third of the frame, still opening each location with a reveal and keeping people in motion, ' +
    'keep each scene to one clear beat of conflict or emotion, and make every scene a reason to keep watching. ' +
    'Any music is background score added in the edit: never have characters dance, sway, nod or move to music or a beat, and never mention music, a song or a beat in a scene prompt.',
};

function errorMessage(result) {
  return String(result?.data?.message || result?.data?.error || '');
}

/**
 * Reserve the Director's maximum price in purchased credits before the model
 * runs (sign-up and bonus credits cannot be used). On success, settle at the
 * cost of the tokens actually used plus margin; any failure releases it all.
 */
async function chargeDirector(user, kind, idempotencyKey, run, { atCost = false } = {}) {
  const pricing = { atCost };
  const maxCredits = maxDirectorCredits(kind, DIRECTOR_MODEL, pricing);
  if (!ratesFor(DIRECTOR_MODEL).known) console.warn('director model has no rate card; using conservative pricing', DIRECTOR_MODEL);
  const reservation = await callRpc('reserve_paid_credits_v1', {
    p_user_id: user.id,
    p_operation: `director_${kind}`,
    p_estimated_credits: Math.min(maxCredits, typicalDirectorCredits(kind, DIRECTOR_MODEL, pricing)),
    p_max_reservation_credits: maxCredits,
    p_pricing_policy_version: atCost ? AT_COST_POLICY : DIRECTOR_PRICING_POLICY,
    p_idempotency_key: idempotencyKey,
  });
  const row = Array.isArray(reservation.data) ? reservation.data[0] : reservation.data;
  if (!reservation.ok || !row?.id) {
    const message = errorMessage(reservation);
    if (message.includes('INSUFFICIENT_PAID_CREDITS') || message.includes('INSUFFICIENT_CREDITS')) {
      return Response.json(
        {
          error: `The AI Director runs on purchased credits. This request can cost up to ${maxCredits} credits ($${(maxCredits / 100).toFixed(2)}); free bonus credits can't be used for it.`,
          code: 'insufficient_paid_credits',
          credits_required: maxCredits,
        },
        { status: 402 }
      );
    }
    if (message.includes('IDEMPOTENCY_KEY_CONFLICT')) return safeError('This Director request was already used. Please try again.', 409);
    if (message.includes('No credit wallet')) return safeError('Your credit wallet is not ready yet. Please refresh and try again.', 409);
    return safeError('Could not reserve credits for the Director. Please try again.', 409);
  }

  let outcome;
  try {
    outcome = await run();
  } catch (err) {
    console.error('director run failed', err);
    outcome = { response: safeError('Director service is temporarily unavailable.', 502) };
  }
  if (outcome.response.ok) {
    const charged = settledDirectorCredits(kind, DIRECTOR_MODEL, outcome.usage, pricing);
    const settled = await callRpc('settle_reservation_v2', { p_reservation_id: row.id, p_settled_credits: charged, p_generation_job_id: null });
    if (!settled.ok) console.error('director settle failed', row.id, errorMessage(settled));
    const data = await outcome.response.json();
    return Response.json({ ...data, credits_charged: settled.ok ? charged : null, settlement_pending: !settled.ok, credits_max: maxCredits, at_cost: atCost });
  }
  const released = await callRpc('release_reservation_v2', { p_reservation_id: row.id, p_reason: 'director_failed' });
  if (!released.ok) console.error('director release failed', row.id, errorMessage(released));
  return outcome.response;
}

/**
 * Plans a whole series: the bible (cast with fixed looks and voices, places,
 * plot threads) and an outline for every episode, as one storyline. Each
 * episode's scenes are planned later, one at a time, with this as context.
 */
async function planSeries(body) {
  const count = episodeCount(body.fields?.episodes);
  const seconds = Math.min(180, Math.max(15, Math.round(Number(body.fields?.episode_seconds) || 60)));
  const model = await callDirectorModel({
    kind: 'series',
    system: `${DIRECTOR_PERSONA} ${SERIES_BRIEF} Plan exactly ${count} episodes of about ${seconds} seconds each, so each episode is a handful of short scenes: keep each episode to one or two story turns. Return JSON with title, logline, tone, characters, locations, plot_threads and episodes.`,
    user: body.prompt.slice(0, 6000),
    schemaName: 'cinexvideo_director_series',
    schema: SERIES_SCHEMA,
  });
  if (!model) return { response: safeError('Director service is temporarily unavailable.', 502) };
  const series = normalizeSeriesPlan(model.data, { episodes: count });
  if (!series) return { response: safeError('Director service is temporarily unavailable.', 502) };
  // A rough price for making every episode, shown before any spend.
  const perEpisode = await estimateProduction(placeholderEpisodeScenes(seconds), liveQuote({ selectOne, callRpc, videoTier: body.fields?.video_tier })).catch(() => null);
  const estimate = perEpisode
    ? { per_episode_credits: perEpisode.total_credits, episodes: series.episodes.length, total_credits: perEpisode.total_credits * series.episodes.length, episode_seconds: seconds, video_tier: cleanVideoTier(body.fields?.video_tier) }
    : null;
  return { usage: model.usage, response: Response.json({ series, estimate }) };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A music video project the user can edit, with its saved song data. */
async function songProject(user, projectId) {
  if (!UUID_RE.test(String(projectId || ''))) return null;
  const project = await selectOne('projects', { id: `eq.${projectId}` }, 'id,owner_id,title,logline,lane,director_plan,visual_identity');
  if (!project || !canWrite(project, { user })) return null;
  return project;
}

/**
 * Writes a music video's story from its lyrics, with the creator's artists as
 * the main characters, and saves it on the project for the scene build.
 */
async function writeSongConcept(project, body, { takeover = false } = {}) {
  const music = project.director_plan?.music || {};
  // The creator's photos are the artists when no artist has one yet.
  const cast = autoCastFromPhotos(music.cast || [], await projectFacePhotos(selectRows, project.id));
  const vi = project.visual_identity || {};
  // Takeover directs every slot of the cut the build will make.
  // Same beat-snapped cut the scene build will make.
  let beat = null;
  if (takeover && music.lines?.length) {
    const song = await projectSong(project.id).catch(() => null);
    beat = savedBeat(music, song) || (song ? await songBeatGrid(song).catch(() => null) : null);
  }
  const timeline = takeover && music.lines?.length ? buildTimeline(music.lines, music.duration_ms, { cast, beat }) : [];
  const model = await callDirectorModel({
    kind: takeover ? 'song_takeover' : 'song_concept',
    system: `${DIRECTOR_PERSONA} ${SONG_CONCEPT_BRIEF} ${MUSIC_VIDEO_CRAFT_BRIEF} ${takeover ? TAKEOVER_BRIEF : 'Return an empty slots list.'} Return JSON with title, story, setting, look, artists, slots and shots.`,
    user: songConceptInput({
      lyrics: project.director_plan?.lyrics || '',
      cast,
      title: project.title,
      style: [vi.style, vi.style_notes].filter(Boolean).join(', '),
      notes: typeof body.prompt === 'string' ? body.prompt : '',
      slots: timeline.length ? slotList(timeline) : '',
    }),
    schemaName: 'cinexvideo_song_concept',
    schema: SONG_CONCEPT_SCHEMA,
  });
  if (!model) return { response: safeError('Director service is temporarily unavailable.', 502) };
  const concept = normalizeSongConcept({ ...model.data, slot_sig: timeline.length ? timelineSignature(timeline) : '' }, cast);
  if (!concept) return { response: safeError('Director service is temporarily unavailable.', 502) };
  // Re-read so a timing or cast save made meanwhile is not lost.
  const fresh = await selectOne('projects', { id: `eq.${project.id}` }, 'id,director_plan');
  const plan = fresh?.director_plan || project.director_plan || {};
  const saved = await updateRows('projects', { id: `eq.${project.id}` }, { director_plan: { ...plan, music: { ...(plan.music || {}), cast: (plan.music || {}).cast?.some((c) => c.face_asset_id) ? plan.music.cast : cast, ...(beat ? { beat } : {}), concept } } });
  if (!saved.ok) return { response: safeError('The story could not be saved.', 500) };
  return { usage: model.usage, response: Response.json({ concept }) };
}

// Maestro cloud/hybrid dialogue: off unless CINEX_MAESTRO_DIRECTOR=on.
const maestroDirectorEnabled = () => process.env.CINEX_MAESTRO_DIRECTOR === 'on';

/**
 * Maestro (cloud/hybrid): fresh dialogue for one episode the local Showrunner
 * planned. The client sends the compact episode input (beats, on-screen
 * speakers, earlier lines to avoid); the answer is normalised on the client by
 * lib/maestro/director-dialogue.js before it touches the plan.
 */
async function writeMaestroDialogue(body) {
  const model = await callDirectorModel({
    kind: 'maestro_dialogue',
    system: `${DIRECTOR_PERSONA} ${MAESTRO_DIALOGUE_BRIEF} Return JSON with scenes: [{ id, lines: [{ speaker, text, expression, pose }] }].`,
    user: `Creator notes: ${body.prompt.slice(0, 1500)}\n\nEpisode: ${maestroDialogueText(body.maestro)}`,
    schemaName: 'cinexvideo_maestro_dialogue',
    schema: MAESTRO_DIALOGUE_SCHEMA,
  });
  if (!model || !Array.isArray(model.data?.scenes)) return { response: safeError('Director service is temporarily unavailable.', 502) };
  return { usage: model.usage, response: Response.json({ dialogue: model.data }) };
}

/**
 * Maestro (cloud/hybrid): fill in the page from a rough idea (concept), or
 * design one character from a description. Answers are normalised on the
 * client by lib/maestro/director-concept.js against the rig's own enums.
 */
async function writeMaestroConcept(body, kind) {
  const character = kind === 'maestro_character';
  const model = await callDirectorModel({
    kind,
    system: `${DIRECTOR_PERSONA} ${character ? MAESTRO_CHARACTER_BRIEF : MAESTRO_CONCEPT_BRIEF}`,
    user: `Creator's idea and what is already decided: ${body.prompt.slice(0, 6000)}`,
    schemaName: character ? 'cinexvideo_maestro_character' : 'cinexvideo_maestro_concept',
    schema: character ? MAESTRO_CHARACTER_SCHEMA : MAESTRO_CONCEPT_SCHEMA,
  });
  const ok = character ? model?.data?.character : model?.data?.premise;
  if (!model || !ok) return { response: safeError('Director service is temporarily unavailable.', 502) };
  return { usage: model.usage, response: Response.json(character ? { character: model.data.character } : { concept: model.data }) };
}

/**
 * Maestro: the creator's own treatment or script read into cast, world,
 * season and their episode's scenes, line by line (checked before returning).
 */
async function readMaestroTreatment(body) {
  const model = await callDirectorModel({
    kind: 'maestro_treatment',
    system: `${DIRECTOR_PERSONA} ${MAESTRO_TREATMENT_BRIEF}`,
    user: `The creator's treatment:\n\n${body.prompt}`,
    schemaName: 'cinexvideo_maestro_treatment',
    schema: MAESTRO_TREATMENT_SCHEMA,
  });
  const treatment = model ? normalizeTreatment(model.data) : null;
  if (!treatment) return { response: safeError('The AI Director could not read that treatment. Try again, or shorten it.', 502) };
  return { usage: model.usage, response: Response.json({ treatment }) };
}

/** Public price list for the Director, in credits (1 credit = $0.01). */
export async function GET(request) {
  let paidAvailable = null;
  let atCost = false;
  if (request.headers.get('authorization')) {
    const { user, superAdmin } = await guard(request);
    atCost = isAtCostUser({ superAdmin });
    if (user) {
      const paid = await callRpc('paid_credits_available', { p_user_id: user.id });
      if (paid.ok) paidAvailable = Number(Array.isArray(paid.data) ? paid.data[0] : paid.data) || 0;
    }
  }
  const price = (kind) => ({ max_credits: maxDirectorCredits(kind, DIRECTOR_MODEL, { atCost }), typical_credits: typicalDirectorCredits(kind, DIRECTOR_MODEL, { atCost }) });
  return Response.json({
    credit_usd_cents: 1,
    paid_credits_only: true,
    assist: price('assist'),
    plan: price('plan'),
    series: price('series'),
    series_episode: price('series_episode'),
    song_concept: price('song_concept'),
    song_takeover: price('song_takeover'),
    ...(maestroDirectorEnabled() ? { maestro_dialogue: price('maestro_dialogue'), maestro_concept: price('maestro_concept'), maestro_character: price('maestro_character'), maestro_treatment: price('maestro_treatment') } : {}),
    paid_credits_available: paidAvailable,
    at_cost: atCost,
    policy: DIRECTOR_PRICING_POLICY,
  });
}

export async function POST(request) {
  const { user, superAdmin, error } = await guard(request, { blockOnMaintenance: true });
  if (error) return error;
  const limited = rateLimit(`director:${user.id}`, { limit: 20, windowMs: 60_000 });
  if (limited) return limited;
  // Super admins pay cost (no margin); everyone else pays the marked-up price.
  // Both are paid with purchased credits only.
  const atCost = isAtCostUser({ superAdmin });
  const charge = (kind, key, run) => chargeDirector(user, kind, key, run, { atCost });
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return safeError('Director input must be an object.');
    const idempotencyKey = request.headers.get('idempotency-key') || crypto.randomUUID();
    const once = (run) => runDirectorOnce({
      userId: user.id, key: idempotencyKey, body,
      store: {
        insert: (row) => insertRows('director_requests', row),
        find: (filters) => selectOne('director_requests', filters),
        update: (filters, patch) => updateRows('director_requests', filters, patch),
      },
      run,
    });
    // Content check before anything is charged.
    {
      const text = directorText(body);
      const verdict = await moderate({ text });
      await handleModeration(verdict, { userId: user.id, kind: 'director', where: body.action ? `director_${String(body.action).slice(0, 30)}` : 'director_plan', prompt: text }, { insertRows, updateRows });
      if (!verdict.allowed) {
        // Offer a safe rewrite of whichever field was the problem.
        // Plans may send the form fields separately (fields: { sourceText,
        // notes, title }) so the suggestion replaces the field that was the
        // problem. Text-only checks are free.
        let field = body.action ? 'value' : 'prompt';
        let original = body.action ? body.value : body.prompt;
        const candidates = body.action
          ? [['instruction', body.instruction], ['value', body.value]]
          : Object.entries(body.fields && typeof body.fields === 'object' ? body.fields : {}).slice(0, 6);
        for (const [key, v] of candidates) {
          if (typeof v === 'string' && v.trim() && !(await moderate({ text: v })).allowed) { field = key; original = v; break; }
        }
        const alternative = await suggestSafeAlternative({ text: String(original || ''), decision: verdict, kind: 'director', userId: user.id }, { insertRows });
        return Response.json(blockedPayload({ message: blockedMessage(verdict), decision: verdict, alternative, target: 'director', field }), { status: 422 });
      }
    }
    if (body.action) {
      const invalid = validateAssist(body);
      if (invalid) return invalid;
      return await once(() => charge('assist', idempotencyKey, () => handleAssist(body)));
    }
    if (body.mode === 'song_concept') {
      const project = await songProject(user, body.project_id);
      if (!project) return safeError('Project not found.', 404);
      if (!String(project.director_plan?.lyrics || '').trim()) return safeError('Add your lyrics first.', 409);
      const takeover = body.takeover === true;
      if (takeover && !project.director_plan?.music?.lines?.length) return safeError('Time your lyrics first.', 409);
      return await once(() => charge(takeover ? 'song_takeover' : 'song_concept', idempotencyKey, () => writeSongConcept(project, body, { takeover })));
    }
    if (typeof body.prompt !== 'string' || !body.prompt.trim()) return safeError('Please enter a creative idea.');
    if (body.mode === 'maestro_dialogue') {
      if (!maestroDirectorEnabled()) return safeError('That Director mode is not available.', 404);
      if (!body.maestro || typeof body.maestro !== 'object' || !Array.isArray(body.maestro.episode?.scenes) || !body.maestro.episode.scenes.length) return safeError('Plan the episode first.');
      return await once(() => charge('maestro_dialogue', idempotencyKey, () => writeMaestroDialogue(body)));
    }
    if (body.mode === 'maestro_treatment') {
      if (!maestroDirectorEnabled()) return safeError('That Director mode is not available.', 404);
      if (body.prompt.trim().length < 200) return safeError('Paste your whole treatment or script.');
      return await once(() => charge('maestro_treatment', idempotencyKey, () => readMaestroTreatment(body)));
    }
    if (body.mode === 'maestro_concept' || body.mode === 'maestro_character') {
      if (!maestroDirectorEnabled()) return safeError('That Director mode is not available.', 404);
      const kind = body.mode;
      return await once(() => charge(kind, idempotencyKey, () => writeMaestroConcept(body, kind)));
    }
    if (body.mode === 'series') return await once(() => charge('series', idempotencyKey, () => planSeries(body)));
    // An episode of a series: load the series before anything is charged.
    let series = null;
    if (body.series?.project_id) {
      series = await loadSeriesForEpisode({ selectRows, selectOne }, user.id, body.series.project_id).catch(() => null);
      if (!series) return safeError('That episode was not found.', 404);
    }
    const episodeLane = body.lane !== 'music_video';
    // Episodes flow scene into scene (and episode into episode) seamlessly.
    const laneBrief = `${LANE_BRIEF[body.lane] || LANE_BRIEF.episode}${episodeLane ? ` ${EPISODE_FLOW_BRIEF}` : ''}${episodeLane && series ? ` ${SERIES_FLOW_BRIEF}` : ''}`;
    // A Maestro show's episodes are drawn, so they get animation acting too.
    const animated = isAnimated(series?.project?.visual_identity);
    const kind = series ? 'series_episode' : 'plan';
    return await once(() => charge(kind, idempotencyKey, async () => {
      const seriesContext = series
        ? seriesContextText({ title: series.title, logline: series.logline, bible: series.bible, episodes: series.episodes, episodeNumber: series.episodeNumber })
        : '';
      const model = await callDirectorModel({
        kind,
        system: `${DIRECTOR_PERSONA} ${laneBrief}${series ? ` ${SERIES_EPISODE_BRIEF}` : ''} ${EMOTION_BRIEF} ${SHOT_CRAFT_BRIEF} ${DIRECTING_BRIEF}${animated ? ` ${ANIMATION_DIRECTING_BRIEF}` : ''} Return concise production-ready direction as JSON with creative_title, logline, visual_identity, characters, locations, outfits, scenes and emotional_arc. Plan between 4 and 12 scenes. Unless the story calls for a specific cast, crowds and supporting roles look like a real, mixed audience (Black, white, Latina and Latino, South Asian, East Asian), and every face reads as a real person with natural skin, eyes, hands and expressions. Do not mention vendors, APIs, costs, or internal business rules.`,
        user: series ? `${body.prompt.slice(0, 6000)}\n\n${seriesContext}` : body.prompt.slice(0, 6000),
        schemaName: series ? 'cinexvideo_director_series_episode' : 'cinexvideo_director_plan',
        schema: series ? seriesEpisodeSchema(PLAN_SCHEMA) : PLAN_SCHEMA,
      });
      if (!model) return { response: safeError('Director service is temporarily unavailable.', 502) };
      let plan = normalizeDirectorPlan(model.data);
      if (!plan?.scenes?.length) return { response: safeError('Director service is temporarily unavailable.', 502) };
      if (series) {
        // The same people look and sound the same in every shot of every episode.
        plan = normalizeSeriesEpisodeFields(plan);
        plan = lockCharacters(plan, mergeBibleUpdates(series.bible, plan, series.episodeNumber));
        plan.series = { id: series.id, project_id: series.project.id, episode_number: series.episodeNumber };
      }
      // Scene count and what making them will cost, shown before any spend.
      plan.estimate = await estimateProduction(plan.scenes, liveQuote({ selectOne, callRpc, videoTier: body.fields?.video_tier })).catch(() => null);
      if (plan.estimate) plan.estimate.video_tier = cleanVideoTier(body.fields?.video_tier);
      return { usage: model.usage, response: Response.json({ plan }) };
    }));
  } catch (error) {
    console.error('director route', error);
    return safeError('Director service is temporarily unavailable.', 500);
  }
}
