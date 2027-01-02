/**
 * CinexVideo browser client.
 *
 * Talks to Supabase Auth directly for sessions, and to our own /api routes for
 * everything else. No provider key or pricing rule ever reaches this file.
 */

import { getSupabaseBrowserClient } from './supabase-browser';

/* ----------------------------------------------------------------- session */

// Kept as a compatibility shim for legacy components. Supabase's browser
// client is the only session authority; never duplicate refresh tokens in
// localStorage.
export function storeSession(session) {
  return session;
}

export function getStoredSession() {
  return null;
}

export async function signOut() {
  await getSupabaseBrowserClient()?.auth.signOut();
}

export async function signIn(email, password) {
  const { data, error } = await getSupabaseBrowserClient().auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.session;
}

export async function signUp(email, password) {
  const { data, error } = await getSupabaseBrowserClient().auth.signUp({ email, password });
  if (error) throw error;
  if (data.session) return data.session;
  return { confirmation_required: true };
}

/** Returns the SDK-managed access token. The SDK refreshes it when needed. */
export async function getAccessToken() {
  const client = getSupabaseBrowserClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session?.access_token || null;
}

/* -------------------------------------------------------------- api access */

async function api(path, { method = 'GET', body, cache, headers = {}, keepalive = false } = {}) {
  const token = await getAccessToken();
  if (!token) {
    const error = new Error('Please sign in to continue.');
    error.status = 401;
    throw error;
  }
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    ...(cache ? { cache } : {}),
    // keepalive lets a save finish even while the page is unloading.
    ...(keepalive ? { keepalive: true } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error || 'That request could not be completed.');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

export const getAccount = () => api('/me');
export const getCatalog = () => api('/catalog');

export const listProjects = () => api('/projects');
export const getProject = (id) => api(`/projects/${id}`);
export const lockScenes = (id) => api(`/projects/${id}/lock`, { method: 'POST', body: {} });
export const updateProject = (id, patch, opts = {}) => api(`/projects/${id}`, { method: 'PATCH', body: patch, ...opts });
export const deleteProject = (id) => api(`/projects/${id}`, { method: 'DELETE', body: { confirm: true } });
export const createProject = (payload) => api('/projects', { method: 'POST', body: payload });

export const updateScene = (id, patch, opts = {}) => api(`/scenes/${id}`, { method: 'PATCH', body: patch, ...opts });
export const createScene = (projectId, payload = {}) => api(`/projects/${projectId}/scenes`, { method: 'POST', body: payload });
export const reorderScenes = (projectId, order) => api(`/projects/${projectId}/scenes`, { method: 'PATCH', body: { order } });
export const deleteScene = (id, { confirmTakes = false } = {}) => api(`/scenes/${id}`, { method: 'DELETE', body: { confirm_takes: confirmTakes } });

/** Director price list (credits) and, when signed in, purchased credits available. */
export const getDirectorPricing = () => api('/director');

/** Video quality options with their live credit prices (public). */
export const getVideoTiers = () => api('/video-tiers');

/*
 * Paid Director calls are remembered on this device (key + request) until
 * they answer. If the page is refreshed or closed while the Director works,
 * recoverDirector() asks again with the same key: the server replays the
 * answer already paid for, never charging twice.
 */
const PAID_PREFIX = 'cinex-paid:';
const PAID_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const paidStore = () => { try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; } };
function readPaid(slot) {
  try { const raw = paidStore()?.getItem(PAID_PREFIX + slot); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function forgetPaid(slot) { try { paidStore()?.removeItem(PAID_PREFIX + slot); } catch { /* ignore */ } }

async function paidDirector(slot, body, context = null) {
  const key = crypto.randomUUID();
  if (slot) { try { paidStore()?.setItem(PAID_PREFIX + slot, JSON.stringify({ key, body, context, at: Date.now() })); } catch { /* storage blocked */ } }
  try {
    const data = await api('/director', { method: 'POST', body, headers: { 'Idempotency-Key': key } });
    if (slot) forgetPaid(slot);
    return data;
  } catch (error) {
    // Keep it only while the answer may still come (network drop, in progress).
    if (slot && error.status && error.status !== 409 && error.status !== 503 && error.status < 500) forgetPaid(slot);
    throw error;
  }
}

/** A paid Director answer that arrived after a refresh: { data, context } or null. */
export async function recoverDirector(slot) {
  const saved = readPaid(slot);
  if (!saved?.key || !saved.body || Date.now() - Number(saved.at || 0) > PAID_MAX_AGE_MS) { forgetPaid(slot); return null; }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const data = await api('/director', { method: 'POST', body: saved.body, headers: { 'Idempotency-Key': saved.key } });
      forgetPaid(slot);
      return { data, context: saved.context };
    } catch (error) {
      if (error.status === 409 && error.data?.code === 'REQUEST_IN_PROGRESS') { await new Promise((r) => setTimeout(r, 3000)); continue; }
      if (!error.status || error.status >= 500) { await new Promise((r) => setTimeout(r, 5000)); continue; }
      forgetPaid(slot);
      return null;
    }
  }
  return null;
}

/** Full AI Director production plan. Charged in credits (released if it fails). */
export const requestDirectorPlan = (prompt, lane, fields, { slot = null, context = null } = {}) =>
  paidDirector(slot, { prompt, lane, ...(fields ? { fields } : {}) }, context).then((data) => data.plan);

/** Whole-series plan: bible and every episode's outline. Charged in credits (released if it fails). */
export const requestSeriesPlan = (prompt, fields, { slot = null, context = null } = {}) =>
  paidDirector(slot, { prompt, mode: 'series', lane: 'episode', fields }, context);

/** One episode of a series, planned with the series bible and story so far. Charged in credits. */
export const requestSeriesEpisodePlan = (prompt, projectId, fields, { slot = null, context = null } = {}) =>
  paidDirector(slot, { prompt, lane: 'episode', series: { project_id: projectId }, ...(fields ? { fields } : {}) }, context).then((data) => data.plan);

/** Series bookkeeping (free): list, save a planned series, add an episode, save an episode plan. */
export const listSeries = () => api('/series').then((data) => data.series || []);
export const createSeries = (series, settings) => api('/series', { method: 'POST', body: { action: 'create', series, settings } });
export const addSeriesEpisode = ({ seriesId, projectId, title } = {}) => api('/series', { method: 'POST', body: { action: 'add_episode', series_id: seriesId, project_id: projectId, title } });
export const saveSeriesEpisode = (projectId, plan) => api('/series', { method: 'POST', body: { action: 'save_episode', project_id: projectId, plan } });

/** AI Director writing help for one field. Charged in credits (released if it fails). */
export const requestDirectorAssist = ({ action, fieldType, value, instruction, context, idempotencyKey }) =>
  api('/director', {
    method: 'POST',
    body: { action, field_type: fieldType, value, instruction, context },
    headers: { 'Idempotency-Key': idempotencyKey || crypto.randomUUID() },
  });

export const startGeneration = (payload) => {
  const idempotencyKey = payload?.idempotency_key || crypto.randomUUID();
  const { idempotency_key: _ignored, ...body } = payload || {};
  return api('/generate', {
    method: 'POST',
    body,
    headers: { 'Idempotency-Key': idempotencyKey },
  });
};
export const quoteGeneration = (payload) =>
  api('/generate', { method: 'POST', body: { ...payload, quote_only: true } });
/** Free readiness check: runs every generation gate, never charges. */
export const preflightGeneration = (payload) =>
  api('/generate', { method: 'POST', body: { ...payload, preflight: true } });
export const checkJob = (requestId) => api(`/jobs/${requestId}`);

/* ------------------------------------------------------------ song sync */
export const getMusicSync = (projectId, durationMs) =>
  api(`/projects/${projectId}/music${durationMs ? `?duration_ms=${Math.round(durationMs)}` : ''}`, { cache: 'no-store' });
export const saveLyrics = (projectId, lyrics) =>
  api(`/projects/${projectId}/music`, { method: 'POST', body: { action: 'lyrics', lyrics } });
/** Times every lyric line against the song. Charged in purchased credits. */
export const timeLyrics = (projectId, confirmedMaxCredits) =>
  api(`/projects/${projectId}/music`, {
    method: 'POST',
    body: { action: 'align', confirmed_max_credits: confirmedMaxCredits },
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  });
export const saveLyricTiming = (projectId, { lines, cast, confirmed }) =>
  api(`/projects/${projectId}/music`, { method: 'POST', body: { action: 'save', lines, cast, confirmed } });
/** Free: the Director reads the song and gives every scene a feeling. */
export const feelScenes = (projectId, { overwrite = false } = {}) =>
  api(`/projects/${projectId}/music`, { method: 'POST', body: { action: 'feel', overwrite } });
/**
 * Maestro cloud/hybrid: the AI Director writes fresh dialogue for one planned
 * toon episode. Paid at the Director's maestro_dialogue price (shown first).
 * creatorText is what the creator typed (premise, cast), checked by moderation.
 */
export const requestMaestroDialogue = (planId, episodeNumber, creatorText, maestroInput) =>
  paidDirector(`maestro:${planId}:${episodeNumber}`, { mode: 'maestro_dialogue', prompt: String(creatorText || '').slice(0, 1500), maestro: maestroInput }).then((data) => data.dialogue);

/** Maestro one-of-a-kind characters (free): check, claim, or get options not taken by anyone else. */
export const maestroLooks = (action, payload = {}) => api('/maestro/looks', { method: 'POST', body: { action, ...payload } });
export const maestroStudio = (action, payload = {}) => api('/maestro/studio', { method: 'POST', body: { action, ...payload } });
export const maestroVoices = (action, payload = {}) => api('/maestro/voices', { method: 'POST', body: { action, ...payload } });
export const maestroDesign = (action, payload = {}) => api('/maestro/design', { method: 'POST', body: { action, ...payload } });

/** Maestro: the AI Director fills in the page from a rough idea (paid, price shown first). */
export const requestMaestroConcept = (ideaText) =>
  paidDirector('maestro:concept', { mode: 'maestro_concept', prompt: String(ideaText || '').slice(0, 6000) }).then((data) => data.concept);

/** Maestro: the AI Director reads the creator's own treatment or script (paid, price shown first). */
export const requestMaestroTreatment = (treatmentText) =>
  paidDirector('maestro:treatment', { mode: 'maestro_treatment', prompt: String(treatmentText || '').slice(0, 24000) }).then((data) => data.treatment);

/** Maestro: the AI Director designs one character from a description (paid, price shown first). */
export const requestMaestroCharacter = (descriptionText) =>
  paidDirector('maestro:character', { mode: 'maestro_character', prompt: String(descriptionText || '').slice(0, 3000) }).then((data) => data.character);

/** Paid Director call: writes the video's story from the lyrics and saves it. */
export const writeSongConcept = (projectId, { notes = '', takeover = false } = {}) =>
  paidDirector(`song-concept:${projectId}`, { mode: 'song_concept', project_id: projectId, ...(takeover ? { takeover: true } : {}), ...(notes.trim() ? { prompt: notes.trim().slice(0, 1500) } : {}) });
/** Free: save the creator's edits to the story, or clear it. */
export const saveSongConcept = (projectId, concept, { clear = false } = {}) =>
  api(`/projects/${projectId}/music`, { method: 'POST', body: { action: 'concept', concept, clear } });
export const buildScenesFromSong = (projectId, { replaceTakes = false, resolution = '720p', brollResolution = null } = {}) =>
  api(`/projects/${projectId}/music`, { method: 'POST', body: { action: 'build', replace_takes: replaceTakes, resolution, broll_resolution: brollResolution || resolution } });


export const getAdminSummary = () => api('/admin/summary');
export const getAdminUsers = () => api('/admin/actions');
export const runAdminAction = (payload) => api('/admin/actions', { method: 'POST', body: payload });
export const getStripeReadiness = () => api('/admin/stripe-readiness', { cache: 'no-store' });

/* ---------------------------------------------------------------- uploads */

/** Two-step upload: sign on the server, then PUT the bytes straight to storage. */
export async function uploadReference(projectId, file, { kind = 'reference', name, notes, likenessConsent = false } = {}) {
  const prepared = await api('/uploads', {
    method: 'POST',
    body: {
      project_id: projectId,
      filename: file.name,
      kind,
      name: name || file.name,
      notes,
      content_type: file.type || null,
      size_bytes: file.size,
      likeness_consent: likenessConsent === true,
    },
  });
  const upload = await fetch(prepared.upload_url, {
    method: 'PUT',
    // The server decides the stored content type from the validated kind, so a
    // mislabelled browser type cannot change what lands in the bucket.
    headers: { 'Content-Type': prepared.content_type || file.type || 'application/octet-stream' },
    body: file,
  });
  if (!upload.ok) {
    // Preparing an upload creates its private metadata record. Roll that record
    // back when storage rejects the bytes so the project library never shows a
    // reference that does not exist.
    if (prepared.asset?.id) {
      await deleteReference(prepared.asset.id).catch(() => {});
    }
    throw new Error('The file could not be uploaded.');
  }
  return prepared.asset;
}

/** Rename a reference, or confirm / withdraw permission to use a face. */
export const updateReference = (assetId, patch) =>
  api('/uploads', { method: 'PATCH', body: { asset_id: assetId, ...patch } });

export const deleteReference = (assetId) =>
  api(`/uploads?asset_id=${encodeURIComponent(assetId)}`, { method: 'DELETE' });

/* ---------------------------------------------------------------- pricing */

/** Public pricing. Deliberately unauthenticated so it works signed out. */
export async function getPublicPricing() {
  const response = await fetch('/api/pricing', { cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'Pricing could not be loaded.');
  return data;
}

/* ------------------------------------------------------------- job polling */

/** Poll a generation until it settles. Resolves with the final status. */
export async function waitForJob(requestId, { onTick, intervalMs = 4000, maxIntervalMs = 12000, timeoutMs = 900000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let delay = intervalMs;
  let failures = 0;
  while (Date.now() < deadline) {
    try {
      const result = await checkJob(requestId);
      failures = 0;
      onTick?.(result);
      if (result.status === 'completed' || result.status === 'failed') return result;
    } catch (error) {
      // A dropped connection or a busy server must not lose the job: keep
      // polling with backoff. Only give up on auth or not-found errors.
      if (error.status === 401 || error.status === 403 || error.status === 404) throw error;
      failures += 1;
      if (failures > 20) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, delay + Math.random() * 500));
    // Back off gradually so thousands of open studios don't hammer the API.
    delay = Math.min(maxIntervalMs, Math.round(delay * 1.25));
  }
  throw new Error('This generation is taking longer than expected. Check back shortly.');
}

/* ------------------------------------------------- revenue split & payouts */

export const getPartners = () => api('/admin/partners');
export const updateRevenueSplit = (payload) => api('/admin/partners', { method: 'PATCH', body: payload });

export const getPayouts = () => api('/admin/payouts');
export const sendPayout = (payload) => api('/admin/payouts', { method: 'POST', body: payload });
export const markPayout = (payoutId, status, reference) =>
  api('/admin/payouts', { method: 'PATCH', body: { payout_id: payoutId, status, reference } });

export const getPayoutStatus = (partnerId) =>
  api(`/partners/connect${partnerId ? `?partner_id=${encodeURIComponent(partnerId)}` : ''}`);

/** Returns a single-use Stripe onboarding URL. */
export const startStripeOnboarding = (partnerId) =>
  api('/partners/connect', { method: 'POST', body: partnerId ? { partner_id: partnerId } : {} });

export const openStripeDashboard = (partnerId) =>
  api('/partners/connect', { method: 'PUT', body: partnerId ? { partner_id: partnerId } : {} });

/* ------------------------------------------------------------ credit packs */

export const getCreditPacks = () => api('/billing/checkout');
export const startCheckout = (packCode, acceptRefundTerms = false) =>
  api('/billing/checkout', {
    method: 'POST',
    body: { pack_code: packCode, accept_refund_terms: acceptRefundTerms === true },
  });

/* ----------------------------------------------------------- monthly plans */

export const getSubscription = () => api('/billing/subscription');
export const startSubscription = (planCode, acceptRefundTerms = false) =>
  api('/billing/subscription', {
    method: 'POST',
    body: { plan_code: planCode, accept_refund_terms: acceptRefundTerms === true },
  });
export const updateSubscription = (action) =>
  api('/billing/subscription', { method: 'PATCH', body: { action } });

/* ------------------------------------------------------------ payment mode */

export const getPaymentMode = () => api('/admin/payment-mode');
export const setPaymentMode = (mode, confirm) =>
  api('/admin/payment-mode', { method: 'POST', body: { mode, confirm } });

/* ------------------------------------------------------- finished video */

/** Price and readiness for the finished video (free watermarked, or clean). */
export const quoteFinishedVideo = (projectId, clean = false, sceneId = null) =>
  api('/exports/video', { method: 'POST', body: { project_id: projectId, clean, quote_only: true, ...(sceneId ? { scene_id: sceneId } : {}) } });

/**
 * Render the finished video and return it as a file (Blob) in the browser. Watermarked is free;
 * clean costs purchased credits (charged only if the render succeeds).
 * `onPhase('rendering'|'downloading')` and `onProgress(0..1)` drive the UI.
 */
export async function renderFinishedVideoFile(projectId, { clean = false, sceneId = null, onPhase, onProgress } = {}) {
  const token = await getAccessToken();
  if (!token) throw new Error('Please sign in to continue.');
  onPhase?.('rendering');
  const response = await fetch('/api/exports/video', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_id: projectId, clean, ...(sceneId ? { scene_id: sceneId } : {}) }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const error = new Error(data?.error || 'Your video could not be rendered.');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  onPhase?.('downloading');
  const total = Number(response.headers.get('content-length') || 0);
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total) onProgress?.(received / total);
  }
  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename\*=UTF-8''([^;]+)/i.exec(disposition) || /filename="([^"]+)"/i.exec(disposition);
  const name = match ? decodeURIComponent(match[1]) : 'CineXVideo.mp4';
  const blob = new Blob(chunks, { type: 'video/mp4' });
  return { blob, name, credits: Number(response.headers.get('x-credits-charged') || 0), size: received, lyricsFailed: response.headers.get('x-lyrics') === 'failed' };
}

/** Save a rendered video to this device (Downloads / Files app). */
export function saveBlobToDevice(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* ------------------------------------------------- premieres (admin) */
export const getPremieresReadiness = () => api('/admin/storage', { cache: 'no-store' });
export const testStorageServer = () => api('/admin/storage', { method: 'POST' });
export const getModerationCases = (status = 'open') => api(`/admin/moderation?status=${encodeURIComponent(status)}`, { cache: 'no-store' });
export const reviewModerationCase = (id, status, notes = '') => api('/admin/moderation', { method: 'POST', body: { action: 'review', id, status, notes } });
export const testModerationText = (text) => api('/admin/moderation', { method: 'POST', body: { action: 'test', text } });

export const resetStripeConnection = (partnerId, reason) =>
  api('/partners/connect', { method: 'DELETE', body: { ...(partnerId ? { partner_id: partnerId } : {}), ...(reason ? { reason } : {}) } });
export const startStripeOnboardingInCountry = (country, partnerId) =>
  api('/partners/connect', { method: 'POST', body: { country, ...(partnerId ? { partner_id: partnerId } : {}) } });
