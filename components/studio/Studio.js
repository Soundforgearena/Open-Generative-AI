'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Icon, Logo } from './StudioIcons';
import StudioDirector from './StudioDirector';
import FacesPanel, { isFace } from './FacesPanel';
import { runSummary } from '@/lib/studio/run-summary';
import { flowsOn, handoffStale, isHandoff } from '@/lib/continuity/handoff-rules';
import SongSync from './SongSync';
import LyricStyle from './LyricStyle';
import { LIP_SYNC_ESTIMATE_MS, STILL_ESTIMATE_MS, VIDEO_ESTIMATE_MS, batchProgress, runEstimate, sceneProgress } from '@/lib/studio/batch-progress';
import { clearRun, loadRun, newRun, runKey, saveRun } from '@/lib/studio/saved-run';
import StudioTour, { SHORTCUTS, TOUR_KEY } from './StudioTour';
import { demoModeEnabled } from '@/lib/demo-mode';
import {
  createScene,
  deleteReference,
  deleteProject,
  deleteScene,
  feelScenes,
  renderFinishedVideoFile,
  saveBlobToDevice,
  getAccount,
  getCatalog,
  getProject,
  lockScenes,
  updateReference,
  listProjects,
  preflightGeneration,
  quoteFinishedVideo,
  quoteGeneration,
  reorderScenes,
  startGeneration,
  updateProject,
  updateScene,
  uploadReference,
  waitForJob,
} from '@/lib/cinexvideo-client';
import { summarizeProjectReadiness } from '@/lib/billing/generation-preflight.js';
import { connectGoogleDrive, disconnectGoogleDrive, googleDriveAvailable, googleDriveConnected, preloadGoogleDrive, uploadToGoogleDrive } from '@/lib/cloud/google-drive';
import { connectDropbox, disconnectDropbox, dropboxAvailable, dropboxConnected, uploadToDropbox } from '@/lib/cloud/dropbox';
import { clearJournal, pendingJournal, readUiState, writeJournal, writeUiState } from '@/lib/studio/draft-journal';
import {
  ANGLES,
  ASPECT_RATIOS,
  FRAME_RATES,
  LENSES,
  MOVEMENTS,
  SHOT_TYPES,
  buildProviderPrompt,
  continuityBetween,
  DIALOGUE_MAX,
  formatClock,
  normalizeTags,
  orderVersions,
  parseShotDirection,
  previewTake,
  resolutionsFor,
  rulerMarks,
  sceneHealth,
  serializeShotDirection,
  timelineOffsets,
  sceneSeconds,
  waveformBars,
  quotedSpeech,
} from '@/lib/studio/studio-model';
import { demoStudioData } from '@/lib/studio/demo-studio';
import { EMOTIONS, EMOTION_KEYS, cameraFor } from '@/lib/director/emotion';
import { createStaleGuard } from '@/lib/studio/async-guard';
import AskAiDirectorButton from '@/components/AskAiDirectorButton';

const TIER_LABEL = { budget: 'Budget', standard: 'Standard', premium: 'Premium', best: 'Best' };
const LANE_LABEL = { music_video: 'Music Video', episode: 'Episode', short_film: 'Short Film', film: 'Short Film' };
function FinalCutCard({ finalCut, justSaved = false }) {
  if (!finalCut) {
    return justSaved ? <p className="sx-hint sx-finalcut-wait">Saving a copy as this project&apos;s Final cut...</p> : null;
  }
  const when = finalCut.saved_at ? new Date(finalCut.saved_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const mb = finalCut.bytes ? `${(finalCut.bytes / (1024 * 1024)).toFixed(finalCut.bytes > 100 * 1024 * 1024 ? 0 : 1)} MB` : '';
  const len = Number(finalCut.seconds) > 0 ? formatClock(finalCut.seconds) : '';
  const res = finalCut.height ? `${Math.min(finalCut.width, finalCut.height)}p` : '';
  return (
    <div className="sx-finalcut" role="group" aria-label="Final cut">
      <div className="sx-finalcut-text">
        <span className="sx-kicker">Final cut</span>
        <strong>{finalCut.clean ? 'No watermark' : 'With watermark'}</strong>
        <span className="sx-muted">{[when, len, res, mb].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="sx-finalcut-actions">
        <a className="sx-btn sx-btn-ghost sx-btn-sm" href={finalCut.play_url} target="_blank" rel="noopener noreferrer">Watch</a>
        <a className="sx-btn sx-btn-gold sx-btn-sm" href={finalCut.download_url} download={finalCut.file_name}>Download again</a>
      </div>
    </div>
  );
}

const HEALTH_LABEL = { good: 'Done', warning: 'Needs a look', issue: 'Does not match the next scene', pending: 'Not made yet' };
// Simple view (default) shows only what a first-time creator needs.
const ADVANCED_KEY = 'cinex-studio-advanced-v1';
const IMAGE_RE = /\.(avif|gif|jpe?g|png|webp)(\?|$)/i;

function safeUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  if (value.startsWith('/')) return value;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : '';
  } catch {
    return '';
  }
}

// The creator's choice: check each picture before it moves (off by default).
const REVIEW_EACH_KEY = 'cinex-review-each-picture';
function readReviewEach() { try { return window.localStorage.getItem(REVIEW_EACH_KEY) === '1'; } catch { return false; } }
function writeReviewEach(on) { try { window.localStorage.setItem(REVIEW_EACH_KEY, on ? '1' : '0'); } catch { /* ignore */ } }

function timedWindow(scene) {
  return scene.start_ms !== null && scene.start_ms !== undefined && Number(scene.end_ms) > Number(scene.start_ms);
}

/** Newest finished video (not lip-synced) take: the input for lip sync. */
function baseTake(s) {
  return (s?.versions || []).find((v) => v.status === 'completed' && v.output_url && v.kind !== 'lip_sync') || null;
}

// Text fields a person edits; used to merge a scene changed on another device.
const LYRICS_FAILED = 'The lyrics could not be added this time, so this video is without them. Nothing is lost: make the video again to add them.';
const STALE_FIELDS = ['title', 'purpose', 'prompt', 'shot_direction', 'lyric_text', 'vocalist'];

/**
 * A picture made after the newest finished video (or with no video yet) is
 * waiting to be turned into video: the scene shows it, not the older take.
 */
function stillIsNewest(keyframeUrl, keyframeAt, versions) {
  if (!keyframeUrl) return false;
  const videos = (versions || []).filter((v) => v.status === 'completed' && v.output_url);
  if (!videos.length) return true;
  const stillAt = Date.parse(keyframeAt || '');
  const newest = Math.max(...videos.map((v) => Date.parse(v.created_at || '') || 0));
  return Number.isFinite(stillAt) && stillAt > newest;
}

function mapScene(scene) {
  const versions = orderVersions(scene.versions);
  const take = previewTake(versions);
  const output = safeUrl(take?.output_url || '');
  const thumb = safeUrl(take?.thumbnail_url || '');
  return {
    id: scene.id,
    position: scene.position,
    title: scene.title || `Scene ${scene.position}`,
    purpose: scene.purpose || '',
    prompt: scene.prompt || '',
    shot_direction: scene.shot_direction || '',
    // Song-timed scenes last exactly their window of the song.
    duration_seconds: timedWindow(scene) ? (scene.end_ms - scene.start_ms) / 1000 : Number(scene.duration_seconds || 8),
    start_ms: timedWindow(scene) ? Number(scene.start_ms) : null,
    end_ms: timedWindow(scene) ? Number(scene.end_ms) : null,
    lyric_text: scene.lyric_text || '',
    vocalist: scene.vocalist || '',
    character_asset_id: scene.character_asset_id || null,
    motion_asset_id: scene.motion_asset_id || null,
    motion_start_ms: Number(scene.motion_start_ms) || 0,
    lip_sync: Boolean(scene.lip_sync),
    has_synced_take: versions.some((v) => v.kind === 'lip_sync' && v.status === 'completed' && v.output_url),
    continuity_locked: Boolean(scene.continuity_locked),
    status: scene.status || 'draft',
    updated_at: scene.updated_at || null,
    output_url: output,
    thumbnail_url: (stillIsNewest(safeUrl(scene.keyframe_url || ''), scene.keyframe_at, versions) ? safeUrl(scene.keyframe_url || '') : '') || thumb || (IMAGE_RE.test(output) ? output : '') || safeUrl(scene.keyframe_url || ''),
    keyframe_url: safeUrl(scene.keyframe_url || ''),
    keyframe_approved: Boolean(scene.keyframe_url) && scene.keyframe_approved === true,
    keyframe_at: scene.keyframe_at || null,
    still_pending: stillIsNewest(safeUrl(scene.keyframe_url || ''), scene.keyframe_at, versions),
    output_is_image: IMAGE_RE.test(output),
    versions,
  };
}

function relativeTime(date, now) {
  if (!date) return '';
  const s = Math.max(0, Math.round((now - date) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.round(m / 60)}h ago`;
}

/* -------------------------------------------------------------- primitives */

function Select({ label, value, options, onChange, id, disabled }) {
  return (
    <label className="sx-field" htmlFor={id}>
      <span className="sx-field-label">{label}</span>
      <span className="sx-select-wrap">
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
          {options.map((o) => (typeof o === 'string'
            ? <option key={o} value={o}>{o}</option>
            : <option key={o.value} value={o.value}>{o.label}</option>))}
        </select>
        <Icon.ChevronDown className="sx-select-caret" />
      </span>
    </label>
  );
}

function Section({ icon: I, title, open, onToggle, children, aside }) {
  return (
    <section className={`sx-section ${open ? 'is-open' : ''}`}>
      <button type="button" className="sx-section-head" onClick={onToggle} aria-expanded={open}>
        <I className="sx-section-icon" />
        <span>{title}</span>
        {aside}
        {open ? <Icon.ChevronUp className="sx-section-caret" /> : <Icon.ChevronDown className="sx-section-caret" />}
      </button>
      {open && <div className="sx-section-body">{children}</div>}
    </section>
  );
}

function Thumb({ scene, className = '' }) {
  if (scene?.thumbnail_url) return <img className={`sx-thumb ${className}`} src={scene.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" />;
  if (scene?.output_url) return <video className={`sx-thumb ${className}`} src={scene.output_url} muted playsInline preload="metadata" />;
  return (
    <span className={`sx-thumb sx-thumb-empty ${className}`} aria-hidden="true">
      <span>{String(scene?.position || '').padStart(2, '0')}</span>
    </span>
  );
}

function Waveform({ peaks, progress = -1, className = '' }) {
  return (
    <span className={`sx-wave ${className}`} aria-hidden="true">
      {peaks.map((p, i) => (
        <i key={i} style={{ height: `${Math.round(p * 100)}%` }} className={progress >= 0 && i / peaks.length <= progress ? 'is-played' : ''} />
      ))}
    </span>
  );
}

/* --------------------------------------------------------------- studio */

/** What another device can change: scenes, takes, uploads, song and story. */
export function liveMark(result) {
  const scenes = (result?.scenes || []).map((x) => [x.id, x.updated_at, x.status, x.keyframe_url ? 1 : 0, (x.versions || []).map((v) => `${v.id}:${v.status}`).join(',')]);
  const assets = (result?.assets || []).map((a) => a.id).sort();
  const m = result?.project?.music || {};
  return JSON.stringify([result?.project?.title, scenes, assets, m.timed_at, m.built_at, m.concept?.slot_sig, m.concept?.story, (result?.active_jobs || []).map((j) => j.provider_request_id || j.request_id)]);
}

export default function Studio() {
  const search = useSearchParams();
  // A project owns its drafts, dialogs, locks and async work. Remount that
  // scope on navigation instead of carrying mutable state to another project.
  return <StudioWorkspace key={search.get('project') || ''} />;
}

function StudioWorkspace() {
  const router = useRouter();
  const search = useSearchParams();
  const projectParam = search.get('project') || '';

  const [loadState, setLoadState] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [project, setProject] = useState(null);
  const [scenes, setScenes] = useState([]);
  const scenesRef = useRef([]);
  scenesRef.current = scenes;
  const [assets, setAssets] = useState([]);
  const [removingAsset, setRemovingAsset] = useState(null);
  const [projects, setProjects] = useState([]);
  const [videoOptions, setVideoOptions] = useState([]);
  const [lipSyncOption, setLipSyncOption] = useState(null);
  const [credits, setCredits] = useState(null);
  const [atCost, setAtCost] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [aspect, setAspect] = useState('16:9');
  const [savedAt, setSavedAt] = useState(null);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState('inspector');
  const [open, setOpen] = useState({ sync: true, faces: true, visual: true, dialogue: true, emotion: true, camera: true, continuity: true, audio: true, generation: true });
  const [promptOpen, setPromptOpen] = useState(true);
  const [tagDraft, setTagDraft] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [sequence, setSequence] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [zoom, setZoom] = useState(1);
  // Timeline width, so time labels never overlap.
  const trackRef = useRef(null);
  const [trackWidth, setTrackWidth] = useState(0);
  useEffect(() => {
    const el = trackRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setTrackWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  });
  const [listMode, setListMode] = useState('detail');
  const [sortDesc, setSortDesc] = useState(false);
  const [menu, setMenu] = useState('');
  const [modelKey, setModelKey] = useState('');
  const [genDialog, setGenDialog] = useState(null);
  // Paid redo of finished scenes (one price, one confirmation).
  const [redoDialog, setRedoDialog] = useState(null);
  // Content checks: blocked scenes wait here with a safe alternative to accept.
  const [blocks, setBlocks] = useState([]);
  const [blockDraft, setBlockDraft] = useState('');
  const [continueScene, setContinueScene] = useState(null);
  const [lipDialog, setLipDialog] = useState(null);
  const [genState, setGenState] = useState('idle');
  // Batch progress: { kind, total, done, startedAt, itemStartedAt, estimateMs, title }
  const [runProgress, setRunProgress] = useState(null);
  const [personAsk, setPersonAsk] = useState(null);
  const [readiness, setReadiness] = useState(null);
  const [audioPeaks, setAudioPeaks] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [directorOpen, setDirectorOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  useEffect(() => {
    try { setAdvanced(window.localStorage.getItem(ADVANCED_KEY) === '1'); } catch { /* private mode */ }
  }, []);
  function toggleAdvanced() {
    setAdvanced((v) => {
      try { window.localStorage.setItem(ADVANCED_KEY, v ? '0' : '1'); } catch { /* private mode */ }
      return !v;
    });
  }
  // "Looks good, make it move" (approve, then show the video price) and
  // "Make a new picture" (unapprove, then show the picture price).
  const [openAfter, setOpenAfter] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [sceneMenu, setSceneMenu] = useState('');
  const [dragId, setDragId] = useState('');
  const [dropIndex, setDropIndex] = useState(-1);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const [projectDelete, setProjectDelete] = useState(null); // { busy } while the confirm is open
  const [celebrate, setCelebrate] = useState('');
  const [genStartedAt, setGenStartedAt] = useState(0);
  const [sceneBusy, setSceneBusy] = useState(false);
  const [resumeJobs, setResumeJobs] = useState([]);
  const [exportState, setExportState] = useState({ open: false, phase: 'idle', progress: 0 });
  const [destinations, setDestinations] = useState({ device: true, drive: false, dropbox: false });
  const [cloud, setCloud] = useState({ drive: false, dropbox: false, busy: '' });
  const renderedFile = useRef(null);
  const flushRef = useRef(null);

  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const stageRef = useRef(null);
  const dirty = useRef(new Map());
  const projectDirty = useRef(null);
  const saveTimer = useRef(null);
  const genLock = useRef(false);
  const projectIdRef = useRef('');
  const guardRef = useRef(null);
  const liveRef = useRef({}); // last server state applied, for cross-device sync
  if (!guardRef.current) guardRef.current = createStaleGuard(() => projectIdRef.current);
  const projectParamRef = useRef(projectParam);
  if (projectParamRef.current !== projectParam) {
    projectParamRef.current = projectParam;
    projectIdRef.current = projectParam || '';
    guardRef.current.invalidate();
  }
  useEffect(() => {
    const guard = guardRef.current;
    guard.start();
    return () => {
      guard.stop();
      window.clearTimeout(saveTimer.current);
    };
  }, []);
  const resumed = useRef(new Set());
  // Last saved time of each scene, so a save from a stale tab or device is
  // caught instead of silently overwriting newer work.
  const stamps = useRef(new Map());
  const [readOnly, setReadOnly] = useState(false);
  const readOnlyRef = useRef(false);
  readOnlyRef.current = readOnly;

  /* ------------------------------------------------------------- loading */

  const applyProject = useCallback((result) => {
    liveRef.current.mark = liveMark(result);
    const mapped = (result.scenes || []).map(mapScene).sort((a, b) => a.position - b.position);
    stamps.current = new Map(mapped.map((x) => [x.id, x.updated_at]));
    setReadOnly(result.read_only === true);
    if (projectIdRef.current && projectIdRef.current !== result.project.id) guardRef.current.invalidate();
    setProject({
      id: result.project.id,
      title: result.project.title || 'Untitled project',
      lane: result.project.lane,
      visual_identity: result.project.visual_identity || {},
      music: result.project.music || null,
      has_lyrics: Boolean(result.project.has_lyrics),
      final_cut: result.project.final_cut || null,
      lock: result.project.lock || null,
      lyric_video: result.project.lyric_video || null,
    });
    setAspect(result.project.visual_identity?.aspect_ratio || '16:9');
    setScenes(mapped);
    setAssets(result.assets || []);
    setSelectedId((current) => (mapped.some((s) => s.id === current) ? current : mapped[0]?.id || ''));
    projectIdRef.current = result.project.id;
  }, []);

  /** Mirror unsaved edits to local storage so a refresh never loses work. */
  const persistJournal = useCallback(() => {
    if (demoModeEnabled || !projectIdRef.current) return;
    writeJournal(projectIdRef.current, {
      scenes: Object.fromEntries(dirty.current),
      project: projectDirty.current,
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoadState('loading');
      setLoadError('');
      setSaving(false);
      setUploading(false);
      setSceneBusy(false);
      setGenDialog(null);
      setDeleteDialog(null);
      setReadiness(null);
      setExportState({ open: false, phase: 'idle', progress: 0 });
      renderedFile.current = null;
      setGenState('idle');
      try {
        if (demoModeEnabled) {
          const demo = demoStudioData();
          applyProject(demo.result);
          setProjects(demo.projects);
          setVideoOptions(demo.options);
          setModelKey(demo.options[0].model);
          setCredits(demo.credits);
          setSavedAt(new Date(Date.now() - 120000));
          setLoadState('ready');
          return;
        }
        const [account, catalog, list] = await Promise.all([getAccount(), getCatalog(), listProjects()]);
        if (cancelled) return;
        const all = list.projects || [];
        setProjects(all);
        setCredits(Number(account.credits ?? 0));
        setAtCost(Boolean(account.at_cost));
        const opts = (catalog.options || []).filter((o) => o.operation === 'video');
        setVideoOptions(opts);
        // The separate lip-sync step is retired (sung scenes sync in one go).
        setLipSyncOption(null);
        setModelKey((k) => k || opts[0]?.model || '');
        const targetId = projectParam || all[0]?.id;
        if (!targetId) { setLoadState('empty'); return; }
        const result = await getProject(targetId);
        if (cancelled) return;
        if (!result?.project) { setLoadState('missing'); return; }
        applyProject(result);
        // Restore where the user was (scene, panel) after a refresh.
        const ui = readUiState(result.project.id);
        if (ui.selectedId && (result.scenes || []).some((x) => x.id === ui.selectedId)) setSelectedId(ui.selectedId);
        if (ui.tab) setTab(ui.tab);
        if (ui.listMode) setListMode(ui.listMode);
        if (Number(ui.zoom)) setZoom(Number(ui.zoom));
        // Replay edits that were typed but not yet saved when the page closed.
        const pending = pendingJournal(result.project.id, result.scenes || [], result.project.updated_at);
        if (pending) {
          setScenes((cur) => cur.map((x) => (pending.scenes[x.id] ? { ...x, ...pending.scenes[x.id] } : x)));
          Object.entries(pending.scenes).forEach(([sid, patch]) => dirty.current.set(sid, { ...patch }));
          if (pending.project) {
            projectDirty.current = { ...pending.project };
            setProject((pr) => ({
              ...pr,
              ...(pending.project.title ? { title: pending.project.title } : {}),
              ...(pending.project.visual_identity ? { visual_identity: { ...pr.visual_identity, ...pending.project.visual_identity } } : {}),
            }));
          }
          setToast('Restored your unsaved changes.');
          saveTimer.current = window.setTimeout(() => flushRef.current?.(), 600);
        } else {
          clearJournal(result.project.id);
        }
        setResumeJobs(result.active_jobs || []);
        setSavedAt(null);
        setLoadState('ready');
      } catch (error) {
        if (cancelled) return;
        setLoadError(error.message || 'The studio could not be loaded.');
        setLoadState(error.status === 401 ? 'signin' : 'error');
      }
    }
    load();
    return () => { cancelled = true; };
  }, [projectParam, applyProject, loadAttempt]);

  useEffect(() => {
    if (loadState !== 'ready') return;
    let seen = false;
    try { seen = window.localStorage.getItem(TOUR_KEY) === 'done'; } catch { /* private mode */ }
    if (search.get('upload') === 'audio') { setTab('assets'); setToast('Upload your song here so your scenes can be timed to it.'); }
    if (search.get('sync') === '1') { setTab('inspector'); setToast('Your song is uploaded. Open Song Sync to time your lyrics.'); }
    if ((search.get('welcome') === '1' || !seen) && search.get('make') !== '1') {
      const t = window.setTimeout(() => setTourOpen(true), 500);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadState]);

  useEffect(() => {
    if (genState !== 'running') return undefined;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [genState]);

  useEffect(() => {
    if (!celebrate) return undefined;
    const t = window.setTimeout(() => setCelebrate(''), 2600);
    return () => window.clearTimeout(t);
  }, [celebrate]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 20000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    // Long messages (why a scene wasn't made) stay up long enough to read.
    const words = String(toast).split(/\s+/).length;
    const t = window.setTimeout(() => setToast(''), Math.min(14_000, Math.max(4200, words * 330)));
    return () => window.clearTimeout(t);
  }, [toast]);

  /* ------------------------------------------------------- derived state */

  const ordered = useMemo(() => (sortDesc ? [...scenes].reverse() : scenes), [scenes, sortDesc]);
  const index = Math.max(0, scenes.findIndex((s) => s.id === selectedId));
  const scene = scenes[index] || null;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  useEffect(() => { setGenDialog(null); }, [selectedId]);
  const controls = useMemo(() => parseShotDirection(scene?.shot_direction), [scene?.shot_direction]);
  // Episodes: this scene was meant to start on the last frame of the one
  // before it, but that scene was remade since (see lib/continuity/handoff.js).
  const sceneFlowStale = project?.lane !== 'music_video' && Boolean(scene) && index > 0 && handoffStale(scene, scenes[index - 1]);
  const offsets = useMemo(() => timelineOffsets(scenes), [scenes]);
  const total = offsets.length ? offsets[offsets.length - 1].end : 0;
  const vi = project?.visual_identity || {};
  const styleName = vi.style || 'Cinematic';
  const styleTags = normalizeTags(vi.style_tags || ['cinematic', 'dramatic', 'film']);
  const videoOption = videoOptions.find((o) => o.model === modelKey) || videoOptions[0] || null;
  const resolutions = resolutionsFor(videoOption?.max_resolution);
  const audioAsset = assets.find((a) => a.kind === 'audio' && a.preview_url);
  // Maestro animated episodes: speaking scenes are lip-synced to their recorded voices.
  const voicedShow = Boolean(vi.render_style === 'animated' && vi.dialogue_track);

  // Declared after `scene` and `videoOption` (reading them earlier threw on
  // every render). Opened from Maestro's "Make my cartoon": show "Make my episode" with its
  // price straight away (one tap confirms; nothing runs without it).
  const autoMake = useRef(false);
  useEffect(() => {
    if (loadState !== 'ready' || autoMake.current || search.get('make') !== '1' || !scene || !videoOption) return;
    autoMake.current = true;
    openGenerate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadState, scene, videoOption]);

  const imageAssets = assets.filter((a) => a.kind !== 'audio');
  const styleThumb = imageAssets.find((a) => a.preview_url && a.kind !== 'character')?.preview_url || scenes.find((s) => s.thumbnail_url)?.thumbnail_url || '';
  const continuity = continuityBetween(scene, scenes[index + 1]);
  const healthCounts = useMemo(() => scenes.reduce((acc, s) => { acc[sceneHealth(s)] += 1; return acc; }, { good: 0, warning: 0, issue: 0, pending: 0 }), [scenes]);
  const globalTime = (offsets[index]?.start || 0) + playhead;

  const scenePeaks = useCallback((s) => {
    if (!audioPeaks || !total) return waveformBars(s.id, 44);
    const off = offsets.find((o) => o.id === s.id);
    const from = Math.floor((off.start / total) * audioPeaks.length);
    const to = Math.max(from + 1, Math.floor((off.end / total) * audioPeaks.length));
    const slice = audioPeaks.slice(from, to);
    const out = [];
    for (let i = 0; i < 44; i += 1) out.push(slice[Math.floor((i / 44) * slice.length)] ?? 0.1);
    return out;
  }, [audioPeaks, offsets, total]);

  /* ---------------------------------------------------------- audio peaks */

  useEffect(() => {
    if (!audioAsset?.preview_url) { setAudioPeaks(null); return undefined; }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(audioAsset.preview_url);
        const buf = await res.arrayBuffer();
        const Ctx = window.AudioContext || window.webkitAudioContext;
        const ctx = new Ctx();
        const audio = await ctx.decodeAudioData(buf);
        const data = audio.getChannelData(0);
        const n = 600;
        const step = Math.floor(data.length / n) || 1;
        const peaks = [];
        let max = 0;
        for (let i = 0; i < n; i += 1) {
          let peak = 0;
          for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += 8) peak = Math.max(peak, Math.abs(data[j]));
          peaks.push(peak); max = Math.max(max, peak);
        }
        ctx.close?.();
        if (!cancelled) setAudioPeaks(peaks.map((p) => Math.max(0.08, p / (max || 1))));
      } catch {
        if (!cancelled) setAudioPeaks(null);
      }
    })();
    return () => { cancelled = true; };
  }, [audioAsset?.preview_url]);

  /* ------------------------------------------------------------ autosave */

  /**
   * Save one scene's edited fields. If the scene changed elsewhere since this
   * tab loaded it (another tab, another device, or a finished generation), the
   * server answers 409 "stale". We then take the newer scene, keep the fields
   * the user just edited on top, and save again — nothing is silently lost.
   */
  const saveScenePatch = useCallback(async (id, patch, opts = {}) => {
    const send = (base) => updateScene(id, { ...patch, base_updated_at: base || undefined }, opts);
    try {
      const r = await send(stamps.current.get(id));
      if (r?.scene?.updated_at) stamps.current.set(id, r.scene.updated_at);
      return r;
    } catch (error) {
      if (error.status !== 409 || error.data?.code !== 'stale' || !error.data?.scene) throw error;
      const fresh = error.data.scene;
      const changedElsewhere = STALE_FIELDS.some((f) => !(f in patch) && fresh[f] !== undefined
        && String(fresh[f] ?? '') !== String(scenesRef.current.find((x) => x.id === id)?.[f] ?? ''));
      setScenes((cur) => cur.map((x) => {
        if (x.id !== id) return x;
        const merged = { ...x, updated_at: fresh.updated_at };
        STALE_FIELDS.forEach((f) => { if (!(f in patch) && fresh[f] !== undefined) merged[f] = fresh[f] ?? ''; });
        return { ...merged, ...patch };
      }));
      if (changedElsewhere) setToast('This scene was also changed in another tab or device. We loaded those changes and kept your latest edits.');
      const r = await send(fresh.updated_at);
      if (r?.scene?.updated_at) stamps.current.set(id, r.scene.updated_at);
      return r;
    }
  }, []);

  const flush = useCallback(async ({ keepalive = false } = {}) => {
    window.clearTimeout(saveTimer.current);
    const isCurrent = guardRef.current.capture();
    const savingProjectId = project?.id;
    const scenePatches = [...dirty.current.entries()];
    const projectPatch = projectDirty.current;
    dirty.current.clear();
    projectDirty.current = null;
    if (!scenePatches.length && !projectPatch) return;
    if (readOnlyRef.current) return; // support view never writes
    if (demoModeEnabled) { if (isCurrent()) setSavedAt(new Date()); return; }
    setSaving(true);
    try {
      await Promise.all([
        ...scenePatches.map(([id, patch]) => saveScenePatch(id, patch, { keepalive })),
        projectPatch ? updateProject(savingProjectId, projectPatch, { keepalive }) : null,
      ]);
      if (!isCurrent()) return;
      setSavedAt(new Date());
      // Only edits made after this save are still pending locally.
      persistJournal();
    } catch (error) {
      if (!isCurrent()) {
        writeJournal(savingProjectId, {
          scenes: Object.fromEntries(scenePatches),
          project: projectPatch,
        });
        return;
      }
      scenePatches.forEach(([id, patch]) => dirty.current.set(id, { ...patch, ...(dirty.current.get(id) || {}) }));
      if (projectPatch) projectDirty.current = { ...projectPatch, ...(projectDirty.current || {}) };
      persistJournal();
      setToast(navigator.onLine === false
        ? 'You are offline. Your changes are kept on this device and will save when you reconnect.'
        : error.message || 'Autosave failed. Retrying shortly.');
      saveTimer.current = window.setTimeout(() => flush(), 5000);
    } finally {
      if (isCurrent()) setSaving(false);
    }
  }, [project?.id, persistJournal, saveScenePatch]);
  flushRef.current = flush;

  const scheduleSave = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => flush(), 1100);
  }, [flush]);

  useEffect(() => {
    const pending = () => dirty.current.size || projectDirty.current;
    const beforeUnload = (e) => {
      if (pending()) { persistJournal(); flush({ keepalive: true }); e.preventDefault(); e.returnValue = ''; }
    };
    // iOS Safari and Android rarely fire beforeunload; pagehide and a hidden
    // tab are the reliable moments to save.
    const pageHide = () => { if (pending()) { persistJournal(); flush({ keepalive: true }); } };
    const visibility = () => { if (document.visibilityState === 'hidden') pageHide(); };
    const online = () => { if (pending()) flush(); };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', pageHide);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('pagehide', pageHide);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', online);
    };
  }, [flush, persistJournal]);

  // Remember the selected scene and panels for this tab.
  useEffect(() => {
    if (loadState !== 'ready' || !project?.id) return;
    writeUiState(project.id, { selectedId, tab, listMode, zoom });
  }, [loadState, project?.id, selectedId, tab, listMode, zoom]);

  // A "make all" run that was interrupted by a refresh or a closed tab
  // carries on by itself, inside the total the creator already approved.
  const runResumed = useRef('');
  useEffect(() => {
    if (loadState !== 'ready' || demoModeEnabled || !project?.id || runResumed.current === project.id) return;
    runResumed.current = project.id;
    const saved = loadRun(project.id);
    if (saved) runBatch(saved, { resumed: true });
  }, [loadState, project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pick up generations that were still running when the page was refreshed.
  useEffect(() => {
    if (loadState !== 'ready' || demoModeEnabled || !resumeJobs.length || !project?.id) return undefined;
    const inRun = new Set(loadRun(project.id)?.ids || []);
    const jobs = resumeJobs.filter((job) => !resumed.current.has(job.request_id) && !inRun.has(job.scene_id));
    if (!jobs.length) return undefined;
    jobs.forEach((job) => resumed.current.add(job.request_id));
    let cancelled = false;
    const isCurrent = guardRef.current.capture();
    const ids = jobs.map((job) => job.scene_id);
    setScenes((cur) => cur.map((x) => (ids.includes(x.id) ? { ...x, status: 'generating' } : x)));
    setGenState('running');
    const startedAt = Date.parse(jobs[0].started_at) || Date.now();
    setGenStartedAt(startedAt);
    setRunProgress({ kind: 'video', total: jobs.length, done: 0, startedAt, itemStartedAt: startedAt, estimateMs: VIDEO_ESTIMATE_MS, title: 'Picking up after a refresh', resumed: true });
    setToast(`Picking up ${jobs.length} generation${jobs.length > 1 ? 's' : ''} still in progress...`);
    (async () => {
      let lastDone = '';
      let failed = 0;
      const doneIds = [];
      await Promise.all(jobs.map(async (job) => {
        try {
          const result = await waitForJob(job.request_id);
          if (result.status === 'completed') { lastDone = job.scene_id; doneIds.push(job.scene_id); } else failed += 1;
        } catch { failed += 1; }
      }));
      if (cancelled || !isCurrent()) return;
      try {
        const [made, account] = await Promise.all([getProject(project.id), getAccount()]);
        const fresh = await adoptNewTakes(doneIds, made);
        if (!isCurrent()) return;
        applyProject(fresh);
        setCredits(Number(account.credits ?? 0));
      } catch { /* keep local state */ }
      if (!isCurrent()) return;
      if (lastDone) { setSelectedId(lastDone); setCelebrate(lastDone); }
      setToast(failed ? 'Some generations did not finish. Credits for failed scenes were returned.' : 'Generation complete. New takes are ready to review.');
      setGenState('idle');
      setRunProgress(null);
    })();
    return () => { cancelled = true; };
  }, [loadState, resumeJobs, project?.id, applyProject]);

  // Same project on another device: pick up its changes and the work it
  // started when you come back to this tab, and every 20 seconds while the
  // page is open. Never while you have unsaved edits or a run going here.
  liveRef.current.runProgress = runProgress;
  useEffect(() => {
    if (loadState !== 'ready' || demoModeEnabled || !project?.id) return undefined;
    let stopped = false;
    let syncing = false;
    const sync = async () => {
      if (stopped || syncing || document.hidden || dirty.current.size || liveRef.current.runProgress) return;
      syncing = true;
      try {
        const isCurrent = guardRef.current.capture();
        const fresh = await getProject(project.id);
        if (stopped || !isCurrent() || dirty.current.size || liveRef.current.runProgress) return;
        // Only when something changed: every load re-signs media links, and
        // swapping them would restart a video that is playing.
        if (liveMark(fresh) === liveRef.current.mark) return;
        applyProject(fresh);
        setResumeJobs(fresh.active_jobs || []);
      } catch { /* try again on the next tick */ } finally { syncing = false; }
    };
    const onBack = () => { if (!document.hidden) sync(); };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    const t = window.setInterval(sync, 20000);
    return () => { stopped = true; window.clearInterval(t); document.removeEventListener('visibilitychange', onBack); window.removeEventListener('focus', onBack); };
  }, [loadState, project?.id, applyProject]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Takes and stills in our private storage use 15-minute signed links. When
   * one has expired (the image or video fails to load), fetch fresh links and
   * swap in only the media fields, so unsaved edits are untouched.
   */
  const lastMediaRefresh = useRef(0);
  const refreshMedia = useCallback(async ({ force = false } = {}) => {
    if (demoModeEnabled || !projectIdRef.current) return;
    if (!force && Date.now() - lastMediaRefresh.current < 30_000) return;
    lastMediaRefresh.current = Date.now();
    try {
      const fresh = await getProject(projectIdRef.current);
      const byId = new Map((fresh.scenes || []).map((x) => [x.id, mapScene(x)]));
      setScenes((cur) => cur.map((x) => {
        const f = byId.get(x.id);
        return f ? { ...x, output_url: f.output_url, thumbnail_url: f.thumbnail_url, keyframe_url: f.keyframe_url, output_is_image: f.output_is_image, versions: f.versions } : x;
      }));
      // The song's link expires too: without a fresh one the Studio plays silently.
      if (Array.isArray(fresh.assets)) setAssets(fresh.assets);
    } catch { /* next failed load will try again */ }
  }, []);
  const onMediaError = useCallback((event) => {
    const el = event.target;
    const src = el?.currentSrc || el?.src || '';
    if (['IMG', 'VIDEO', 'AUDIO'].includes(el?.tagName) && /r2\.cloudflarestorage\.com|\.supabase\.co\//.test(src)) refreshMedia();
  }, [refreshMedia]);
  // Renew the links before they expire, so playback never goes silent mid-session.
  useEffect(() => {
    if (demoModeEnabled) return undefined;
    const t = window.setInterval(() => refreshMedia({ force: true }), 12 * 60 * 1000);
    return () => window.clearInterval(t);
  }, [refreshMedia]);

  function patchScene(id, patch) {
    if (readOnlyRef.current) { setToast('View only: this project belongs to another user.'); return; }
    setScenes((cur) => cur.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    dirty.current.set(id, { ...(dirty.current.get(id) || {}), ...patch });
    persistJournal();
    scheduleSave();
  }

  function patchControls(patch) {
    if (!scene) return;
    patchScene(scene.id, { shot_direction: serializeShotDirection({ ...controls, ...patch }) });
  }

  const [feeling, setFeeling] = useState(false);
  async function readSongFeelings() {
    if (!project || feeling) return;
    setFeeling(true);
    try {
      if (demoModeEnabled) { setToast('The Director read the song and gave each scene a feeling.'); return; }
      const r = await feelScenes(project.id);
      await refreshProject(scene?.id);
      setToast(r.updated ? `The Director felt out ${r.updated} scene${r.updated === 1 ? '' : 's'}. Scenes you set yourself were kept.` : 'Every scene already has a feeling.');
    } catch (err) {
      setToast(err?.message || 'The song could not be read right now.');
    } finally {
      setFeeling(false);
    }
  }

  function patchVisualIdentity(patch) {
    setProject((p) => ({ ...p, visual_identity: { ...p.visual_identity, ...patch } }));
    projectDirty.current = { ...(projectDirty.current || {}), visual_identity: { ...(projectDirty.current?.visual_identity || {}), ...patch } };
    persistJournal();
    scheduleSave();
  }

  function renameProject(title) {
    setProject((p) => ({ ...p, title }));
    if (title.trim()) { projectDirty.current = { ...(projectDirty.current || {}), title }; persistJournal(); scheduleSave(); }
  }

  /* ------------------------------------------------------------ playback */

  const selectScene = useCallback((id, { keepPlaying = false } = {}) => {
    setSelectedId(id);
    setPlayhead(0);
    if (!keepPlaying) { setPlaying(false); setSequence(false); }
  }, []);

  const step = useCallback((dir) => {
    if (!scenes.length) return;
    const next = scenes[(index + dir + scenes.length) % scenes.length];
    selectScene(next.id);
  }, [index, scenes, selectScene]);

  const hasVideo = Boolean(scene?.output_url && !scene.output_is_image && !scene.still_pending);
  const songIsSound = project?.lane === 'music_video' && Boolean(audioAsset);
  const upNext = scenes[index + 1];
  const nextClip = upNext?.output_url && !upNext.output_is_image && !upNext.still_pending ? upNext.output_url : '';

  useEffect(() => {
    const v = videoRef.current;
    if (!hasVideo || !v) return;
    if (playing) v.play().catch(() => setPlaying(false)); else v.pause();
  }, [playing, hasVideo, selectedId]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      if (Math.abs(a.currentTime - globalTime) > 0.35) a.currentTime = globalTime;
      a.play().catch(() => { if (a.error) refreshMedia(); });
    } else a.pause();
  }, [playing, globalTime, refreshMedia]);

  const advance = useCallback(() => {
    if (sequence && index < scenes.length - 1) {
      selectScene(scenes[index + 1].id, { keepPlaying: true });
    } else {
      setPlaying(false); setSequence(false); setPlayhead(sceneSeconds(scene));
    }
  }, [sequence, index, scenes, scene, selectScene]);

  useEffect(() => {
    if (!playing || hasVideo || !scene) return undefined;
    const started = performance.now() - playhead * 1000;
    let raf;
    const tick = (t) => {
      const elapsed = (t - started) / 1000;
      if (elapsed >= sceneSeconds(scene)) { advance(); return; }
      setPlayhead(elapsed);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // playhead intentionally excluded: the loop owns it while playing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, hasVideo, scene?.id, advance]);

  function togglePlay() {
    if (!scene) return;
    if (!playing && playhead >= sceneSeconds(scene) - 0.05) setPlayhead(0);
    setPlaying((p) => !p);
  }

  // Watch: the whole video as one edited film (the same editor pass as the
  // download: dissolves at the cuts and colour matching, on the song).
  // Rendering it is free (no video is generated); the result is kept as
  // the project's Final cut, so it opens at once next time.
  const [watch, setWatch] = useState(null); // { phase, url, progress, error }
  const watchUrl = useRef('');
  // "Lock in scenes" -> "Watch my video" -> "Download": the finished video is
  // only offered for download once every scene is locked in and the creator
  // has watched that exact cut (remembered per project on this device).
  const lockCut = project?.lock?.cut || '';
  const [watchedCut, setWatchedCut] = useState('');
  useEffect(() => {
    if (!project?.id) return;
    try { setWatchedCut(window.localStorage.getItem(`cinex-watched-cut:${project.id}`) || ''); } catch { setWatchedCut(''); }
  }, [project?.id]);
  useEffect(() => {
    if (watch?.phase !== 'ready' || !project?.id || !lockCut || !project?.lock?.locked) return;
    setWatchedCut(lockCut);
    try { window.localStorage.setItem(`cinex-watched-cut:${project.id}`, lockCut); } catch { /* storage blocked */ }
  }, [watch?.phase, project?.id, lockCut, project?.lock?.locked]);
  const [locking, setLocking] = useState(false);

  /** Reprocess: lock every scene to its newest take and render a fresh cut. */
  async function rebuildVideo() {
    if (await lockAll()) watchFull({ fresh: true });
  }

  async function lockAll() {
    if (!project || locking) return false;
    const isCurrent = guardRef.current.capture();
    setLocking(true);
    try {
      await flush();
      const r = await lockScenes(project.id);
      const fresh = await getProject(project.id);
      if (!isCurrent()) return;
      applyProject(fresh);
      setToast(`All ${r.scenes} scenes are locked in${r.changed ? ` (${r.changed} updated to their newest take)` : ''}. Next: watch your video from start to finish.`);
      return true;
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'The scenes could not be locked in. Please try again.');
      return false;
    } finally {
      if (isCurrent()) setLocking(false);
    }
  }

  async function watchFull({ fresh = false } = {}) {
    const anyTake = scenes.some((s) => s.output_url && !s.output_is_image);
    if (demoModeEnabled || !project || !anyTake) { playSequence(); return; }
    const fc = project.final_cut;
    if (!fresh && fc?.play_url && !finalCutStale) { setWatch({ phase: 'ready', url: fc.play_url }); return; }
    const isCurrent = guardRef.current.capture();
    setWatch({ phase: 'rendering', progress: 0 });
    try {
      const file = await renderFinishedVideoFile(project.id, {
        clean: false,
        onProgress: (progress) => { if (isCurrent()) setWatch((w) => (w ? { ...w, progress } : w)); },
      });
      if (!isCurrent()) return;
      if (watchUrl.current) URL.revokeObjectURL(watchUrl.current);
      watchUrl.current = URL.createObjectURL(file.blob);
      if (file.lyricsFailed) setToast(LYRICS_FAILED);
      setWatch({ phase: 'ready', url: watchUrl.current });
      refreshFinalCut().catch(() => {});
    } catch (error) {
      if (isCurrent()) setWatch({ phase: 'error', error: error.message || 'Your video could not be put together. Nothing was charged.' });
    }
  }
  function closeWatch() {
    if (watchUrl.current) { URL.revokeObjectURL(watchUrl.current); watchUrl.current = ''; }
    setWatch(null);
  }

  function playSequence() {
    if (!scenes.length) return;
    selectScene(scenes[0].id, { keepPlaying: true });
    setSequence(true);
    setPlaying(true);
  }

  function seekGlobal(seconds) {
    const t = Math.max(0, Math.min(total - 0.01, seconds));
    const hit = offsets.find((o) => t >= o.start && t < o.end) || offsets[offsets.length - 1];
    if (!hit) return;
    if (hit.id !== selectedId) setSelectedId(hit.id);
    const local = t - hit.start;
    setPlayhead(local);
    if (videoRef.current && hasVideo && hit.id === selectedId) videoRef.current.currentTime = local;
  }

  function fullscreen() {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
  }

  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || e.target?.isContentEditable) return;
      if (tourOpen) return;
      // Escape always closes the open window (unless it is mid-render).
      if (e.key === 'Escape') {
        if (exportState.open) { if (!exportBusy) closeExport(); return; }
        if (deleteDialog) { setDeleteDialog(null); return; }
        if (projectDelete) { if (!projectDelete.busy) setProjectDelete(null); return; }
        if (genDialog) { if (!generating) setGenDialog(null); return; }
        if (lipDialog) { setLipDialog(null); return; }
      }
      if (loadState !== 'ready' || genDialog || deleteDialog || projectDelete || exportState.open) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === 'p' || e.key === 'P') playSequence();
      if (e.key === 'g' || e.key === 'G') openGenerate();
      if (e.key === 'd' || e.key === 'D') { e.preventDefault(); setDirectorOpen(true); }
      if (e.key === 'n' || e.key === 'N') addScene({ afterId: scene?.id });
      if (e.key === '?') setHelpOpen(true);
      if (e.key === 'Escape') { setMenu(''); setGenDialog(null); setHelpOpen(false); setSceneMenu(''); setDirectorOpen(false); setBlocks((cur) => cur.slice(1)); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------------------------------------------------------- scene ops */

  async function refreshProject(focusId) {
    const isCurrent = guardRef.current.capture();
    const fresh = await getProject(project.id);
    if (!isCurrent()) return;
    applyProject(fresh);
    if (focusId) setSelectedId(focusId);
  }

  async function addScene({ afterId, duplicateOf } = {}) {
    if (sceneBusy || !project) return;
    const isCurrent = guardRef.current.capture();
    setSceneMenu('');
    await flush();
    if (!isCurrent()) return;
    if (demoModeEnabled) {
      const source = duplicateOf ? scenes.find((s) => s.id === duplicateOf) : null;
      const id = `demo-scene-${Date.now()}`;
      const fresh = source
        ? { ...source, id, title: `${source.title} (copy)`, status: 'draft', versions: [], output_url: '', thumbnail_url: '', continuity_locked: false }
        : { id, title: `Scene ${scenes.length + 1}`, purpose: '', prompt: '', shot_direction: '', duration_seconds: 8, continuity_locked: false, status: 'draft', versions: [], output_url: '', thumbnail_url: '' };
      const at = afterId ? scenes.findIndex((s) => s.id === afterId) + 1 : scenes.length;
      const next = [...scenes.slice(0, at), fresh, ...scenes.slice(at)].map((s, i) => ({ ...s, position: i + 1 }));
      setScenes(next); selectScene(id);
      setToast(source ? 'Scene duplicated.' : 'New scene added. Describe the shot, or ask the Director.');
      return;
    }
    setSceneBusy(true);
    try {
      const created = await createScene(project.id, { after_scene_id: afterId || undefined, duplicate_of: duplicateOf || undefined });
      if (!isCurrent()) return;
      await refreshProject(created.scene?.id);
      if (!isCurrent()) return;
      setToast(duplicateOf ? 'Scene duplicated.' : 'New scene added. Describe the shot, or ask the Director.');
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'The scene could not be added.');
    } finally {
      if (isCurrent()) setSceneBusy(false);
    }
  }

  async function moveScene(id, toIndex) {
    const from = scenes.findIndex((s) => s.id === id);
    if (from < 0) return;
    const target = Math.max(0, Math.min(scenes.length - 1, toIndex));
    if (target === from) return;
    const isCurrent = guardRef.current.capture();
    const next = scenes.slice();
    const [moved] = next.splice(from, 1);
    next.splice(target, 0, moved);
    const renumbered = next.map((s, i) => ({ ...s, position: i + 1 }));
    const previous = scenes;
    setScenes(renumbered);
    setSceneMenu('');
    if (demoModeEnabled) return;
    try {
      await flush();
      if (!isCurrent()) return;
      await reorderScenes(project.id, renumbered.map((s) => s.id));
      if (isCurrent()) setSavedAt(new Date());
    } catch (error) {
      if (!isCurrent()) return;
      setScenes(previous);
      setToast(error.message || 'The new order could not be saved.');
    }
  }

  // Deletes the whole project for good, then opens the next one (or the
  // dashboard when it was the last). Unsaved edits are dropped, not saved.
  async function removeProject() {
    if (!project?.id || readOnly || demoModeEnabled || projectDelete?.busy) return;
    const id = project.id;
    setProjectDelete({ busy: true });
    try {
      await deleteProject(id);
      window.clearTimeout(saveTimer.current);
      dirty.current.clear();
      projectDirty.current = null;
      clearJournal(id);
      try { window.localStorage.removeItem(`cinex-watched-cut:${id}`); } catch { /* storage blocked */ }
      const rest = projects.filter((p) => p.id !== id);
      setProjects(rest);
      setProjectDelete(null);
      router.replace(rest[0] ? `/studio?project=${encodeURIComponent(rest[0].id)}` : '/dashboard');
    } catch (error) {
      setProjectDelete(null);
      setToast(error.message || 'The project could not be deleted. Please try again.');
    }
  }

  async function removeScene(id, confirmTakes = false) {
    setSceneMenu('');
    const target = scenes.find((s) => s.id === id);
    if (!target) return;
    if (scenes.length <= 1) { setToast('A project needs at least one scene.'); return; }
    if (!confirmTakes && !deleteDialog) { setDeleteDialog({ id, title: target.title, takes: target.versions?.filter((v) => v.status === 'completed').length || 0 }); return; }
    const isCurrent = guardRef.current.capture();
    setDeleteDialog(null);
    const idx = scenes.findIndex((s) => s.id === id);
    const neighbour = scenes[idx + 1] || scenes[idx - 1];
    if (demoModeEnabled) {
      setScenes(scenes.filter((s) => s.id !== id).map((s, i) => ({ ...s, position: i + 1 })));
      selectScene(neighbour.id); setToast(`${target.title} deleted.`);
      return;
    }
    setSceneBusy(true);
    try {
      await flush();
      if (!isCurrent()) return;
      dirty.current.delete(id);
      await deleteScene(id, { confirmTakes: true });
      if (!isCurrent()) return;
      await refreshProject(neighbour.id);
      if (!isCurrent()) return;
      setToast(`${target.title} deleted.`);
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'The scene could not be deleted.');
    } finally {
      if (isCurrent()) setSceneBusy(false);
    }
  }

  function onDragStart(e, id) {
    if (scenes.some((s) => s.start_ms !== null)) { e.preventDefault(); setToast('These scenes follow your song. Rebuild them from Song Sync to change the order.'); return; }
    setDragId(id);
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', id); } catch { /* Safari */ }
  }
  function onDragOver(e, i) { if (!dragId) return; e.preventDefault(); setDropIndex(i); }
  function onDrop(e, i) {
    e.preventDefault();
    if (dragId) moveScene(dragId, i);
    setDragId(''); setDropIndex(-1);
  }
  function onDragEnd() { setDragId(''); setDropIndex(-1); }

  function applyDirector(text, mode) {
    if (!scene) return;
    const next = mode === 'append' && scene.prompt ? `${scene.prompt.trim()}\n\n${text}` : text;
    patchScene(scene.id, { prompt: next.slice(0, 5000) });
    setToast('Director\'s draft applied. Autosaving.');
  }

  /* ---------------------------------------------------------- generation */

  const scenePrompt = (s, c) => buildProviderPrompt({ prompt: s.prompt || s.purpose || s.title, controls: c, style: [styleName, vi.style_notes].filter(Boolean).join(', '), sung: Boolean(s.lip_sync), signText: vi.sign_text || '', episode: project?.lane !== 'music_video' });

  /** Step 1: the scene's still (first frame), approved before any video is paid for. */
  function stillPayload(s) {
    const c = parseShotDirection(s.shot_direction);
    return {
      model: 'still',
      operation: 'keyframe',
      project_id: project.id,
      scene_id: s.id,
      resolution: c.resolution,
      input: { prompt: scenePrompt(s, c), aspect_ratio: aspect, resolution: c.resolution },
    };
  }

  function payloadFor(s, { twoStep = false } = {}) {
    const c = parseShotDirection(s.shot_direction);
    // Approved stills are animated; sung scenes then run as one performance
    // whose length the server takes from the song, so no client cap applies.
    const fromStill = Boolean(s.keyframe_approved);
    const raw = Math.ceil(Number(s.duration_seconds || 5));
    const duration = fromStill && s.lip_sync && !twoStep ? raw : Math.min(raw, Number(videoOption?.max_duration_seconds || 10));
    return {
      model: videoOption.model,
      operation: 'video',
      project_id: project.id,
      scene_id: s.id,
      duration_seconds: duration,
      resolution: c.resolution,
      ...(fromStill ? { use_keyframe: true } : {}),
      ...(fromStill && twoStep ? { engine: 'two_step' } : {}),
      input: {
        prompt: scenePrompt(s, c),
        aspect_ratio: aspect,
        duration,
        resolution: c.resolution,
      },
    };
  }

  function lipSyncPayload(s, sourceVersionId = null) {
    return {
      model: lipSyncOption.model,
      operation: 'lip_sync',
      project_id: project.id,
      scene_id: s.id,
      source_version_id: sourceVersionId,
      duration_seconds: Math.ceil(Number(s.duration_seconds) || 1),
      input: {},
    };
  }

  // Lip sync is part of making a sung scene now (one step, no mouth repaint).
  const needsLipSync = () => false;

  /**
   * Credits for one scene. Without an approved still: the still (step 1).
   * With one: the animation (step 2), plus a separate lip sync only for sung
   * scenes too short for a one-step performance.
   */
  async function quoteScene(s) {
    if (!s.keyframe_approved) {
      const q = await quoteGeneration(stillPayload(s));
      // The most a still can cost: itself plus the sign-lettering fix, which
      // is only charged when it is needed.
      const fix = Number(q.lettering_fix_credits) || 0;
      const most = Number(q.credits_required) + fix;
      // What making it move right after will cost, for "make everything".
      let then = null;
      try {
        // Priced as it will run: from the approved picture (sung scenes sing).
        const v = await quoteGeneration(payloadFor({ ...s, keyframe_approved: true }));
        const perform = v.engine === 'perform';
        let lip = 0;
        if (!perform && needsLipSync(s)) lip = Number((await quoteGeneration(lipSyncPayload(s))).credits_required) || 0;
        then = { video: Number(v.credits_required), lip, total: Number(v.credits_required) + lip };
      } catch { then = null; }
      return { step: 'still', still: most, fix, video: 0, lip: 0, total: most, then, list: Number(q.list_credits || q.credits_required) + fix, plan: q.plan_code || null, match: Boolean(q.matches_characters) };
    }
    const q = await quoteGeneration(payloadFor(s));
    const video = Number(q.credits_required);
    const perform = q.engine === 'perform';
    const dance = q.engine === 'motion' || q.engine === 'beat_dance';
    let lip = 0; let lipList = 0;
    if (!perform && needsLipSync(s)) {
      const l = await quoteGeneration(lipSyncPayload(s));
      lip = Number(l.credits_required); lipList = Number(l.list_credits || l.credits_required);
    }
    return { step: 'animate', still: 0, video, lip, perform, dance, total: video + lip, list: Number(q.list_credits || video) + lipList, plan: q.plan_code || null };
  }

  function fullPlan(quotes) {
    // Scenes already being made (here or on another device) are not offered or charged again.
    const made = (id) => { const x = scenesRef.current.find((y) => y.id === id); return Boolean((x?.output_url && !x.output_is_image && !x.still_pending) || x?.status === 'generating'); };
    const list = quotes.filter(([id, q]) => !made(id) && (q.step === 'animate' || q.then));
    if (!list.length) return null;
    const parts = Object.fromEntries(list.map(([id, q]) => [id, q.step === 'still'
      ? { still: q.still, video: q.then.video, lip: q.then.lip }
      : { video: q.video, lip: q.lip }]));
    return {
      ids: list.map(([id]) => id),
      parts,
      total: Object.values(parts).reduce((t, p) => t + (p.still || 0) + (p.video || 0) + (p.lip || 0), 0),
      pictures: list.filter(([, q]) => q.step === 'still').length,
      lipCount: Object.values(parts).filter((p) => p.lip > 0).length,
    };
  }

  /** Queue a blocked scene so the user sees why and can accept a safe alternative. */
  function addBlock(s, data) {
    const block = data?.block || {};
    setBlocks((cur) => (cur.some((b) => b.sceneId === s.id) ? cur : [...cur, {
      sceneId: s.id, title: s.title, message: data?.error || 'This scene breaks our content policy.',
      stage: block.stage || 'request', target: block.target || 'prompt', severe: Boolean(block.severe),
      reasons: block.reasons || [], alternative: block.alternative || null,
    }]));
  }
  const activeBlock = blocks[0] || null;
  useEffect(() => { setBlockDraft(activeBlock?.alternative?.text || ''); }, [activeBlock?.sceneId, activeBlock?.alternative?.text]);
  const closeBlock = () => setBlocks((cur) => cur.slice(1));

  /** Accept the alternative: replace the scene description, then continue to the price check. */
  async function acceptAlternative() {
    const b = activeBlock;
    const text = blockDraft.trim();
    if (!b || !text) return;
    patchScene(b.sceneId, { prompt: text.slice(0, 5000) });
    setSelectedId(b.sceneId);
    closeBlock();
    setContinueScene({ id: b.sceneId, prompt: text.slice(0, 5000) });
  }
  function editBlocked() {
    const b = activeBlock;
    if (!b) return;
    setSelectedId(b.sceneId);
    setTab('inspector');
    closeBlock();
    setToast(b.target === 'photo' ? 'Choose a different photo for this person in Faces, then make the still again.' : 'Change the description for this scene, then make the picture again.');
  }

  async function runStill(s, maxCredits, { idempotencyKey } = {}) {
    const r = await startGeneration({ ...stillPayload(s), confirmed_max_credits: maxCredits, ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}) });
    if (r?.keyframe_url) {
      // The server may have swapped a real actor for an original character;
      // the scene keeps the new description so its video matches.
      setScenes((cur) => cur.map((x) => (x.id === s.id ? { ...x, ...(r.prompt ? { prompt: r.prompt } : {}), keyframe_url: r.keyframe_url, keyframe_approved: false, keyframe_at: new Date().toISOString(), still_pending: true, thumbnail_url: r.keyframe_url, status: 'needs_review' } : x)));
    }
    if (r?.notices?.length) setToast(r.notices.join(' '));
    return r;
  }

  async function approveStill(ids, approved = true) {
    const list = Array.isArray(ids) ? ids : [ids];
    try {
      await flush();
      await Promise.all(list.map((id) => updateScene(id, { keyframe_approved: approved })));
      setScenes((cur) => cur.map((x) => (list.includes(x.id) ? { ...x, keyframe_approved: approved } : x)));
      setToast(approved
        ? `${list.length === 1 ? 'Picture' : `${list.length} pictures`} approved. Next: make it move.`
        : 'Picture unapproved.');
    } catch (error) {
      setToast(error.message || 'The picture could not be approved.');
      return false;
    }
    return true;
  }

  async function approveAndAnimate(id) {
    if (await approveStill(id)) setOpenAfter({ id, approved: true });
  }

  /** Start over on a scene: a new picture first, then its new video. */
  async function remakePicture(id) {
    const target = scenesRef.current.find((x) => x.id === id);
    if (!target) return;
    if (!target.keyframe_approved) { setOpenAfter({ id, approved: false }); return; }
    if (await approveStill(id, false)) setOpenAfter({ id, approved: false });
  }

  async function runLipSync(s, sourceVersionId, maxCredits, { idempotencyKey } = {}) {
    const job = await startGeneration({ ...lipSyncPayload(s, sourceVersionId), confirmed_max_credits: maxCredits, ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}) });
    return waitForJob(job.request_id);
  }

  async function openLipSync() {
    const source = baseTake(scene);
    if (!scene || !source || !lipSyncOption) return;
    const isCurrent = guardRef.current.capture();
    setGenState('quoting');
    try {
      const q = await quoteGeneration(lipSyncPayload(scene, source.id));
      if (isCurrent()) setLipDialog({ sceneId: scene.id, sourceId: source.id, version: source.version, credits: Number(q.credits_required) });
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'The lip sync price could not be calculated.');
    } finally {
      if (isCurrent()) setGenState('idle');
    }
  }

  async function confirmLipSync() {
    if (genLock.current || !lipDialog) return;
    const dialog = lipDialog;
    const target = scenes.find((x) => x.id === dialog.sceneId);
    if (!target) { setLipDialog(null); return; }
    if (credits !== null && dialog.credits > credits) { setToast(`You need ${dialog.credits} credits and have ${credits}. Add credits from Account and billing.`); return; }
    genLock.current = true;
    const isCurrent = guardRef.current.capture();
    setLipDialog(null); setGenState('running'); setGenStartedAt(Date.now());
    setScenes((cur) => cur.map((x) => (x.id === target.id ? { ...x, status: 'generating' } : x)));
    setToast(`Lip syncing ${target.title} to the vocal...`);
    try {
      const result = await runLipSync(target, dialog.sourceId, dialog.credits);
      const [synced, account] = await Promise.all([getProject(project.id), getAccount()]);
      const fresh = result.status === 'completed' ? await adoptNewTakes([target.id], synced) : synced;
      if (!isCurrent()) return;
      applyProject(fresh);
      setCredits(Number(account.credits ?? 0));
      if (result.status === 'completed') { setCelebrate(target.id); setToast('Lip sync ready. The new take follows the vocal exactly.'); }
      else setToast('Lip sync failed. Your credits were returned.');
    } catch (error) {
      if (isCurrent()) setToast(error.status === 402 ? 'Not enough credits. Open Account and billing to add more.' : error.message || 'Lip sync could not be started.');
    } finally {
      genLock.current = false;
      if (isCurrent()) setGenState('idle');
    }
  }

  useEffect(() => {
    if (!continueScene || genDialog || blocks.length) return;
    if (scene?.id === continueScene.id && scene.prompt === continueScene.prompt) {
      setContinueScene(null);
      openGenerate();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [continueScene, scene?.id, scene?.prompt, genDialog, blocks.length]);

  useEffect(() => {
    if (!openAfter || genDialog || genState === 'running') return;
    if (scene?.id !== openAfter.id) { setOpenAfter(null); return; }
    if (Boolean(scene.keyframe_approved) === openAfter.approved) {
      setOpenAfter(null);
      openGenerate();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAfter, scene?.id, scene?.keyframe_approved, genDialog]);

  /**
   * Redo, always the creator's choice and always priced up front: this scene
   * gets a new picture and video, and in an episode the scene after it gets a
   * new video too when it starts where this one ends (so they still join).
   * `whole`: every scene of the episode again. One price, one confirmation.
   */
  async function openRedo(targetId, { whole = false } = {}) {
    if (genLock.current || demoModeEnabled) { if (demoModeEnabled) setToast('Demo mode: redo needs real generated scenes.'); return; }
    const at = scenes.findIndex((x) => x.id === targetId);
    if (!whole && at < 0) return;
    const isCurrent = guardRef.current.capture();
    await flush();
    if (!isCurrent()) return;
    const episode = project?.lane !== 'music_video';
    const next = scenes[at + 1];
    const follows = !whole && episode && next && flowsOn(next.shot_direction) && madeVideo(next);
    const repaint = whole ? scenes.map((x) => x.id) : [targetId];
    const ids = whole ? repaint : follows ? [targetId, next.id] : [targetId];
    setGenState('quoting');
    try {
      const parts = {};
      const lines = [];
      for (const id of ids) {
        const s = scenes.find((x) => x.id === id);
        if (repaint.includes(id)) {
          const q = await quoteScene({ ...s, keyframe_approved: false });
          const then = q.then || { video: 0, lip: 0, total: 0 };
          parts[id] = { still: q.still, video: then.video, lip: then.lip };
          lines.push({ id, title: s.title, n: scenes.indexOf(s) + 1, what: q.still ? 'new picture and video' : 'new video', credits: q.still + then.total });
        } else {
          const q = await quoteScene({ ...s, keyframe_approved: true });
          parts[id] = { video: q.video, lip: q.lip };
          lines.push({ id, title: s.title, n: scenes.indexOf(s) + 1, what: 'new video, so it still starts where the redone scene ends', credits: q.total });
        }
      }
      if (!isCurrent()) return;
      const total = Object.values(parts).reduce((t, p) => t + (p.still || 0) + (p.video || 0) + (p.lip || 0), 0);
      setRedoDialog({ whole, ids, repaint, parts, lines, total, title: whole ? 'Redo the whole episode?' : `Redo scene ${at + 1}?` });
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'The redo price could not be calculated.');
    } finally {
      if (isCurrent()) setGenState('idle');
    }
  }

  async function confirmRedo() {
    const d = redoDialog;
    if (!d || genLock.current) return;
    if (credits !== null && d.total > credits) { setToast(`You need ${d.total} credits and have ${credits}. Add credits from Account and billing.`); return; }
    setRedoDialog(null);
    const run = newRun({ projectId: project.id, step: 'full', ids: d.ids, parts: d.parts, repaint: d.repaint });
    saveRun(run);
    await runBatch(run);
  }

  async function openGenerate() {
    if (!scene || !videoOption) { setToast('No video model is available right now.'); return; }
    if (!scene.prompt?.trim()) {
      setToast('Describe this scene first, or let the Director write it for you.');
      setDirectorOpen(true);
      return;
    }
    const isCurrent = guardRef.current.capture();
    const quotedSceneId = scene.id;
    await flush();
    if (!isCurrent()) return;
    if (demoModeEnabled) { setGenDialog({ scope: 'scene', step: 'still', byScene: { [scene.id]: 8 }, total: 8, all: { total: 8 * scenes.length, ids: scenes.map((x) => x.id), list: 8 * scenes.length } }); return; }
    setGenState('quoting');
    try {
      const quotes = await Promise.all(scenes.map(async (s) => [s.id, await quoteScene(s)]));
      if (!isCurrent() || selectedIdRef.current !== quotedSceneId) return;
      const parts = Object.fromEntries(quotes);
      const byScene = Object.fromEntries(quotes.map(([id, q]) => [id, q.total]));
      const step = parts[scene.id].step;
      // "All" covers every scene at the same step as this one.
      const same = quotes.filter(([, q]) => q.step === step);
      setGenDialog({
        // Episodes (Simple view): "Make my episode", one price for every
        // scene not made yet, is the default choice.
        scope: project?.lane !== 'music_video' && !advanced && !readReviewEach() && (fullPlan(quotes)?.ids.length || 0) > 1 ? 'all' : 'scene',
        step, byScene, parts, total: byScene[scene.id],
        plan: parts[scene.id].plan,
        all: {
          ids: same.map(([id]) => id),
          total: same.reduce((t, [, q]) => t + q.total, 0),
          list: same.reduce((t, [, q]) => t + q.list, 0),
          lip: same.reduce((t, [, q]) => t + q.lip, 0),
          synced: same.filter(([, q]) => q.lip > 0).length,
          performed: same.filter(([, q]) => q.perform).length,
          danced: same.filter(([, q]) => q.dance).length,
        },
        waiting: step === 'animate' ? quotes.filter(([, q]) => q.step === 'still').length : 0,
        // Pictures then video in one go, unless the creator wants to check
        // each picture first (their saved choice).
        autoMove: !readReviewEach(),
        // "Make everything": every scene without a finished video, picture
        // and video in one go. Scenes already made are never remade here.
        full: fullPlan(quotes),
      });
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'The generation price could not be calculated.');
    } finally {
      if (isCurrent()) setGenState('idle');
    }
  }

  /**
   * The singing model stayed busy after automatic retries (credits were
   * returned). Offer the two-step path (clip from the still, then lip sync)
   * at its own quoted price; nothing is charged until the user confirms.
   */
  async function offerFallback(list, isCurrent) {
    const maxSec = Number(videoOption?.max_duration_seconds || 10);
    // Sung scenes never fall back to a plain clip plus a mouth repaint: they
    // wait for the singing model instead.
    const eligible = list.filter((s) => Number(s.duration_seconds) <= maxSec && !s.lip_sync);
    const skipped = list.length - eligible.length;
    if (!eligible.length) {
      setToast('The singing model is busy right now. Your credits were returned. Try again in a few minutes.');
      return;
    }
    try {
      const quotes = await Promise.all(eligible.map(async (s) => {
        const [v, l] = await Promise.all([
          quoteGeneration(payloadFor(s, { twoStep: true })),
          needsLipSync(s) ? quoteGeneration(lipSyncPayload(s)) : Promise.resolve({ credits_required: 0, list_credits: 0 }),
        ]);
        const video = Number(v.credits_required); const lip = Number(l.credits_required);
        return [s.id, { step: 'fallback', still: 0, video, lip, total: video + lip, list: Number(v.list_credits || video) + Number(l.list_credits || lip), plan: v.plan_code || null }];
      }));
      if (!isCurrent()) return;
      const parts = Object.fromEntries(quotes);
      const byScene = Object.fromEntries(quotes.map(([id, q]) => [id, q.total]));
      setGenDialog({
        scope: 'all', step: 'fallback', byScene, parts, total: byScene[eligible[0].id], plan: quotes[0][1].plan,
        all: {
          ids: eligible.map((s) => s.id),
          total: quotes.reduce((t, [, q]) => t + q.total, 0),
          list: quotes.reduce((t, [, q]) => t + q.list, 0),
          lip: quotes.reduce((t, [, q]) => t + q.lip, 0),
          synced: quotes.filter(([, q]) => q.lip > 0).length,
          performed: 0,
        },
        waiting: 0,
        skipped,
      });
      setToast('The singing model is busy. Your credits were returned. You can use the two-step method instead.');
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'The singing model is busy. Your credits were returned. Try again in a few minutes.');
    }
  }

  async function confirmGenerate() {
    if (genLock.current || !genDialog) return;
    // Automatic (default): pictures are approved and moved without more clicks.
    const fullAll = genDialog.autoMove && genDialog.scope === 'all' && genDialog.full && genDialog.step !== 'fallback';
    const fullOne = genDialog.autoMove && genDialog.scope === 'scene' && genDialog.step === 'still' && genDialog.parts?.[scene?.id]?.then;
    const full = Boolean(fullAll || fullOne);
    const targets = fullAll ? scenes.filter((x) => genDialog.full.ids.includes(x.id)) : genDialog.scope === 'all' ? scenes.filter((x) => genDialog.all.ids.includes(x.id)) : [scene];
    const needed = fullAll ? genDialog.full.total
      : fullOne ? genDialog.total + genDialog.parts[scene.id].then.total
      : genDialog.scope === 'all' ? genDialog.all.total : genDialog.total;
    if (credits !== null && needed > credits) { setToast(`You need ${needed} credits and have ${credits}. Add credits from Account and billing.`); return; }
    if (demoModeEnabled) {
      const ids = targets.map((t) => t.id);
      const isCurrent = guardRef.current.capture();
      setGenDialog(null); setGenState('running'); setGenStartedAt(Date.now());
      setScenes((cur) => cur.map((x) => (ids.includes(x.id) ? { ...x, status: 'generating' } : x)));
      window.setTimeout(() => {
        if (!isCurrent()) return;
        setScenes((cur) => cur.map((x) => (ids.includes(x.id) ? { ...x, status: 'needs_review' } : x)));
        setGenState('idle'); setCelebrate(ids[ids.length - 1]);
        setToast('Demo mode: generation simulated. Nothing was spent.');
      }, 4200);
      return;
    }
    const dialog = genDialog;
    setGenDialog(null);
    // The run is saved on this device before anything is spent, so a refresh
    // or a closed tab picks it up where it stopped (see resumeRun).
    const run = newRun({
      projectId: project.id,
      step: full ? 'full' : dialog.step,
      ids: targets.map((t) => t.id),
      parts: fullAll ? dialog.full.parts : Object.fromEntries(targets.map((t) => [t.id, dialog.step === 'still'
        ? { still: dialog.parts?.[t.id]?.still ?? dialog.byScene[t.id], ...(full ? { video: dialog.parts?.[t.id]?.then?.video || 0, lip: dialog.parts?.[t.id]?.then?.lip || 0 } : {}) }
        : dialog.parts?.[t.id] || { video: dialog.byScene[t.id], lip: 0 }])),
    });
    saveRun(run);
    await runBatch(run);
  }

  /**
   * Works through a saved run one scene at a time. Every paid call reuses the
   * run's own idempotency key for that scene, so resuming after a refresh
   * returns the job already started instead of paying twice.
   */
  async function runBatch(run, { resumed = false } = {}) {
    if (genLock.current) return;
    genLock.current = true;
    const isCurrent = guardRef.current.capture();
    setGenState('running');
    setGenStartedAt(Date.now());
    let failed = 0;
    let elsewhere = 0; // scenes another device is already making
    let blocked = 0;
    let made = 0;
    let lastDone = '';
    const doneIds = [];
    const busy = [];
    const still = run.step === 'still';
    const full = run.step === 'full';
    const list = () => run.ids.filter((id) => !run.done.includes(id));
    const track = (s, estimateMs) => setRunProgress({ kind: still ? 'still' : full ? 'full' : 'video', total: run.ids.length, done: run.done.length, startedAt: run.progressStartedAt || Date.parse(run.startedAt), itemStartedAt: Date.now(), estimateMs, title: s?.title || '', resumed });
    const finishItem = (id) => { run.done = [...run.done, id]; run.current = null; saveRun(run); };
    if (!run.progressStartedAt) run.progressStartedAt = Date.now();
    if (resumed) setToast(`Picking up where you left off: ${run.done.length} of ${run.ids.length} done.`);
    if (still) {
      try {
        for (const id of list()) {
          const s = scenesRef.current.find((x) => x.id === id);
          if (!s) { finishItem(id); continue; }
          track(s, STILL_ESTIMATE_MS);
          run.current = { id, at: run.current?.id === id ? run.current.at : new Date().toISOString() };
          saveRun(run);
          setScenes((cur) => cur.map((x) => (x.id === s.id ? { ...x, status: 'generating' } : x)));
          setToast(`Making the still for ${s.title}...`);
          try {
            await runStill(s, run.parts[id]?.still, { idempotencyKey: runKey(run, id, 'still') });
            made += 1; lastDone = s.id;
          } catch (error) {
            setScenes((cur) => cur.map((x) => (x.id === s.id ? { ...x, status: 'draft' } : x)));
            // Already made before the refresh: count it as done.
            if (error.status === 409 && /already made/i.test(error.message || '')) { made += 1; lastDone = s.id; }
            else if (error.data?.code === 'scene_busy') elsewhere += 1;
            else if (error.data?.blocked) { blocked += 1; addBlock(s, error.data); }
            else {
              failed += 1;
              if (error.status === 402) throw error;
              if (run.ids.length === 1) throw error;
            }
          }
          if (!isCurrent()) return;
          finishItem(id);
        }
        clearRun(run.projectId);
        const [fresh, account] = await Promise.all([getProject(run.projectId), getAccount()]);
        if (!isCurrent()) return;
        if (resumed) applyProject(fresh);
        setCredits(Number(account.credits ?? 0));
        if (lastDone) setSelectedId(lastDone);
        setToast(runSummary({ kind: 'still', made, blocked, failed, elsewhere }));
      } catch (error) {
        if (isCurrent()) {
          clearRun(run.projectId);
          setToast(error.status === 402 ? 'Not enough credits. Open Account and billing to add more.' : error.message || 'The still could not be made.');
        }
      } finally {
        genLock.current = false;
        if (isCurrent()) { setGenState('idle'); setRunProgress(null); }
      }
      return;
    }
    try {
      for (const id of list()) {
        const s = scenesRef.current.find((x) => x.id === id);
        if (!s) { finishItem(id); continue; }
        const part = run.parts[id] || { video: 0, lip: 0 };
        const needsPicture = run.step === 'full' && (!s.keyframe_approved || (run.repaint || []).includes(id));
        track(s, VIDEO_ESTIMATE_MS + (part.lip > 0 ? LIP_SYNC_ESTIMATE_MS : 0) + (needsPicture ? STILL_ESTIMATE_MS : 0));
        let phase = run.current?.id === id ? run.current.phase : needsPicture ? 'still' : 'video';
        if (phase === 'still') {
          // "Make everything": the picture first, approved automatically,
          // then straight on to the video.
          run.current = { id, phase: 'still', at: run.current?.id === id ? run.current.at : new Date().toISOString() };
          saveRun(run);
          setScenes((cur) => cur.map((x) => (x.id === s.id ? { ...x, status: 'generating' } : x)));
          setToast(`Making the picture for ${s.title}...`);
          let pictured = false;
          try {
            await runStill(s, part.still, { idempotencyKey: runKey(run, id, 'still') });
            pictured = true;
          } catch (error) {
            if (error.status === 409 && /already made/i.test(error.message || '')) pictured = true;
            else if (error.data?.code === 'scene_busy') { elsewhere += 1; setScenes((cur) => cur.map((x) => (x.id === s.id ? { ...x, status: 'draft' } : x))); finishItem(id); continue; }
            else if (error.data?.blocked) { blocked += 1; addBlock(s, error.data); }
            else if (error.status === 402) throw error;
            else failed += 1;
          }
          if (!isCurrent()) return;
          if (!pictured) { setScenes((cur) => cur.map((x) => (x.id === s.id ? { ...x, status: 'draft' } : x))); finishItem(id); continue; }
          await updateScene(id, { keyframe_approved: true });
          setScenes((cur) => cur.map((x) => (x.id === id ? { ...x, keyframe_approved: true } : x)));
          phase = 'video';
          run.current = { ...run.current, phase };
          saveRun(run);
        }
        run.current = { ...(run.current?.id === id ? run.current : {}), id, phase, at: run.current?.id === id ? run.current.at : new Date().toISOString(), scene_version: run.current?.id === id ? run.current.scene_version : null };
        saveRun(run);
        setScenes((cur) => cur.map((x) => (x.id === s.id ? { ...x, status: 'generating' } : x)));
        let result = { status: 'completed' };
        if (phase === 'video') {
          setToast(`Generating ${s.title}...`);
          let job;
          try {
            // The picture is approved by now (s was read before it was made): sung
            // scenes must go to the singing model, not plain image-to-video.
            job = await startGeneration({ ...payloadFor({ ...s, keyframe_approved: true }, { twoStep: run.step === 'fallback' }), confirmed_max_credits: part.video, idempotency_key: runKey(run, id, 'video') });
            if (job?.notices?.length) setToast(job.notices.join(' '));
          } catch (error) {
            // Already being made on another device: follow it, don't pay twice.
            if (error.data?.code === 'scene_busy') { elsewhere += 1; finishItem(id); continue; }
            if (!error.data?.blocked) throw error;
            blocked += 1; addBlock(s, error.data);
            setScenes((cur) => cur.map((x) => (x.id === s.id ? { ...x, status: 'draft' } : x)));
            finishItem(id);
            continue;
          }
          run.current = { ...run.current, request_id: job.request_id, scene_version: job.scene_version };
          saveRun(run);
          result = await waitForJob(job.request_id);
          if (!isCurrent()) return;
          if (result.status === 'completed' && part.lip > 0) { run.current = { ...run.current, phase: 'lip' }; saveRun(run); }
        }
        // Sung scenes: lip sync the new take to its exact slice of the song.
        if (result.status === 'completed' && part.lip > 0) {
          setToast(`Lip syncing ${s.title} to the vocal...`);
          const fresh = await getProject(run.projectId);
          const raw = (fresh.scenes || []).find((x) => x.id === s.id);
          const versions = (raw?.versions || []).filter((v) => v.status === 'completed' && v.output_url);
          const source = versions.find((v) => Number(v.version) === Number(run.current?.scene_version) && v.kind !== 'lip_sync')
            || (run.current?.scene_version ? null : versions.find((v) => v.kind !== 'lip_sync' && Date.parse(v.created_at || 0) >= Date.parse(run.current?.at || 0)));
          result = source ? await runLipSync(s, source.id, part.lip, { idempotencyKey: runKey(run, id, 'lip') }) : { status: 'failed' };
          if (!isCurrent()) return;
        }
        if (result.busy && run.step !== 'fallback') busy.push(s);
        else if (result.status !== 'completed') { if (result.blocked) { blocked += 1; addBlock(s, result); } else failed += 1; }
        else { lastDone = s.id; made += 1; doneIds.push(s.id); }
        finishItem(id);
      }
      clearRun(run.projectId);
      const [madeProject, account] = await Promise.all([getProject(run.projectId), getAccount()]);
      const fresh = await adoptNewTakes(doneIds, madeProject);
      if (!isCurrent()) return;
      applyProject(fresh);
      setCredits(Number(account.credits ?? 0));
      if (lastDone) { setSelectedId(lastDone); setCelebrate(lastDone); }
      if (busy.length) { await offerFallback(busy, isCurrent); return; }
      setToast(runSummary({ kind: 'take', made, blocked, failed, elsewhere }));
    } catch (error) {
      if (!isCurrent()) return;
      clearRun(run.projectId);
      setToast(error.status === 402 ? 'Not enough credits. Open Account and billing to add more.' : error.message || 'Generation could not be started.');
      try {
        const fresh = await getProject(run.projectId);
        if (isCurrent()) applyProject(fresh);
      } catch { /* keep local state */ }
    } finally {
      genLock.current = false;
      if (isCurrent()) { setGenState('idle'); setRunProgress(null); }
    }
  }

  async function checkReadiness() {
    if (!videoOption || !scenes.length) return;
    const isCurrent = guardRef.current.capture();
    await flush();
    if (!isCurrent()) return;
    if (demoModeEnabled) { setReadiness({ ready: true, totalCredits: 8 * scenes.length, balance: credits, problems: [] }); return; }
    setGenState('checking');
    try {
      const reports = await Promise.all(scenes.map((s) => preflightGeneration(payloadFor(s))));
      if (isCurrent()) setReadiness(summarizeProjectReadiness(reports));
    } catch (error) {
      if (isCurrent()) setReadiness({ ready: false, totalCredits: null, balance: credits, problems: [error.message || 'Readiness could not be checked.'] });
    } finally {
      if (isCurrent()) setGenState('idle');
    }
  }

  /* ------------------------------------------------ finished video */
  /** Re-reads the project's Final cut (fresh 15-minute links). */
  async function refreshFinalCut() {
    if (!project?.id || demoModeEnabled) return null;
    try {
      const fresh = await getProject(project.id);
      const fc = fresh?.project?.final_cut || null;
      setProject((p) => (p && p.id === fresh?.project?.id ? { ...p, final_cut: fc, lock: fresh.project.lock || p.lock || null } : p));
      return fc;
    } catch {
      return null;
    }
  }

  /** Animated lyrics: saved on the project, so every device and download agree. */
  async function chooseLyricStyle(lyricStyle) {
    const isCurrent = guardRef.current.capture();
    const before = project.visual_identity?.lyric_style || 'off';
    const show = (v) => setProject((p) => (p ? { ...p, visual_identity: { ...p.visual_identity, lyric_style: v } } : p));
    show(lyricStyle);
    try {
      await updateProject(project.id, { visual_identity: { lyric_style: lyricStyle } });
      if (isCurrent()) await refreshFinalCut(); // the saved video may now be out of date
    } catch (error) {
      if (!isCurrent()) return;
      show(before);
      setToast(error.message || 'The lyric style could not be saved. Please try again.');
    }
  }
  const lyricPicker = project?.lyric_video?.available
    ? <LyricStyle value={project.visual_identity?.lyric_style} timed={project.lyric_video.timed} disabled={readOnly} onChange={chooseLyricStyle} />
    : null;

  const openExport = () => openExportFor(null);
  /** Download one episode scene on its own (free with watermark, paid without). */
  const openSceneExport = (s) => openExportFor({ id: s.id, label: `Scene ${scenes.findIndex((x) => x.id === s.id) + 1}` });

  async function openExportFor(single) {
    if (demoModeEnabled) {
      setExportState({ open: true, phase: 'choose', progress: 0, demo: true, scene: single });
      return;
    }
    const isCurrent = guardRef.current.capture();
    await flush();
    if (!isCurrent()) return;
    preloadGoogleDrive();
    const connected = { drive: googleDriveConnected(), dropbox: dropboxConnected() };
    setCloud({ ...connected, busy: '' });
    setDestinations((d) => ({ device: d.device, drive: d.drive && connected.drive, dropbox: d.dropbox && connected.dropbox }));
    setExportState({ open: true, phase: 'quoting', progress: 0, error: '', scene: single });
    if (!single) refreshFinalCut();
    try {
      // The free watermarked cut never depends on the paid quote: if the
      // no-watermark price can't be checked, only that option is unavailable.
      const [freeQ, cleanQ] = await Promise.allSettled([quoteFinishedVideo(project.id, false, single?.id), quoteFinishedVideo(project.id, true, single?.id)]);
      if (freeQ.status === 'rejected') throw freeQ.reason;
      const clean = cleanQ.status === 'fulfilled' ? cleanQ.value : null;
      const cleanError = cleanQ.status === 'rejected' ? (cleanQ.reason?.message || 'Not available right now.') : '';
      if (isCurrent()) setExportState((st) => ({ ...st, phase: 'choose', free: freeQ.value, clean, cleanError }));
    } catch (error) {
      if (isCurrent()) setExportState((st) => ({ ...st, phase: 'choose', error: error.message || 'Could not check your video.' }));
    }
  }

  async function toggleCloud(key) {
    const isOn = cloud[key];
    if (isOn) {
      if (key === 'drive') disconnectGoogleDrive(); else await disconnectDropbox();
      setCloud((c) => ({ ...c, [key]: false }));
      setDestinations((d) => ({ ...d, [key]: false }));
      return;
    }
    setCloud((c) => ({ ...c, busy: key }));
    try {
      if (key === 'drive') await connectGoogleDrive(); else await connectDropbox();
      setCloud((c) => ({ ...c, [key]: true, busy: '' }));
      setDestinations((d) => ({ ...d, [key]: true }));
    } catch (error) {
      setCloud((c) => ({ ...c, busy: '' }));
      setToast(error.message);
    }
  }

  const DEST_LABEL = { device: 'This device', drive: 'Google Drive', dropbox: 'Dropbox' };

  async function deliver(file, keys, isCurrent) {
    const results = keys.map((key) => ({ key, status: 'waiting', progress: 0 }));
    const update = (key, patch) => {
      if (!isCurrent()) return;
      const row = results.find((r) => r.key === key);
      Object.assign(row, patch);
      setExportState((st) => ({ ...st, deliveries: results.map((r) => ({ ...r })) }));
    };
    setExportState((st) => ({ ...st, phase: 'delivering', deliveries: results.map((r) => ({ ...r })) }));
    for (const key of keys) {
      if (!isCurrent()) return;
      update(key, { status: 'working' });
      try {
        if (key === 'device') { saveBlobToDevice(file.blob, file.name); update(key, { status: 'done', progress: 1 }); }
        if (key === 'drive') { const r = await uploadToGoogleDrive(file.blob, file.name, { onProgress: (p) => update(key, { progress: p }) }); if (!isCurrent()) return; update(key, { status: 'done', progress: 1, link: r.link }); }
        if (key === 'dropbox') { const r = await uploadToDropbox(file.blob, file.name, { onProgress: (p) => update(key, { progress: p }) }); if (!isCurrent()) return; update(key, { status: 'done', progress: 1, link: r.link }); }
      } catch (error) {
        if (!isCurrent()) return;
        update(key, { status: 'failed', error: error.message });
      }
    }
    if (isCurrent()) setExportState((st) => ({ ...st, phase: 'done' }));
  }

  async function runExport(clean) {
    const keys = Object.keys(destinations).filter((k) => destinations[k]);
    if (!keys.length) { setToast('Choose where to save your video.'); return; }
    if (demoModeEnabled) { setToast('Demo mode: rendering needs real generated scenes. Sign in to download your video.'); return; }
    const isCurrent = guardRef.current.capture();
    const single = exportState.scene || null;
    setExportState((st) => ({ ...st, phase: 'rendering', progress: 0, error: '', deliveries: [] }));
    try {
      const file = await renderFinishedVideoFile(project.id, {
        clean,
        sceneId: single?.id || null,
        onPhase: (phase) => { if (isCurrent()) setExportState((st) => ({ ...st, phase })); },
        onProgress: (progress) => { if (isCurrent()) setExportState((st) => ({ ...st, progress })); },
      });
      if (!isCurrent()) return;
      renderedFile.current = file;
      if (file.lyricsFailed) setToast(LYRICS_FAILED);
      setExportState((st) => ({ ...st, result: file }));
      if (file.credits) getAccount().then((account) => { if (isCurrent()) setCredits(Number(account.credits ?? 0)); }).catch(() => {});
      await deliver(file, keys, isCurrent);
      if (single) return; // a single scene is not the project's Final cut
      // The server saves this video as the Final cut in the background.
      const before = project.final_cut?.saved_at || '';
      for (const wait of [3000, 8000, 20000]) {
        await new Promise((r) => setTimeout(r, wait));
        const fc = await refreshFinalCut();
        if (fc?.saved_at && fc.saved_at !== before) break;
      }
    } catch (error) {
      if (!isCurrent()) return;
      setExportState((st) => ({ ...st, phase: 'choose', error: error.message || 'Your video could not be rendered.', needsCredits: error.status === 402 }));
    }
  }

  function closeExport() {
    renderedFile.current = null; // release the video from memory
    setExportState({ open: false, phase: 'idle', progress: 0 });
  }

  const songTimed = scenes.some((s) => s.start_ms !== null);
  const hasAnyTake = scenes.some((s) => (s.versions || []).some((v) => v.output_url));
  const exportBusy = ['rendering', 'downloading', 'delivering'].includes(exportState.phase);

  /**
   * A new video replaces the old one: its newest finished take becomes the
   * scene's chosen take, so the scene and the finished episode both use it.
   * Returns the project as it is after that.
   */
  async function adoptNewTakes(ids, fresh) {
    if (demoModeEnabled || !ids?.length || !fresh) return fresh;
    const picks = ids.map((id) => {
      const raw = (fresh.scenes || []).find((x) => x.id === id);
      const newest = orderVersions(raw?.versions).find((v) => v.status === 'completed' && v.output_url);
      return newest && !newest.approved ? [id, newest.version] : null;
    }).filter(Boolean);
    if (!picks.length) return fresh;
    await Promise.all(picks.map(([id, version]) => updateScene(id, { approve_version: version }).catch(() => null)));
    return getProject(project.id).catch(() => fresh);
  }

  async function approveTake(version) {
    if (!scene) return;
    const isCurrent = guardRef.current.capture();
    try {
      if (demoModeEnabled) {
        setScenes((current) => current.map((item) => item.id === scene.id
          ? { ...item, status: 'approved', versions: item.versions.map((take) => ({ ...take, approved: take.version === version })) }
          : item));
      } else {
        await updateScene(scene.id, { approve_version: version });
        const fresh = await getProject(project.id);
        if (!isCurrent()) return;
        applyProject(fresh);
      }
      if (!isCurrent()) return;
      setToast(`Take ${version} approved for ${scene.title}.`);
    } catch (error) {
      if (!isCurrent()) return;
      setToast(error.message || 'That take could not be approved.');
    }
  }

  async function onUpload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !project) return;
    if (demoModeEnabled) { setToast('Demo mode: uploads are disabled.'); return; }
    const isCurrent = guardRef.current.capture();
    setUploading(true);
    try {
      const kind = file.type.startsWith('audio/') ? 'audio' : 'reference';
      await uploadReference(project.id, file, { kind, name: file.name });
      const fresh = await getProject(project.id);
      if (!isCurrent()) return;
      setAssets(fresh.assets || []);
      setToast(`${file.name} uploaded.`);
    } catch (error) {
      if (!isCurrent()) return;
      setToast(error.message || 'Upload failed.');
    } finally {
      if (isCurrent()) setUploading(false);
    }
  }

  // A photo from My uploads becomes a person (artist or character) whose face
  // is used in their scenes.
  async function makePerson(asset) {
    if (!project) return;
    const isCurrent = guardRef.current.capture();
    try {
      await updateReference(asset.id, { make_person: true, likeness_consent: true });
      const fresh = await getProject(project.id);
      if (!isCurrent()) return;
      applyProject(fresh);
      setPersonAsk(null);
      setToast(project.lane === 'music_video'
        ? `${asset.name} is now one of your artists. Their face is used in their scenes.`
        : `${asset.name} is now a person in your video. Pick their scenes under "Who is in it".`);
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'That photo could not be used.');
    }
  }

  async function onRemoveAsset(asset) {
    if (!project || demoModeEnabled) return;
    if (removingAsset !== asset.id) { setRemovingAsset(asset.id); return; }
    const isCurrent = guardRef.current.capture();
    try {
      await deleteReference(asset.id);
      const fresh = await getProject(project.id);
      if (!isCurrent()) return;
      setAssets(fresh.assets || []);
      setToast(`${asset.name} removed.`);
    } catch (error) {
      if (isCurrent()) setToast(error.message || 'That upload could not be removed.');
    } finally {
      if (isCurrent()) setRemovingAsset(null);
    }
  }

  /* --------------------------------------------------------------- views */

  if (loadState !== 'ready') {
    const copy = {
      loading: ['Loading your studio', 'Preparing scenes, credits and the Flight Path...'],
      empty: ['Your first film starts here', 'Pick a format. Your scenes open in this studio, ready to direct.'],
      missing: ['Project not found', 'This project does not exist or is not yours.'],
      signin: ['Sign in to open the studio', 'Your projects and credits stay private to your account.'],
      error: ['The studio could not load', loadError],
    }[loadState];
    return (
      <main className={`sx-root sx-state ${loadState === 'empty' ? 'is-empty' : ''}`}>
        <div className="sx-state-card">
          <Logo />
          <h1>{copy[0]}</h1>
          <p>{copy[1]}</p>
          {loadState === 'empty' && (
            <div className="sx-lanes">
              <Link href="/create" className="sx-lane"><strong>Story or episode</strong><span>Tell us your idea in a sentence or two, or paste a script. The Director plans your scenes.</span></Link>
              <Link href="/music-video" className="sx-lane"><strong>Music video</strong><span>Upload your song. The Director plans scenes timed to it.</span></Link>
            </div>
          )}
          {loadState === 'loading' ? <span className="sx-spinner" aria-hidden="true" /> : (
            <div className="sx-state-actions">
              {loadState === 'signin' && <Link className="sx-btn sx-btn-gold" href="/auth?next=/studio">Sign in</Link>}
              {loadState === 'error' && <button type="button" className="sx-btn sx-btn-gold" onClick={() => { setLoadError(''); setLoadState('loading'); setLoadAttempt((attempt) => attempt + 1); }}>Try again</button>}
              <Link className="sx-btn" href="/create">Start a project</Link>
              <Link className="sx-btn" href="/dashboard">Dashboard</Link>
            </div>
          )}
        </div>
      </main>
    );
  }

  const tagsShown = controls.tags.length ? controls.tags : [];
  const pxPerSecond = 10 * zoom;
  const generating = genState === 'running';

  /* -------------------------------------------- guided next step (simple) */
  const madeVideo = (s) => (s?.versions || []).some((v) => v.status === 'completed' && v.output_url);
  // A new picture (also one remade after a video) always leads to its video.
  const stepOf = (s) => (!s ? 'none'
    : s.status === 'generating' ? 'working'
      : s.still_pending ? (s.keyframe_approved ? 'move' : 'approve')
        : madeVideo(s) ? 'done'
          : !s.prompt?.trim() ? 'describe' : 'picture');
  const scenesDone = scenes.filter((s) => stepOf(s) === 'done').length;
  // The saved Final cut is out of date once any scene has a newer video.
  const finalCutAt = Date.parse(project?.final_cut?.saved_at || '');
  // Compared by the exact takes in the cut when both are known.
  const finalCutStale = project?.final_cut?.cut && lockCut
    ? project.final_cut.cut !== lockCut
    : Number.isFinite(finalCutAt) && scenes.some((s) => (s.versions || []).some((v) => v.status === 'completed' && v.output_url && Date.parse(v.created_at || '') > finalCutAt));
  const nextStep = stepOf(scene);
  const finishStep = !project?.lock?.locked ? 'lock' : watchedCut !== lockCut ? 'watch' : 'download';
  const stepIndex = { describe: 0, picture: 1, approve: 1, working: 1, move: 2, done: 3 }[nextStep] ?? 0;
  const busyNow = generating || genState === 'quoting' || readOnly;
  const nextUnmade = scenes.find((s, i) => i > index && stepOf(s) !== 'done') || scenes.find((s) => stepOf(s) !== 'done' && s.id !== scene?.id);
  const writeIt = () => { setPromptOpen(true); setDirectorOpen(true); };
  // Episodes: a finished scene is paid for. Changing it is a priced redo.
  const redoThis = project?.lane !== 'music_video' ? ['Redo this scene', () => openRedo(scene.id)] : ['Remake this scene', () => remakePicture(scene.id)];
  const guide = {
    describe: { title: `Step 1 · Describe scene ${index + 1}`, body: 'Say what happens in plain words: who is there, where they are and what they do. Or let the Director write it for you.', primary: ['Write it for me', writeIt], secondary: ['I\'ll write it myself', () => { setPromptOpen(true); window.setTimeout(() => document.getElementById('sx-prompt-input')?.focus(), 0); }] },
    picture: { title: 'Step 2 · Make a preview picture', body: 'First you get one picture of this scene. It costs much less than video, so you can check the faces and the framing first. You always see the price before anything is charged.', primary: ['Make a preview picture', openGenerate] },
    approve: { title: 'Step 2 · Do you like this picture?', body: `This is your new preview picture. If it looks right, make it move. If not, try another picture, or change the description first.${madeVideo(scene) ? ' Your earlier video is kept under Picture and versions.' : ''}`, primary: ['Looks good, make it move', () => approveAndAnimate(scene.id)], secondary: ['Try another picture', openGenerate] },
    move: { title: 'Step 3 · Make it move', body: `Your picture becomes a ${formatClock(scene?.duration_seconds || 5)} video${controls.dialogue?.trim() ? ', with the line spoken out loud' : ''}. You see the price before anything is charged.`, primary: ['Make it move', openGenerate], secondary: ['Change the picture', () => approveStill(scene.id, false)] },
    working: { title: `Making scene ${index + 1}...`, body: 'This usually takes a minute or two. You can work on other scenes while you wait.' },
    done: scenesDone === scenes.length
      ? (finishStep === 'lock'
        ? { title: 'Step 1 of 3 · Lock in your scenes', body: `Every scene is made. Lock them in so the finished video uses the newest take of all ${scenes.length} scenes in your timeline${project?.lock?.unlocked?.length ? ` (${project.lock.unlocked.length} not locked yet)` : ''}. It's free.`, primary: [locking ? 'Locking in...' : 'Lock in all scenes', lockAll], extra: redoThis }
        : finishStep === 'watch'
          ? { title: 'Step 2 of 3 · Watch your video', body: `All ${scenes.length} scenes are locked in. Watch it from start to finish, then download it.${project?.lyric_video?.available && project.lyric_video.timed && !(project.visual_identity?.lyric_style && project.visual_identity.lyric_style !== 'off') ? ' Want the lyrics on screen? Pick a style in Song Sync first.' : ''}`, primary: ['Watch my video', () => watchFull()], secondary: ['Rebuild with latest scenes', rebuildVideo], extra: redoThis }
          : { title: 'Step 3 of 3 · Download your video', body: `All ${scenes.length} scenes are locked in and you've watched this cut. Download it to your device.`, primary: [exportBusy ? 'Rendering...' : 'Download my video', openExport], secondary: ['Rebuild with latest scenes', rebuildVideo], extra: redoThis })
      : { title: `Scene ${index + 1} is done`, body: `${scenesDone} of ${scenes.length} scenes are made.${project?.lane !== 'music_video' ? ' This scene is paid for: refreshing or coming back never charges again.' : ''} Keep going with the next one.`, primary: nextUnmade ? ['Go to the next scene', () => selectScene(nextUnmade.id)] : null, secondary: ['Watch this scene', togglePlay], extra: redoThis },
    none: { title: 'Add a scene to begin', body: 'Your video is made of short scenes.', primary: ['Add a scene', () => addScene({})] },
  }[nextStep];

  return (
    <main className="sx-root" onClick={() => menu && setMenu('')} onErrorCapture={onMediaError}>
      {runProgress && (() => {
        const bp = batchProgress(runProgress, now);
        return (
          <div className="sx-batch" role="status" aria-live="polite">
            <div className="sx-batch-text">
              <strong>{runProgress.kind === 'still' ? 'Making pictures' : runProgress.kind === 'full' ? 'Making your video' : 'Making it move'} · {Math.min(runProgress.done + 1, runProgress.total)} of {runProgress.total} · {bp.percent}%</strong>
              <span>{runProgress.title} · {bp.label} left for everything{runProgress.resumed ? ' · picked up after a refresh' : ''} · closing the page pauses it until you come back</span>
            </div>
            <div className="sx-batch-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={bp.percent}><i style={{ width: `${bp.percent}%` }} /></div>
          </div>
        );
      })()}
      {readOnly && (
        <div className="sx-readonly" role="status">
          View only. This project belongs to another user, so nothing you do here is saved or generated.
        </div>
      )}
      {/* ------------------------------------------------------- top bar */}
      <header className="sx-top">
        <Link href="/dashboard" className="sx-brand" aria-label="CinexVideo dashboard">
          <Logo /><span className="sx-wordmark">CINEXVIDEO</span>
        </Link>
        {advanced && <span className="sx-studio-label">AI VIDEO CREATION STUDIO</span>}

        <div className="sx-project" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="sx-project-btn" onClick={() => setMenu(menu === 'project' ? '' : 'project')} aria-haspopup="listbox" aria-expanded={menu === 'project'}>
            <span className="sx-project-title">{project.title}</span>
            <Icon.ChevronDown />
          </button>
          <span className="sx-project-meta">{LANE_LABEL[project.lane] ? `${LANE_LABEL[project.lane]} • ` : ''}{styleName} • {scenes.length} scenes • {formatClock(total)}</span>
          {menu === 'project' && (
            <div className="sx-menu sx-project-menu" role="listbox">
              <label className="sx-menu-rename">
                <span>Project title</span>
                <input value={project.title} onChange={(e) => renameProject(e.target.value)} maxLength={200} />
              </label>
              <p className="sx-menu-heading">Switch project</p>
              {projects.map((p) => (
                <button key={p.id} type="button" role="option" aria-selected={p.id === project.id} className={p.id === project.id ? 'is-active' : ''}
                  onClick={async () => { setMenu(''); await flush(); router.push(`/studio?project=${encodeURIComponent(p.id)}`); }}>
                  {p.title || 'Untitled project'}
                </button>
              ))}
              <Link href="/create" className="sx-menu-new"><Icon.Plus /> New project</Link>
              {!readOnly && !demoModeEnabled && (
                <button type="button" className="is-danger" onClick={() => { setMenu(''); setProjectDelete({ busy: false }); }}>Delete this project</button>
              )}
            </div>
          )}
        </div>

        <span className={`sx-autosave ${saving ? 'is-saving' : ''}`} role="status">
          <Icon.CheckCircle />{saving ? 'Saving...' : savedAt ? `Autosaved ${relativeTime(savedAt, now)}` : 'All changes autosave'}
        </span>

        <div className="sx-top-actions">
          <button type="button" className="sx-btn sx-btn-ghost sx-btn-sm sx-mode-btn" aria-pressed={advanced} onClick={toggleAdvanced} title={advanced ? 'Hide the extra controls' : 'Show camera, model, continuity and other extra controls'}>{advanced ? 'Simple view' : 'Advanced'}</button>
          <button type="button" className="sx-icon-btn" aria-label="Help and keyboard shortcuts" onClick={() => setHelpOpen(true)}>?</button>
          <Link href="/account" className="sx-credits" title="Credits and billing">
            <Icon.Coin className="sx-coin" />
            <span>{credits === null ? '—' : credits.toLocaleString()} credits{atCost ? ' · at cost' : ''}</span>
            <Icon.ChevronDown />
          </Link>
          <button type="button" className="sx-btn sx-btn-ghost" onClick={openExport} disabled={(!hasAnyTake && !demoModeEnabled) || exportBusy} title={(!hasAnyTake && !demoModeEnabled) ? 'Make at least one scene move first, then download your video' : 'Download your finished video to this device'}><Icon.Download /> <span className="sx-hide-xs">{exportBusy ? 'Rendering...' : 'Download'}</span></button>
          <button type="button" className="sx-btn sx-btn-ghost" onClick={() => watchFull()} disabled={!scenes.length || watch?.phase === 'rendering'}><Icon.Play /> <span className="sx-hide-xs">Watch</span></button>
          {advanced ? (
            <button type="button" className="sx-btn sx-btn-gold" data-tour="generate" onClick={openGenerate} disabled={!scene || generating || genState === 'quoting'}>
              <Icon.Spark /> {generating ? 'Generating...' : genState === 'quoting' ? 'Pricing...' : 'Generate'}
            </button>
          ) : guide?.primary && (
            <button type="button" className="sx-btn sx-btn-gold sx-top-next" data-tour="generate" onClick={guide.primary[1]} disabled={busyNow || locking}>
              <Icon.Spark /> {generating ? 'Working...' : genState === 'quoting' ? 'Getting the price...' : guide.primary[0]}
            </button>
          )}
        </div>
      </header>

      <div className="sx-body">
        {/* ------------------------------------------------------ scenes */}
        <aside className="sx-scenes sx-panel" aria-label="Scenes" data-tour="scenes">
          <div className="sx-panel-head">
            <h2>SCENES <span className="sx-count">{scenes.length}</span></h2>
            {advanced && <div className="sx-head-tools">
              <button type="button" aria-label="Reverse scene order" aria-pressed={sortDesc} onClick={() => setSortDesc((v) => !v)}><Icon.Sort /></button>
              <button type="button" aria-label="Toggle compact list" aria-pressed={listMode === 'compact'} onClick={() => setListMode((m) => (m === 'compact' ? 'detail' : 'compact'))}><Icon.List /></button>
              <button type="button" aria-label="Open scene in project editor" onClick={() => router.push(`/projects/${encodeURIComponent(project.id)}`)}><Icon.Expand /></button>
            </div>}
          </div>
          <ol className={`sx-scene-list ${listMode === 'compact' ? 'is-compact' : ''}`}>
            {ordered.map((s) => {
              const h = sceneHealth(s);
              const realIndex = scenes.findIndex((x) => x.id === s.id);
              return (
                <li key={s.id} className={`sx-scene-li ${dragId === s.id ? 'is-dragging' : ''} ${dropIndex === realIndex && dragId && dragId !== s.id ? 'is-drop' : ''}`}
                  draggable={!sortDesc && !songTimed} onDragStart={(e) => onDragStart(e, s.id)} onDragOver={(e) => onDragOver(e, realIndex)} onDrop={(e) => onDrop(e, realIndex)} onDragEnd={onDragEnd}>
                  <button type="button" className={`sx-scene ${s.id === selectedId ? 'is-active' : ''} ${s.status === 'generating' ? 'is-generating' : ''}`} onClick={() => selectScene(s.id)} aria-current={s.id === selectedId}>
                    <span className="sx-scene-thumb"><Thumb scene={s} /></span>
                    <span className="sx-scene-text">
                      <span className="sx-scene-row">
                        <span className={`sx-scene-num ${s.id === selectedId ? 'is-active' : ''}`}>{s.position}</span>
                        <strong>{s.title}</strong>
                        <span className={`sx-dot is-${h}`} title={HEALTH_LABEL[h]} aria-label={HEALTH_LABEL[h]} />
                      </span>
                      <span className="sx-scene-time">{formatClock(s.duration_seconds)}{(() => { const c = parseShotDirection(s.shot_direction); return EMOTIONS[c.emotion] ? <span className={`sx-feel is-${c.emotion}`} title={`Viewers should feel ${EMOTIONS[c.emotion].viewer}`}>{EMOTIONS[c.emotion].label} {c.intensity}/10</span> : null; })()}</span>
                      {listMode !== 'compact' && <span className="sx-scene-desc">{s.purpose || s.prompt || 'No description yet.'}</span>}
                      {!advanced && <span className={`sx-scene-step ${stepOf(s) === 'done' ? 'is-done' : ''}`}>{{ working: 'Making...', done: 'Done', move: 'Next: make it move', approve: 'Next: check the new picture', picture: 'Next: preview picture', describe: 'Next: describe it' }[stepOf(s)]}</span>}
                    </span>
                  </button>
                  <div className="sx-scene-more" onClick={(e) => e.stopPropagation()}>
                    <button type="button" aria-label={`Scene ${s.position} options`} aria-haspopup="menu" aria-expanded={sceneMenu === s.id} onClick={() => setSceneMenu(sceneMenu === s.id ? '' : s.id)}><Icon.More /></button>
                    {sceneMenu === s.id && (
                      <div className="sx-menu sx-scene-menu" role="menu">
                        <button type="button" role="menuitem" onClick={() => addScene({ afterId: s.id })}><Icon.Plus /> Add scene after</button>
                        <button type="button" role="menuitem" onClick={() => addScene({ afterId: s.id, duplicateOf: s.id })}><Icon.Expand /> Duplicate</button>
                        <button type="button" role="menuitem" disabled={realIndex === 0} onClick={() => moveScene(s.id, realIndex - 1)}><Icon.ChevronUp /> Move up</button>
                        <button type="button" role="menuitem" disabled={realIndex === scenes.length - 1} onClick={() => moveScene(s.id, realIndex + 1)}><Icon.ChevronDown /> Move down</button>
                        <button type="button" role="menuitem" className="is-danger" disabled={scenes.length <= 1 || s.status === 'generating'} onClick={() => removeScene(s.id)}><Icon.Close /> Delete scene</button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <button type="button" className="sx-add-scene" onClick={() => addScene({ afterId: scenes[scenes.length - 1]?.id })} disabled={sceneBusy}>
            <Icon.Plus /> {sceneBusy ? 'Working...' : 'Add scene'} <kbd>N</kbd>
          </button>
        </aside>

        {/* ------------------------------------------------------ center */}
        <section className="sx-center">
          <div className="sx-stage sx-panel" ref={stageRef}>
            <div className={`sx-frame ratio-${aspect.replace(':', 'x')} ${celebrate === scene?.id ? 'is-celebrating' : ''}`}>
              {scene?.still_pending ? (
                <img key={`${scene.id}-still`} className="sx-media" src={scene.keyframe_url} alt={`Preview picture for ${scene.title}`} referrerPolicy="no-referrer" />
              ) : scene?.output_url && !scene.output_is_image ? (
                <video key={scene.id} ref={videoRef} className="sx-media" src={scene.output_url} poster={scene.thumbnail_url || undefined} playsInline
                  // Music videos: the song track is the sound, as in the export.
                  // Playing the clip's own copy of the vocal too made an echo.
                  muted={songIsSound}
                  onTimeUpdate={(e) => { const t = e.currentTarget.currentTime; setPlayhead(t); if (scene.start_ms !== null && t >= sceneSeconds(scene)) { e.currentTarget.pause(); advance(); } }} onEnded={advance} />
              ) : scene?.thumbnail_url ? (
                <img key={scene.id} className={`sx-media ${playing ? 'is-kenburns' : ''}`} src={scene.thumbnail_url} alt={scene.title} referrerPolicy="no-referrer" style={{ animationDuration: `${scene.duration_seconds}s` }} />
              ) : (
                <div className="sx-media sx-media-empty">
                  <span className="sx-empty-kicker">Scene {scene?.position} · not made yet</span>
                  <strong>{scene?.title}</strong>
                  <p>{scene?.prompt || scene?.purpose || 'Describe this scene below, or let the Director write it for you.'}</p>
                </div>
              )}
              {scene?.status === 'generating' && (
                <div className="sx-rendering" role="status" aria-live="polite">
                  <span className="sx-render-ring" aria-hidden="true" />
                  <strong>Making scene {scene.position}</strong>
                  <span>{scene.title} · {formatClock(genStartedAt ? (now - genStartedAt) / 1000 : 0)} elapsed{runProgress ? ` · ${sceneProgress(runProgress, now).label}` : ''}</span>
                  <small>You can keep working on other scenes while you wait.</small>
                </div>
              )}
              {scene?.still_pending && scene.status !== 'generating' && (
                <span className="sx-still-badge">{scene.keyframe_approved ? 'Picture approved · next: make it move' : 'New preview picture · not moving yet'}</span>
              )}
              {celebrate === scene?.id && <div className="sx-reveal" aria-hidden="true"><span>Scene ready</span></div>}
              <div className="sx-stage-top">
                <div className="sx-pill sx-scene-nav">
                  <button type="button" aria-label="Previous scene" onClick={() => step(-1)}><Icon.ChevronLeft /></button>
                  <span>Scene {index + 1} / {scenes.length}</span>
                  <button type="button" aria-label="Next scene" onClick={() => step(1)}><Icon.ChevronRight /></button>
                </div>
                {advanced && <div className="sx-pill sx-ratio" onClick={(e) => e.stopPropagation()}>
                  <button type="button" onClick={() => setMenu(menu === 'ratio' ? '' : 'ratio')} aria-haspopup="listbox" aria-expanded={menu === 'ratio'}>
                    <Icon.Ratio /> {aspect} <Icon.ChevronDown />
                  </button>
                  {menu === 'ratio' && (
                    <div className="sx-menu sx-ratio-menu" role="listbox">
                      {ASPECT_RATIOS.map((r) => (
                        <button key={r} type="button" role="option" aria-selected={r === aspect} className={r === aspect ? 'is-active' : ''}
                          onClick={() => { setAspect(r); patchVisualIdentity({ aspect_ratio: r }); setMenu(''); }}>{r}</button>
                      ))}
                    </div>
                  )}
                </div>}
              </div>
              <input className="sx-scrub" type="range" min="0" max={sceneSeconds(scene) || 1} step="0.05" value={Math.min(playhead, sceneSeconds(scene) || 1)}
              aria-label="Scrub scene" onChange={(e) => { const t = Number(e.target.value); setPlayhead(t); if (videoRef.current && hasVideo) videoRef.current.currentTime = t; }} />
            </div>
            <div className="sx-transport">
              <span className="sx-time">{formatClock(playhead)} / {formatClock(sceneSeconds(scene))}</span>
              <div className="sx-transport-main">
                <button type="button" aria-label="Previous scene" onClick={() => step(-1)}><Icon.Prev /></button>
                <button type="button" className="sx-play" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlay}>{playing ? <Icon.Pause /> : <Icon.Play />}</button>
                <button type="button" aria-label="Next scene" onClick={() => step(1)}><Icon.Next /></button>
              </div>
              <div className="sx-transport-side" onClick={(e) => e.stopPropagation()}>
                <button type="button" aria-label="Fit frame" aria-pressed={zoom === 1} onClick={() => setZoom(1)}><Icon.Fit /></button>
                <button type="button" aria-label="Full screen" onClick={fullscreen}><Icon.Expand /></button>
                <button type="button" aria-label="More options" onClick={() => setMenu(menu === 'more' ? '' : 'more')}><Icon.More /></button>
                {menu === 'more' && (
                  <div className="sx-menu sx-more-menu">
                    <button type="button" onClick={() => { setMenu(''); checkReadiness(); }}>Check readiness (free)</button>
                    {scene?.output_url && <a href={scene.output_url} target="_blank" rel="noreferrer">Open current take</a>}
                    <Link href={`/projects/${encodeURIComponent(project.id)}`}>Open project editor</Link>
                    <Link href="/create/director">AI Director Writing Room</Link>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className={`sx-lower ${advanced ? '' : 'is-simple'}`}>
            {!advanced && guide && (
              <div className={`sx-guide sx-panel is-${nextStep}`} data-tour="guide" role="region" aria-label="Your next step" aria-live="polite">
                <ol className="sx-guide-steps" aria-label="Steps for this scene">
                  {['Describe it', 'Preview picture', 'Make it move'].map((label, i) => (
                    <li key={label} className={stepIndex > i ? 'is-done' : stepIndex === i ? 'is-now' : ''} aria-current={stepIndex === i ? 'step' : undefined}>
                      <span className="sx-guide-num">{stepIndex > i ? <Icon.Check /> : i + 1}</span>{label}
                    </li>
                  ))}
                </ol>
                <h3>{guide.title}</h3>
                <p className="sx-hint">{guide.body}</p>
                {(guide.primary || guide.secondary) && (
                  <div className="sx-guide-actions">
                    {guide.primary && <button type="button" className="sx-btn sx-btn-gold" onClick={guide.primary[1]} disabled={busyNow || locking}>{genState === 'quoting' ? 'Getting the price...' : guide.primary[0]}</button>}
                    {guide.secondary && <button type="button" className="sx-btn sx-btn-ghost" onClick={guide.secondary[1]} disabled={busyNow && nextStep !== 'done'}>{guide.secondary[0]}</button>}
                    {guide.extra && <button type="button" className="sx-link-btn" onClick={guide.extra[1]} disabled={busyNow} title="Make a new picture for this scene, then a new video. Your current video is kept until the new one is ready.">{guide.extra[0]}</button>}
                    {nextStep === 'done' && project.lane !== 'music_video' && scene && (scene.versions || []).some((v) => v.output_url) && (
                      <button type="button" className="sx-link-btn" onClick={() => openSceneExport(scene)} disabled={busyNow || exportBusy} title="Download just this scene to post on its own. It picks up exactly where the scene before it ends.">Download this scene</button>
                    )}
                    {nextStep === 'done' && project.lane !== 'music_video' && scenesDone === scenes.length && scenes.length > 1 && (
                      <button type="button" className="sx-link-btn" onClick={() => openRedo(scene.id, { whole: true })} disabled={busyNow} title="Make every scene of this episode again, for one price shown first.">Redo whole episode</button>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="sx-prompt sx-panel" data-tour="prompt">
              <div className="sx-panel-head sx-panel-head-sm">
                <h3><Icon.Spark /> {advanced ? 'AI PROMPT' : 'WHAT HAPPENS IN THIS SCENE'}</h3>
                <div className="sx-head-right">
                  <StudioDirector key={scene?.id || 'empty-scene'} scene={scene} project={project} styleName={styleName} onApply={applyDirector} open={directorOpen} onOpenChange={setDirectorOpen} onCharged={(n) => setCredits((c) => (c === null ? c : Math.max(0, c - n)))} />
                  <button type="button" className="sx-head-icon" aria-label={promptOpen ? 'Collapse prompt' : 'Expand prompt'} onClick={() => setPromptOpen((v) => !v)}>{promptOpen ? <Icon.Close /> : <Icon.ChevronDown />}</button>
                </div>
              </div>
              {promptOpen && !scene && (
                <div className="sx-prompt-empty">
                  {project?.lane === 'music_video' && audioAsset ? (
                    <>
                      <p>Your song is in. Next, add your lyrics so the scenes can be timed to it.</p>
                      <button type="button" className="sx-btn sx-btn-gold sx-btn-sm" onClick={() => { setTab('inspector'); setOpen((o) => ({ ...o, sync: true })); }}>Open Song Sync</button>
                    </>
                  ) : (
                    <>
                      <p>{project?.lane === 'music_video' ? 'Upload your song first, or add a scene to describe one by hand.' : 'Add a scene, then describe what happens in it here.'}</p>
                      <button type="button" className="sx-btn sx-btn-gold sx-btn-sm" onClick={() => addScene({})}>Add a scene</button>
                    </>
                  )}
                </div>
              )}
              {promptOpen && scene && (
                <>
                  <textarea id="sx-prompt-input" className="sx-prompt-input" value={scene?.prompt || ''} placeholder={advanced ? 'Describe the shot: subject, action, setting, lighting and mood.' : 'Example: A young woman runs through a rainy street at night, looking back in fear.'} maxLength={5000} aria-label={advanced ? 'AI prompt' : 'What happens in this scene'}
                    onChange={(e) => scene && patchScene(scene.id, { prompt: e.target.value })} />
                  <AskAiDirectorButton fieldType="scene" label="What happens in this scene" value={scene?.prompt || ''} context={{ sourceType: 'studio-scene', projectTitle: project?.title || '' }} onApply={(t) => patchScene(scene.id, { prompt: t.slice(0, 5000) })} />
                  {advanced && <div className="sx-tags">
                    {tagsShown.map((t) => (
                      <button key={t} type="button" className="sx-tag" onClick={() => patchControls({ tags: controls.tags.filter((x) => x !== t) })} aria-label={`Remove tag ${t}`}>
                        {t}<Icon.Close className="sx-tag-x" />
                      </button>
                    ))}
                    {tagDraft !== null ? (
                      <input className="sx-tag-input" autoFocus value={tagDraft} placeholder="tag" maxLength={32}
                        onChange={(e) => setTagDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && tagDraft.trim()) { patchControls({ tags: [...controls.tags, tagDraft] }); setTagDraft(''); }
                          if (e.key === 'Escape') setTagDraft(null);
                        }}
                        onBlur={() => { if (tagDraft.trim()) patchControls({ tags: [...controls.tags, tagDraft] }); setTagDraft(null); }} />
                    ) : (
                      <button type="button" className="sx-tag-add" aria-label="Add tag" onClick={() => setTagDraft('')}><Icon.Plus /></button>
                    )}
                  </div>}
                </>
              )}
            </div>

            {advanced && <div className="sx-shot sx-panel" data-tour="shot">
              <div className="sx-panel-head sx-panel-head-sm"><h3><Icon.Camera /> SHOT CONTROLS</h3></div>
              <div className="sx-shot-grid">
                <Select id="sc-shot" label={<><Icon.Camera /> Shot Type</>} value={controls.shot} options={SHOT_TYPES} onChange={(v) => patchControls({ shot: v })} />
                <Select id="sc-move" label={<><Icon.Route /> Movement</>} value={controls.movement} options={MOVEMENTS} onChange={(v) => patchControls({ movement: v })} />
                <Select id="sc-angle" label={<><Icon.Sliders /> Angle</>} value={controls.angle} options={ANGLES} onChange={(v) => patchControls({ angle: v })} />
                <Select id="sc-lens" label={<><Icon.Eye /> Lens</>} value={controls.lens} options={LENSES} onChange={(v) => patchControls({ lens: v })} />
              </div>
            </div>}
          </div>
        </section>

        {/* ------------------------------------------------------ inspector */}
        <aside className="sx-inspector sx-panel" aria-label="Inspector" data-tour="inspector">
          <div className="sx-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'inspector'} className={tab === 'inspector' ? 'is-active' : ''} onClick={() => setTab('inspector')}><Icon.Inspector /> {advanced ? 'INSPECTOR' : 'THIS SCENE'}</button>
            <button type="button" role="tab" aria-selected={tab === 'assets'} className={tab === 'assets' ? 'is-active' : ''} onClick={() => setTab('assets')}><Icon.Folder /> {advanced ? 'ASSETS' : 'MY UPLOADS'}</button>
            {advanced && <button type="button" className="sx-tab-tool" aria-label="Expand all sections" onClick={() => { const all = Object.values(open).every(Boolean); setOpen({ sync: !all, faces: !all, visual: !all, dialogue: !all, emotion: !all, camera: !all, continuity: !all, audio: !all, generation: !all }); }}><Icon.Expand /></button>}
          </div>

          {tab === 'inspector' ? (
            <div className="sx-inspector-body">
              {project.lane === 'music_video' && (
                <Section icon={Icon.Wave} title="Song Sync" open={open.sync} onToggle={() => setOpen((o) => ({ ...o, sync: !o.sync }))}>
                  <SongSync lyricPicker={lyricPicker} project={project} audioAsset={audioAsset} demo={demoModeEnabled}
                    onRefresh={() => refreshProject(selectedIdRef.current)}
                    onToast={setToast}
                    onCharged={(n) => setCredits((c) => (c === null ? c : Math.max(0, c - n)))}
                    onUpload={() => setTab('assets')}
                    onAddFace={() => { setOpen((o) => ({ ...o, faces: true })); window.setTimeout(() => document.querySelector('.sx-faces')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }}
                    faces={assets.filter(isFace)} />
                </Section>
              )}
              <Section icon={Icon.Face} title={advanced ? 'Cast Faces' : 'Who is in it'} open={open.faces} onToggle={() => setOpen((o) => ({ ...o, faces: !o.faces }))}>
                {scene && (
                  <Select id="in-face" label={advanced ? `Face in scene ${index + 1}` : `Who is in scene ${index + 1}`}
                    value={scene.character_asset_id || ''}
                    options={[{ value: '', label: advanced ? 'No real face' : 'Nobody real (made-up person)' }, ...assets.filter(isFace).map((a) => ({ value: a.id, label: a.name }))]}
                    onChange={(v) => patchScene(scene.id, { character_asset_id: v || null })} />
                )}
                {scene && !advanced && assets.some(isFace) && <p className="sx-hint">Swap who appears in this scene. The next picture and video for this scene use that person&apos;s face.</p>}
                <label className="sx-toggle sx-match-toggle">
                  <input type="checkbox" checked={vi.match_characters !== false} onChange={(e) => patchVisualIdentity({ match_characters: e.target.checked })} />
                  <span className="sx-toggle-track" aria-hidden="true" />
                  <span>Keep characters looking the same in every scene</span>
                </label>
                <p className="sx-hint">{vi.match_characters !== false
                  ? 'On: once you approve your first picture, every other scene\'s picture keeps the same faces, hair and outfits. Those pictures cost a little more (the price is always shown first). People with a face photo below always look like their photo.'
                  : 'Off: each scene\'s picture is made from its description alone, at the lower price. Characters may look different from scene to scene.'}</p>
                <FacesPanel project={project} assets={assets} scenes={scenes} demo={demoModeEnabled}
                  onRefresh={() => refreshProject(selectedIdRef.current)}
                  onToast={setToast}
                  onLinkScenes={(ids, assetId) => { ids.forEach((id) => patchScene(id, { character_asset_id: assetId })); setToast(`Linked ${ids.length} ${ids.length === 1 ? 'scene' : 'scenes'}.`); }} />
              </Section>
              <Section icon={Icon.Eye} title={advanced ? 'Visual Direction' : 'Look and style'} open={open.visual} onToggle={() => setOpen((o) => ({ ...o, visual: !o.visual }))}>
                <div className="sx-vd">
                  <span className="sx-vd-thumb">{styleThumb ? <img src={styleThumb} alt="" referrerPolicy="no-referrer" /> : <span className="sx-thumb-empty" />}</span>
                  <div className="sx-vd-text">
                    <input className="sx-inline-input sx-vd-title" value={styleName} onChange={(e) => patchVisualIdentity({ style: e.target.value })} aria-label="Visual style" maxLength={120} />
                    <textarea className="sx-inline-input sx-vd-notes" rows={2} value={vi.style_notes ?? 'Moody lighting, dramatic contrast, rich color grading, filmic look.'} onChange={(e) => patchVisualIdentity({ style_notes: e.target.value })} aria-label="Style notes" maxLength={1000} />
                    <AskAiDirectorButton fieldType="visualNotes" label="Style notes" value={vi.style_notes || ''} context={{ sourceType: 'studio-style', style: styleName }} onApply={(t) => patchVisualIdentity({ style_notes: t.slice(0, 1000) })} />
                  </div>
                </div>
                <label className="sx-field sx-signs" htmlFor="in-signs">
                  <span className="sx-field-label">Words on signs</span>
                  <input id="in-signs" className="sx-inline-input" value={vi.sign_text || ''} maxLength={120}
                    placeholder="e.g. Act Normal Now, Rum Bar"
                    onChange={(e) => patchVisualIdentity({ sign_text: e.target.value })} />
                </label>
                <p className="sx-hint sx-signs-hint">Up to three short words, separated by commas, spelled exactly as you want them. Leave empty and signs stay blank, so no made-up lettering appears.</p>
                <div className="sx-chips">
                  {styleTags.map((t) => (
                    <button key={t} type="button" className="sx-chip" aria-label={`Remove style tag ${t}`} onClick={() => patchVisualIdentity({ style_tags: styleTags.filter((x) => x !== t) })}>{t}</button>
                  ))}
                  <button type="button" className="sx-chip sx-chip-add" aria-label="Add style tag" onClick={() => { const t = window.prompt('Add a style tag'); if (t) patchVisualIdentity({ style_tags: normalizeTags([...styleTags, t]) }); }}><Icon.Plus /></button>
                </div>
              </Section>

              {project.lane !== 'music_video' && scene && (index > 0 || project.visual_identity?.series?.episode_number > 1) && (
                <Section icon={Icon.Link} title={advanced ? 'Scene flow' : 'Flows from the last scene'} open={open.flow !== false} onToggle={() => setOpen((o) => ({ ...o, flow: o.flow === false }))}>
                  <label className="sx-toggle sx-flow-toggle">
                    <input type="checkbox" checked={controls.flow !== 'cut'} onChange={(e) => patchControls({ flow: e.target.checked ? 'continue' : 'cut' })} />
                    <span className="sx-toggle-track" aria-hidden="true" />
                    <span>{index > 0 ? `Start exactly where scene ${index} ends` : 'Start exactly where the last episode ends'}</span>
                  </label>
                  <p className="sx-hint">{controls.flow !== 'cut'
                    ? `On: this scene's first frame is the very last frame of ${index > 0 ? `scene ${index}` : 'the previous episode'}, so they play as one unbroken shot, even when each is posted on its own. That picture is free. Make ${index > 0 ? `scene ${index}` : 'the previous episode'} move first.`
                    : 'Off: this scene is a new shot with its own picture (a cut).'}</p>
                  {sceneFlowStale && (
                    <div className="sx-flow-stale" role="status">
                      <p className="sx-hint">{isHandoff(scene.keyframe_url)
                        ? <><strong>Scene {index} was remade</strong>, so this scene no longer starts where it now ends. Remake this scene to link them again (the picture is free).</>
                        : <>This scene&apos;s picture was made on its own, so it doesn&apos;t start where scene {index} ends yet. Remake it to link them (the picture is free).</>}</p>
                      <button type="button" className="sx-btn sx-btn-sm" onClick={() => remakePicture(scene.id)}>Link to scene {index} again</button>
                    </div>
                  )}
                </Section>
              )}

              {project.lane !== 'music_video' && !scene?.lip_sync && (
                <Section icon={Icon.Face} title={advanced ? 'Dialogue' : 'What they say'} open={open.dialogue} onToggle={() => setOpen((o) => ({ ...o, dialogue: !o.dialogue }))}>
                  <label className="sx-field" htmlFor="in-dialogue">
                    <span className="sx-field-label">What they say</span>
                    <textarea id="in-dialogue" className="sx-inline-input" rows={2} maxLength={DIALOGUE_MAX}
                      value={controls.dialogue || ''}
                      placeholder="e.g. You knew the whole time, didn't you?"
                      onChange={(e) => patchControls({ dialogue: e.target.value })} />
                  </label>
                  <AskAiDirectorButton fieldType="script" label="What they say" value={controls.dialogue || ''} context={{ sourceType: 'studio-dialogue', scene: scene?.prompt || '' }} onApply={(t) => patchControls({ dialogue: t.slice(0, DIALOGUE_MAX) })} />
                  <p className="sx-hint">
                    {!controls.dialogue?.trim() && (quotedSpeech(scene?.prompt) || quotedSpeech(controls.notes))
                      ? `From your description, the character says: "${quotedSpeech(scene?.prompt) || quotedSpeech(controls.notes)}". The take has sound with lip sync, which costs a little more. Type a different line here to change it.`
                      : controls.dialogue?.trim()
                      ? 'The character speaks this line with lip sync, and the take has sound. Sound costs more: the price before you animate includes it. One short line fits a shot (about 12 words for 5 seconds).'
                      : 'Leave empty for a silent shot. Add a line and the character says it on camera, in sync.'}
                  </p>
                </Section>
              )}

              <Section icon={Icon.Spark} title={advanced ? 'Emotion' : 'Feeling'} open={open.emotion} onToggle={() => setOpen((o) => ({ ...o, emotion: !o.emotion }))}>
                <div className="sx-rows">
                  <Select id="in-feel" label="Feeling" value={controls.emotion}
                    options={[{ value: '', label: 'Director decides' }, ...EMOTION_KEYS.map((k) => ({ value: k, label: EMOTIONS[k].label }))]}
                    onChange={(v) => patchControls({ emotion: v })} />
                  <label className="sx-field" htmlFor="in-intensity">
                    <span className="sx-field-label">Intensity</span>
                    <span className="sx-feel-range">
                      <input id="in-intensity" type="range" min="1" max="10" step="1" value={controls.intensity} disabled={!controls.emotion}
                        onChange={(e) => patchControls({ intensity: Number(e.target.value) })} aria-valuetext={`${controls.intensity} out of 10`} />
                      <span className="sx-feel-num">{controls.intensity}/10</span>
                    </span>
                  </label>
                  {EMOTIONS[controls.emotion] ? (
                    <>
                      <p className="sx-hint sx-feel-note"><strong>Viewers should feel</strong> {EMOTIONS[controls.emotion].viewer}.</p>
                      <p className="sx-hint sx-feel-note"><strong>Light and colour</strong> {EMOTIONS[controls.emotion].light}; {EMOTIONS[controls.emotion].grade}.</p>
                      <button type="button" className="sx-btn sx-feel-btn" onClick={() => patchControls(cameraFor(controls.emotion, { sung: Boolean(scene?.lip_sync) }))}>
                        <Icon.Camera /> Use the Director&apos;s camera for this feeling
                      </button>
                    </>
                  ) : (
                    <p className="sx-hint">Pick how the audience should feel. Faces, movement, light and colour follow it.</p>
                  )}
                  {project.lane === 'music_video' && (
                    <button type="button" className="sx-btn sx-feel-btn" onClick={readSongFeelings} disabled={feeling}>
                      <Icon.Wave /> {feeling ? 'Reading the song…' : 'Read the song’s emotions (free)'}
                    </button>
                  )}
                </div>
              </Section>

              {advanced && <Section icon={Icon.Camera} title="Camera" open={open.camera} onToggle={() => setOpen((o) => ({ ...o, camera: !o.camera }))}>
                <div className="sx-rows">
                  <Select id="in-shot" label="Shot Type" value={controls.shot} options={SHOT_TYPES} onChange={(v) => patchControls({ shot: v })} />
                  <Select id="in-move" label="Movement" value={controls.movement} options={MOVEMENTS} onChange={(v) => patchControls({ movement: v })} />
                  <Select id="in-angle" label="Angle" value={controls.angle} options={ANGLES} onChange={(v) => patchControls({ angle: v })} />
                  <Select id="in-lens" label="Lens" value={controls.lens} options={LENSES} onChange={(v) => patchControls({ lens: v })} />
                </div>
              </Section>}

              {advanced && <Section icon={Icon.Link} title="Continuity" open={open.continuity} onToggle={() => setOpen((o) => ({ ...o, continuity: !o.continuity }))}>
                <div className="sx-cont">
                  <div className="sx-cont-row">
                    <strong>{scenes[index + 1] ? `Scene ${index + 1} → ${index + 2}` : `Scene ${index + 1}`}</strong>
                    <Icon.Shield className="sx-cont-shield" />
                    <span className={`sx-status is-${continuity.state}`}>{continuity.label} {continuity.state === 'good' && <Icon.CheckCircle />}</span>
                  </div>
                  <div className="sx-cont-row sx-muted">
                    <span>Match: {continuity.matches.length ? continuity.matches.join(', ') : 'Lock continuity to match'}</span>
                    {continuity.state === 'good' && <Icon.Check className="sx-ok" />}
                  </div>
                  <label className="sx-toggle">
                    <input type="checkbox" checked={Boolean(scene?.continuity_locked)} onChange={(e) => scene && patchScene(scene.id, { continuity_locked: e.target.checked })} />
                    <span className="sx-toggle-track" aria-hidden="true" />
                    <span>Lock continuity for this scene</span>
                  </label>
                </div>
              </Section>}

              {(advanced || project.lane === 'music_video') && <Section icon={Icon.Wave} title="Audio Sync" open={open.audio} onToggle={() => setOpen((o) => ({ ...o, audio: !o.audio }))}>
                <div className="sx-audio">
                  <span className="sx-audio-label">Voice <span className="sx-muted">/ Music / SFX</span></span>
                  <Waveform peaks={scene ? scenePeaks(scene) : []} className="sx-audio-wave" />
                  <span className={`sx-status ${audioAsset || voicedShow ? 'is-good' : 'is-warning'}`}>{audioAsset || voicedShow ? <>Aligned <Icon.CheckCircle /></> : 'No track'}</span>
                </div>
                {scene?.start_ms !== null && scene?.start_ms !== undefined && (
                  <div className="sx-scene-sync">
                    <span className="sx-muted">{voicedShow ? 'Voices' : 'Song'} {formatClock(scene.start_ms / 1000)} – {formatClock(scene.end_ms / 1000)} · {scene.duration_seconds.toFixed(2)} s</span>
                    {scene.lip_sync ? (
                      <>
                        <p className="sx-lyric">“{scene.lyric_text || (voicedShow ? controls.dialogue : '')}”</p>
                        <span className={`sx-status ${scene.has_synced_take ? 'is-good' : 'is-warning'}`}>{scene.has_synced_take ? <>Lip-synced <Icon.CheckCircle /></> : 'Needs lip sync'}</span>
                        {!voicedShow && baseTake(scene) && lipSyncOption && (
                          <button type="button" className="sx-btn sx-btn-ghost" onClick={openLipSync} disabled={generating || genState === 'quoting'}>
                            {scene.has_synced_take ? 'Lip sync again' : `Lip sync take ${baseTake(scene).version}`}
                          </button>
                        )}
                      </>
                    ) : <span className="sx-muted">{voicedShow ? 'No lines in this shot' : 'Instrumental · no lip sync'}</span>}
                  </div>
                )}
                {voicedShow ? (
                  <p className="sx-hint">Your characters&apos; recorded voices · each speaking shot is lip-synced to them</p>
                ) : audioAsset ? (
                  <p className="sx-hint">{audioAsset.name} · plays in sync with Preview</p>
                ) : (
                  <button type="button" className="sx-link-btn" onClick={() => setTab('assets')}>Upload a song or voice track</button>
                )}
              </Section>}

              <Section icon={Icon.Spark} title={advanced ? 'Generation' : 'Picture and versions'} open={open.generation} onToggle={() => setOpen((o) => ({ ...o, generation: !o.generation }))}>
                <div className="sx-still" aria-label="Scene still">
                  <p className="sx-menu-heading">{advanced ? 'Scene still · step 1' : 'Preview picture'}</p>
                  {scene?.keyframe_url ? (
                    <>
                      <img className="sx-still-img" src={scene.keyframe_url} alt={`Still for ${scene.title}`} referrerPolicy="no-referrer" />
                      <div className="sx-still-row">
                        <span className={`sx-status ${scene.keyframe_approved ? 'is-good' : ''}`}>{scene.keyframe_approved ? 'Approved' : 'Not approved yet'}</span>
                        {scene.keyframe_approved
                          ? <button type="button" className="sx-link-btn" onClick={() => approveStill(scene.id, false)}>Unapprove</button>
                          : <button type="button" className="sx-btn sx-btn-gold sx-btn-sm" onClick={() => approveStill(scene.id)}>{advanced ? 'Approve still' : 'Use this picture'}</button>}
                        <button type="button" className="sx-link-btn" onClick={() => remakePicture(scene.id)} disabled={generating}>{advanced ? 'New still' : 'Make a new picture'}</button>
                      </div>
                      {(() => {
                        const pending = scenes.filter((x) => x.keyframe_url && !x.keyframe_approved).map((x) => x.id);
                        return pending.length > 1 ? (
                          <button type="button" className="sx-link-btn" onClick={() => approveStill(pending)}>{advanced ? `Approve all ${pending.length} new stills` : `Use all ${pending.length} new pictures`}</button>
                        ) : null;
                      })()}
                    </>
                  ) : (
                    <p className="sx-hint">{advanced ? 'No still yet. Press Generate to make this scene\'s first frame for a few credits. Approve it, then Generate again to animate it.' : 'No picture yet. Make a preview picture first (much cheaper than video). If you like it, make it move.'}</p>
                  )}
                </div>
                {advanced && <div className="sx-rows">
                  <Select id="gen-model" label="Model" value={videoOption?.model || ''} options={videoOptions.length ? videoOptions.map((o) => ({ value: o.model, label: o.label })) : [{ value: '', label: 'Unavailable' }]} onChange={setModelKey} disabled={!videoOptions.length} />
                  <Select id="gen-res" label="Resolution" value={resolutions.some((r) => r.value === controls.resolution) ? controls.resolution : resolutions[0].value} options={resolutions} onChange={(v) => patchControls({ resolution: v })} />
                  <Select id="gen-fps" label="Frames" value={controls.fps} options={FRAME_RATES} onChange={(v) => patchControls({ fps: v })} />
                  {project.lane === 'music_video' && scene && !scene.lip_sync && (
                    <Select id="gen-dance" label="Dancing" value={controls.dance || 'auto'}
                      options={[
                        { value: 'auto', label: 'Auto · dance scenes move to the beat' },
                        { value: 'on', label: 'Dance to the beat' },
                        { value: 'off', label: 'No dancing' },
                      ]}
                      onChange={(v) => patchControls({ dance: v })} />
                  )}
                  <label className="sx-field" htmlFor="gen-dur">
                    <span className="sx-field-label">Duration</span>
                    <span className="sx-number">
                      <input id="gen-dur" type="number" min="1" readOnly={scene?.start_ms !== null && scene?.start_ms !== undefined} title={scene?.start_ms !== null && scene?.start_ms !== undefined ? 'Set by your song timing' : undefined} max={videoOption?.max_duration_seconds || 10} value={scene?.duration_seconds || 5}
                        onChange={(e) => scene && patchScene(scene.id, { duration_seconds: Math.max(1, Math.min(Number(videoOption?.max_duration_seconds || 10), Math.round(Number(e.target.value) || 1))) })} />
                      <span>sec</span>
                    </span>
                  </label>
                </div>}
                {advanced && <button type="button" className="sx-btn sx-btn-ghost sx-ready-btn" onClick={checkReadiness} disabled={genState === 'checking' || !videoOption}>
                  <Icon.Shield /> {genState === 'checking' ? 'Checking...' : 'Check readiness (free)'}
                </button>}
                {readiness && (
                  <div className={`sx-readiness ${readiness.ready ? 'is-ready' : 'is-blocked'}`} role="status">
                    <strong>{readiness.ready ? 'Ready to generate' : 'Not ready yet'}</strong>
                    {readiness.totalCredits !== null && <span>{readiness.totalCredits} credits for all scenes · {readiness.balance} available · 0 charged</span>}
                    {readiness.problems.map((p) => <span key={p} className="sx-problem">{p}</span>)}
                  </div>
                )}
                {scene?.versions?.length > 0 && (
                  <div className="sx-takes">
                    <p className="sx-menu-heading">{advanced ? 'Takes' : 'Versions of this scene'}</p>
                    <p className="sx-hint">{advanced ? 'When every scene is ready, use Download at the top to save your finished video. Your takes are kept safely in your project, and your latest finished video is kept as its Final cut.' : 'Every version you make is kept. Approve the one you want in your video. When all scenes are done, press Download at the top.'}</p>
                    {scene.versions.map((v) => (
                      <div key={v.id || v.version} className="sx-take">
                        <span>{advanced ? 'Take' : 'Version'} {v.version}{v.kind === 'lip_sync' ? (v.source_version_id ? ' · lip sync' : ' · sung performance') : ''} · {v.status}</span>
                        {v.approved ? <span className="sx-status is-good">Approved</span> : v.status === 'completed' && <button type="button" className="sx-link-btn" onClick={() => approveTake(v.version)}>Approve</button>}
                      </div>
                    ))}

                  </div>
                )}
              </Section>
            </div>
          ) : (
            <div className="sx-inspector-body sx-assets">
              <label className={`sx-upload ${uploading ? 'is-busy' : ''}`}>
                <input type="file" accept="image/jpeg,image/png,image/webp,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/aac,audio/ogg,audio/flac" onChange={onUpload} disabled={uploading} />
                <Icon.Upload /> {uploading ? 'Uploading...' : 'Upload image or audio'}
                <small>JPG, PNG, WebP, MP3, WAV, AAC, OGG, FLAC · up to 60 MB · private</small>
              </label>
              {assets.length === 0 && <p className="sx-hint">No assets yet. References and audio you upload appear here.</p>}
              <ul className="sx-asset-list">
                {assets.map((a) => (
                  <li key={a.id} className="sx-asset">
                    {a.kind === 'audio' ? <span className="sx-asset-icon"><Icon.Wave /></span> : a.kind === 'motion' ? <span className="sx-asset-icon"><Icon.Camera /></span> : a.preview_url ? <img src={a.preview_url} alt="" referrerPolicy="no-referrer" /> : <span className="sx-asset-icon"><Icon.Folder /></span>}
                    <span className="sx-asset-text"><strong>{a.name}</strong><small>{a.kind === 'motion' ? 'dance clip' : a.kind === 'character' ? 'person in the video' : a.kind}{a.locked ? ' · locked' : ''}</small>
                      {a.kind === 'reference' && a.preview_url && !a.locked && !demoModeEnabled && (
                        personAsk === a.id ? (
                          <span className="sx-asset-person">
                            <small>Use this face in the video? Only if it&apos;s you, or you have their permission.</small>
                            <button type="button" className="sx-btn sx-btn-gold sx-btn-sm" onClick={() => makePerson(a)}>Yes, I have permission</button>
                            <button type="button" className="sx-link-btn" onClick={() => setPersonAsk(null)}>Cancel</button>
                          </span>
                        ) : (
                          <button type="button" className="sx-link-btn" onClick={() => setPersonAsk(a.id)}>This is a person in my video</button>
                        )
                      )}
                    </span>
                    {!a.locked && !demoModeEnabled && (
                      <button type="button" className={`sx-asset-remove ${removingAsset === a.id ? 'is-confirm' : ''}`} onClick={() => onRemoveAsset(a)} onBlur={() => setRemovingAsset((id) => (id === a.id ? null : id))} aria-label={`Remove ${a.name}`}>
                        {removingAsset === a.id ? 'Remove?' : <Icon.Close />}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>

      {/* --------------------------------------------------- flight path */}
      <section className="sx-flight sx-panel" aria-label="Director's Flight Path" data-tour="flight">
        <div className="sx-flight-head">
          <h2><Icon.Route className="sx-gold" /> {advanced ? <>Director&apos;s Flight Path</> : 'Timeline'}</h2>
          <span className="sx-muted">{scenes.length} scenes • {formatClock(total)} total</span>
          {advanced && <div className="sx-legend">
            <span><i className="sx-dot is-good" /> Good{healthCounts.good ? ` (${healthCounts.good})` : ''}</span>
            <span><Icon.Warning className="sx-warn-ico" /> Warning{healthCounts.warning ? ` (${healthCounts.warning})` : ''}</span>
            <span><i className="sx-dot is-issue" /> Continuity Issue{healthCounts.issue ? ` (${healthCounts.issue})` : ''}</span>
          </div>}
          {!advanced && <span className="sx-muted">{scenesDone} of {scenes.length} scenes made</span>}
          {advanced && <label className="sx-zoom">
            <span>Zoom</span>
            <input type="range" min="0.6" max="3" step="0.1" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Timeline zoom" />
            <button type="button" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, +(z + 0.4).toFixed(1)))}><Icon.Plus /></button>
          </label>}
        </div>

        <div className="sx-flight-scroll">
          <div className="sx-flight-track" ref={trackRef} style={zoom > 1 ? { minWidth: `${Math.max(100, total * pxPerSecond)}px` } : undefined}>
            <div className="sx-tiles">
              {scenes.map((s, i) => {
                const h = sceneHealth(s);
                return (
                  <button key={s.id} type="button" className={`sx-tile ${s.id === selectedId ? 'is-active' : ''} ${s.status === 'generating' ? 'is-generating' : ''} ${dragId === s.id ? 'is-dragging' : ''} ${dropIndex === i && dragId && dragId !== s.id ? 'is-drop' : ''}`} style={{ flexGrow: s.duration_seconds, flexBasis: 0 }} onClick={() => selectScene(s.id)}
                    draggable={!songTimed} onDragStart={(e) => onDragStart(e, s.id)} onDragOver={(e) => onDragOver(e, i)} onDrop={(e) => onDrop(e, i)} onDragEnd={onDragEnd} title="Drag to reorder">
                    <span className="sx-tile-img">
                      <Thumb scene={s} />
                      {h === 'warning' && <Icon.Warning className="sx-tile-flag is-warning" />}
                      {h === 'issue' && <Icon.Warning className="sx-tile-flag is-issue" />}
                      {h === 'good' && <i className="sx-tile-flag sx-dot is-good" />}
                      {h === 'pending' && <i className="sx-tile-flag sx-dot is-pending" />}
                      {stepOf(s) === 'done' && <span className="sx-tile-paid" title="Paid for. Refreshing or coming back never charges again.">Paid</span>}
                    </span>
                    <span className="sx-tile-cap">
                      <b>{s.position}</b><strong>{s.title}</strong><span className="sx-tile-dur">{formatClock(s.duration_seconds)}</span>
                    </span>
                    <span className="sx-tile-audio">
                      <Waveform peaks={scenePeaks(s)} progress={s.id === selectedId ? playhead / (sceneSeconds(s) || 1) : -1} />
                      <span className="sx-tile-dur">{formatClock(s.duration_seconds)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="sx-health-bar" role="slider" tabIndex={0} aria-label="Timeline position" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(globalTime)}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seekGlobal(((e.clientX - r.left) / r.width) * total); }}
              onKeyDown={(e) => { if (e.key === 'ArrowRight') seekGlobal(globalTime + 1); if (e.key === 'ArrowLeft') seekGlobal(globalTime - 1); }}>
              {scenes.map((s) => <span key={s.id} className={`sx-health is-${sceneHealth(s)}`} style={{ flexGrow: s.duration_seconds }} />)}
              <span className="sx-playhead" style={{ left: `${total ? (globalTime / total) * 100 : 0}%` }} />
            </div>
            <div className="sx-ruler">
              {rulerMarks(offsets, total, trackWidth).map((o) => <span key={o.id} style={{ left: `${total ? (o.start / total) * 100 : 0}%` }}>{formatClock(o.start)}</span>)}
              <span className="is-end">{formatClock(total)}</span>
            </div>
          </div>
        </div>
      </section>

      {audioAsset && <audio ref={audioRef} src={audioAsset.preview_url} preload="auto" hidden />}
      {/* The next scene's clip loads ahead, so playing through cuts straight to it. */}
      {nextClip && <video key={`pre-${nextClip}`} src={nextClip} preload="auto" muted playsInline hidden aria-hidden="true" />}

      {/* ------------------------------------------------ content check */}
      {activeBlock && !genDialog && (
        <div className="sx-backdrop" role="presentation" onClick={closeBlock}>
          <section className="sx-dialog sx-block" role="dialog" aria-modal="true" aria-labelledby="sx-block-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">Content check{blocks.length > 1 ? ` · 1 of ${blocks.length}` : ''}</p>
            <h2 id="sx-block-title">{activeBlock.title}: {activeBlock.stage === 'result' ? 'withheld and refunded' : "can't be made as written"}</h2>
            <p className="sx-hint">{activeBlock.message.replace(/ See our content policy at \/content-policy\.?$/, '')}</p>
            {activeBlock.severe ? (
              <p className="sx-block-severe">This can never be made on CineXVideo. Read our <a href="/content-policy" target="_blank" rel="noreferrer">content policy</a>.</p>
            ) : activeBlock.target === 'photo' ? (
              <p className="sx-hint">Use a clear head-and-shoulders photo of the same person, fully clothed. Their face stays the same in every scene.</p>
            ) : activeBlock.alternative ? (
              <div className="sx-block-alt">
                <label htmlFor="sx-block-alt">Suggested description <span>{activeBlock.alternative.note}</span></label>
                <textarea id="sx-block-alt" value={blockDraft} onChange={(e) => setBlockDraft(e.target.value)} rows={6} maxLength={5000} />
                <p className="sx-hint">Edit it if you like. Using it replaces this scene&apos;s description, then shows the price before anything is made.</p>
              </div>
            ) : (
              <p className="sx-hint">Change the scene description so it fits our <a href="/content-policy" target="_blank" rel="noreferrer">content policy</a>, then generate again.</p>
            )}
            <div className="sx-dialog-actions">
              {activeBlock.alternative && !activeBlock.severe && activeBlock.target !== 'photo' ? (
                <>
                  <button type="button" className="sx-btn" onClick={editBlocked}>I&apos;ll rewrite it</button>
                  <button type="button" className="sx-btn sx-btn-gold" autoFocus disabled={!blockDraft.trim()} onClick={acceptAlternative}><Icon.Spark /> Use this and continue</button>
                </>
              ) : (
                <>
                  <button type="button" className="sx-btn" onClick={closeBlock}>Close</button>
                  {!activeBlock.severe && <button type="button" className="sx-btn sx-btn-gold" autoFocus onClick={editBlocked}>{activeBlock.target === 'photo' ? 'Change the photo' : 'Edit the description'}</button>}
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {/* --------------------------------------------------- redo dialog */}
      {redoDialog && (
        <div className="sx-backdrop" role="presentation" onClick={() => setRedoDialog(null)}>
          <section className="sx-dialog" role="dialog" aria-modal="true" aria-labelledby="sx-redo-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">Redo</p>
            <h2 id="sx-redo-title">{redoDialog.title}</h2>
            <p className="sx-hint">{redoDialog.whole
              ? 'Every scene is made again, in order, so they still flow into each other. Your current videos stay until the new ones are ready.'
              : 'Your current video stays until the new one is ready. This is the only thing you pay for again: everything else in this episode is already paid.'}</p>
            <dl className="sx-dl">
              {redoDialog.lines.map((l) => (
                <div key={l.id}><dt>Scene {l.n}</dt><dd>{l.what} · {l.credits} credits</dd></div>
              ))}
              <div><dt>Total</dt><dd><strong>{redoDialog.total} credits</strong>{atCost ? ' (at cost)' : ''}</dd></div>
              <div><dt>Your balance</dt><dd>{credits ?? '—'} credits</dd></div>
            </dl>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn sx-btn-ghost" onClick={() => setRedoDialog(null)}>Cancel</button>
              <button type="button" className="sx-btn sx-btn-gold" onClick={confirmRedo} disabled={genState === 'running'}>Redo for {redoDialog.total} credits</button>
            </div>
          </section>
        </div>
      )}

      {/* ------------------------------------------------ confirm dialog */}
      {genDialog && (
        <div className="sx-backdrop" role="presentation" onClick={() => setGenDialog(null)}>
          <section className="sx-dialog" role="dialog" aria-modal="true" aria-labelledby="sx-gen-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">{advanced ? 'Final confirmation' : 'Check the price'}</p>
            <h2 id="sx-gen-title">{project?.lane !== 'music_video' && genDialog.autoMove && genDialog.scope === 'all' && genDialog.full && genDialog.step !== 'fallback'
              ? 'Make my episode?'
              : genDialog.step === 'fallback'
              ? 'Singing model busy · use the two-step method?'
              : genDialog.step === 'still'
              ? (advanced ? 'Step 1 · Make the stills first?' : 'Make a preview picture?')
              : atCost ? 'Step 2 · Animate at cost?' : advanced ? 'Step 2 · Animate the approved stills?' : 'Make it move?'}</h2>
            <p className="sx-hint">{genDialog.step === 'fallback'
              ? `The one-step singing model stayed busy after several automatic retries, so nothing was charged. The two-step method animates your approved still, then lip syncs it to the vocal. It costs more, but you get your scene now.${genDialog.skipped ? ` ${genDialog.skipped} longer scene${genDialog.skipped === 1 ? '' : 's'} can only use the one-step model; try ${genDialog.skipped === 1 ? 'it' : 'them'} again in a few minutes.` : ''}`
              : genDialog.step === 'still'
              ? 'You get one picture of the first moment of the scene. Pictures cost a few credits, so you can fix faces and framing before paying for video.'
              : 'Your approved picture becomes a moving video. Sung scenes are performed in one step with lip sync built in, timed to your song.'}</p>
            <div className="sx-scope" role="radiogroup" aria-label="What to generate">
              {genDialog.step !== 'fallback' && (
              <button type="button" role="radio" aria-checked={genDialog.scope === 'scene'} className={genDialog.scope === 'scene' ? 'is-active' : ''} onClick={() => setGenDialog((d) => ({ ...d, scope: 'scene' }))}>
                <strong>This scene</strong><span>{scene?.title} · {genDialog.total + (genDialog.autoMove && genDialog.step === 'still' ? genDialog.parts?.[scene?.id]?.then?.total || 0 : 0)} credits{genDialog.autoMove && genDialog.step === 'still' && genDialog.parts?.[scene?.id]?.then ? ' · picture and video' : ''}</span>
              </button>
              )}
              {genDialog.autoMove && genDialog.full && genDialog.step !== 'fallback' ? (
              <button type="button" role="radio" aria-checked={genDialog.scope === 'all'} className={genDialog.scope === 'all' ? 'is-active' : ''} onClick={() => setGenDialog((d) => ({ ...d, scope: 'all' }))}>
                <strong>{project?.lane !== 'music_video' ? `Make my episode · ${genDialog.full.ids.length} scene${genDialog.full.ids.length === 1 ? '' : 's'}` : `Everything not made yet · ${genDialog.full.ids.length} scene${genDialog.full.ids.length === 1 ? '' : 's'}`}</strong><span>{genDialog.full.total} credits{project?.lane !== 'music_video' ? ' · one price for every picture and video. Pay once: coming back or refreshing never charges again' : ` · ${genDialog.full.pictures ? `${genDialog.full.pictures} pictures, then ` : ''}every video, one after another`}</span>
              </button>
              ) : (
              <button type="button" role="radio" aria-checked={genDialog.scope === 'all'} className={genDialog.scope === 'all' ? 'is-active' : ''} onClick={() => setGenDialog((d) => ({ ...d, scope: 'all' }))}>
                <strong>{genDialog.step === 'still' ? `All ${genDialog.all.ids.length} scenes without an approved picture` : genDialog.step === 'fallback' ? `${genDialog.all.ids.length} busy scene${genDialog.all.ids.length === 1 ? '' : 's'}` : `All ${genDialog.all.ids.length} approved scenes`}</strong><span>{genDialog.all.total} credits</span>
              </button>
              )}
            </div>
            {genDialog.step !== 'fallback' && (
              <label className="sx-toggle sx-match-toggle">
                <input type="checkbox" checked={!genDialog.autoMove} onChange={(e) => { writeReviewEach(e.target.checked); setGenDialog((d) => ({ ...d, autoMove: !e.target.checked })); }} />
                <span>Ask me to approve each picture before it moves{genDialog.autoMove ? ' (off: it all runs by itself)' : ''}</span>
              </label>
            )}
            <dl className="sx-dl">
              <div><dt>Time to make</dt><dd>{genDialog.autoMove && genDialog.scope === 'all' && genDialog.full && genDialog.step !== 'fallback'
                ? `${runEstimate({ step: 'full', count: genDialog.full.ids.length, pictures: genDialog.full.pictures, lipCount: genDialog.full.lipCount })} for all ${genDialog.full.ids.length}`
                : genDialog.scope === 'all'
                ? `${runEstimate({ step: genDialog.step, count: genDialog.all.ids.length, lipCount: genDialog.all.ids.filter((id) => genDialog.parts?.[id]?.lip > 0).length })} for all ${genDialog.all.ids.length}`
                : runEstimate({ step: genDialog.step, count: 1, lipCount: genDialog.parts?.[scene?.id]?.lip > 0 ? 1 : 0 })} · you can leave the page; it picks up when you return</dd></div>
              <div><dt>{advanced ? 'Maximum debit' : 'Most this can cost'}</dt><dd>{genDialog.autoMove && genDialog.scope === 'all' && genDialog.full && genDialog.step !== 'fallback' ? genDialog.full.total : genDialog.scope === 'all' ? genDialog.all.total : genDialog.total + (genDialog.autoMove && genDialog.step === 'still' ? genDialog.parts?.[scene?.id]?.then?.total || 0 : 0)} credits{atCost ? ' (at cost)' : ''}</dd></div>
              <div><dt>Your balance</dt><dd>{credits ?? '—'} credits</dd></div>
              {genDialog.step !== 'still' && <div><dt>Video quality</dt><dd>{TIER_LABEL[vi.video_tier] || 'Standard'}{advanced && videoOption?.label ? ` · ${videoOption.label}` : ''}</dd></div>}
              {genDialog.step === 'still' && (genDialog.parts?.[scene?.id]?.fix > 0) && (
                <div><dt>Sign fix</dt><dd>Included in the maximum: +{genDialog.parts[scene.id].fix} credits per still, charged only if its sign lettering has to be corrected</dd></div>
              )}
              {genDialog.step === 'still' && (genDialog.scope === 'all' ? genDialog.all.ids.some((id) => genDialog.parts?.[id]?.match) : genDialog.parts?.[scene?.id]?.match) && (
                <div><dt>Characters</dt><dd>Kept the same as in your first approved picture</dd></div>
              )}
              {genDialog.step !== 'still' && (genDialog.scope === 'all' ? genDialog.all.performed > 0 : genDialog.parts?.[scene?.id]?.perform) && (
                <div><dt>Sung performances</dt><dd>{genDialog.scope === 'all' ? `${genDialog.all.performed} scenes · lip sync included` : 'Lip sync included'}</dd></div>
              )}
              {genDialog.step !== 'still' && (genDialog.scope === 'all' ? genDialog.all.danced > 0 : genDialog.parts?.[scene?.id]?.dance) && (
                <div><dt>Dance shots</dt><dd>{genDialog.scope === 'all' ? `${genDialog.all.danced} scene${genDialog.all.danced === 1 ? '' : 's'} · moves timed to your song's beat` : "Moves timed to your song's beat"}</dd></div>
              )}
              {genDialog.plan && !atCost && (genDialog.scope === 'all' ? genDialog.all.list > genDialog.all.total : genDialog.parts?.[scene?.id]?.list > genDialog.total) && (
                <div><dt>Subscriber price</dt><dd>You save {(genDialog.scope === 'all' ? genDialog.all.list - genDialog.all.total : genDialog.parts[scene.id].list - genDialog.total).toLocaleString()} credits on your plan</dd></div>
              )}
              {genDialog.waiting > 0 && genDialog.scope === 'all' && (
                <div><dt>Not included</dt><dd>{genDialog.waiting} scene{genDialog.waiting === 1 ? '' : 's'} still need an approved picture</dd></div>
              )}
              {(genDialog.scope === 'all' ? genDialog.all.lip > 0 : genDialog.parts?.[scene?.id]?.lip > 0) && (
                <div><dt>Includes lip sync</dt><dd>{genDialog.scope === 'all' ? `${genDialog.all.synced} sung scenes · ${genDialog.all.lip} credits` : `${genDialog.parts[scene.id].lip} credits`}</dd></div>
              )}
            </dl>
            <p className="sx-hint">{atCost
              ? 'Super admin pricing: you pay the provider cost plus card fees, no markup, from purchased credits only. You are charged the actual cost when it is lower. Failed scenes are refunded.'
              : advanced ? 'Credits are reserved first and settled on completion. Failed scenes are refunded automatically.' : 'You pay only for what is made. If something fails, your credits come back automatically.'}</p>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn" autoFocus onClick={() => setGenDialog(null)}>Cancel</button>
              <button type="button" className="sx-btn sx-btn-gold" onClick={confirmGenerate}><Icon.Spark /> {genDialog.step === 'still' ? (advanced ? 'Make stills' : 'Make picture') : genDialog.step === 'fallback' ? 'Use two-step' : advanced ? 'Animate' : 'Make it move'}</button>
            </div>
          </section>
        </div>
      )}

      {lipDialog && (
        <div className="sx-backdrop" role="presentation" onClick={() => setLipDialog(null)}>
          <section className="sx-dialog" role="dialog" aria-modal="true" aria-labelledby="sx-lip-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">Lip sync</p>
            <h2 id="sx-lip-title">Lip sync take {lipDialog.version} to the vocal?</h2>
            <dl className="sx-dl">
              <div><dt>Maximum debit</dt><dd>{lipDialog.credits} credits{atCost ? ' (at cost)' : ''}</dd></div>
              <div><dt>Your balance</dt><dd>{credits ?? '—'} credits</dd></div>
            </dl>
            <p className="sx-hint">The mouth is re-animated to this scene&apos;s exact slice of your song, with the vocal separated from the beat. The result is a new take; your original stays. Failed lip syncs are refunded automatically.</p>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn" autoFocus onClick={() => setLipDialog(null)}>Cancel</button>
              <button type="button" className="sx-btn sx-btn-gold" onClick={confirmLipSync}><Icon.Spark /> Start lip sync</button>
            </div>
          </section>
        </div>
      )}

      {deleteDialog && (
        <div className="sx-backdrop" role="presentation" onClick={() => setDeleteDialog(null)}>
          <section className="sx-dialog" role="alertdialog" aria-modal="true" aria-labelledby="sx-del-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">Delete scene</p>
            <h2 id="sx-del-title">Delete “{deleteDialog.title}”?</h2>
            <p className="sx-hint">{deleteDialog.takes ? `This scene has ${deleteDialog.takes} generated take${deleteDialog.takes > 1 ? 's' : ''}. They will be permanently removed with it. Credits already spent are not refunded.` : 'This scene has no generated takes. The rest of your film is renumbered automatically.'}</p>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn" autoFocus onClick={() => setDeleteDialog(null)}>Keep scene</button>
              <button type="button" className="sx-btn sx-btn-danger" onClick={() => removeScene(deleteDialog.id, true)}>Delete scene</button>
            </div>
          </section>
        </div>
      )}

      {projectDelete && (
        <div className="sx-backdrop" role="presentation" onClick={() => { if (!projectDelete.busy) setProjectDelete(null); }}>
          <section className="sx-dialog" role="alertdialog" aria-modal="true" aria-labelledby="sx-del-project-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">Delete project</p>
            <h2 id="sx-del-project-title">Delete “{project.title || 'Untitled project'}”?</h2>
            <p className="sx-hint">All {scenes.length} scene{scenes.length === 1 ? '' : 's'}, with their pictures and videos, are removed for good. This cannot be undone, and credits already spent are not refunded. Download anything you want to keep first.</p>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn" autoFocus disabled={projectDelete.busy} onClick={() => setProjectDelete(null)}>Keep project</button>
              <button type="button" className="sx-btn sx-btn-danger" disabled={projectDelete.busy} onClick={removeProject}>{projectDelete.busy ? 'Deleting...' : 'Delete project'}</button>
            </div>
          </section>
        </div>
      )}

      {helpOpen && (
        <div className="sx-backdrop" role="presentation" onClick={() => setHelpOpen(false)}>
          <section className="sx-dialog" role="dialog" aria-modal="true" aria-labelledby="sx-help-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">Studio help</p>
            <h2 id="sx-help-title">How the studio works</h2>
            <p className="sx-menu-heading">Keyboard shortcuts</p>
            <dl className="sx-keys">
              {SHORTCUTS.map(([k, label]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{label}</dd></div>)}
            </dl>
            <p className="sx-hint">Each scene takes three steps: describe it, make a preview picture, then make it move. You always see the price first, and failed scenes are refunded. Press Advanced at the top for camera, model and continuity controls.</p>
            <p className="sx-hint">Drag scenes in the list or the timeline to reorder them. The AI Director runs on purchased credits and charges only for what it uses (usually a few cents). Failed requests are never charged.</p>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn" onClick={() => { setHelpOpen(false); setTourOpen(true); }}>Replay the tour</button>
              <button type="button" className="sx-btn sx-btn-gold" autoFocus onClick={() => setHelpOpen(false)}>Got it</button>
            </div>
          </section>
        </div>
      )}

      {watch && (
        <div className="sx-backdrop" role="presentation" onClick={() => { if (watch.phase !== 'rendering') closeWatch(); }}>
          <section className="sx-dialog sx-watch" role="dialog" aria-modal="true" aria-labelledby="sx-watch-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">Your video</p>
            <h2 id="sx-watch-title">{watch.phase === 'ready' ? 'Watch it from start to finish' : watch.phase === 'error' ? 'Something went wrong' : 'Editing your scenes together...'}</h2>
            {watch.phase === 'rendering' && (
              <>
                <p className="sx-hint">Joining every scene on your song, smoothing each cut and matching the colour so it plays as one film. This is free and takes about a minute.</p>
                <div className="sx-export-bar" aria-hidden="true"><span className={watch.progress ? '' : 'is-indeterminate'} style={watch.progress ? { width: `${Math.round(watch.progress * 100)}%` } : undefined} /></div>
              </>
            )}
            {watch.phase === 'ready' && <video className="sx-watch-video" src={watch.url} controls autoPlay playsInline />}
            {watch.phase === 'error' && <p className="sx-hint">{watch.error}</p>}
            <div className="sx-dialog-actions">
              {watch.phase !== 'rendering' && <button type="button" className="sx-btn" onClick={closeWatch}>Close</button>}
              {watch.phase === 'ready' && <button type="button" className="sx-btn sx-btn-gold" onClick={() => { closeWatch(); openExport(); }}>Download</button>}
              {watch.phase === 'error' && <button type="button" className="sx-btn sx-btn-ghost" onClick={() => { closeWatch(); playSequence(); }}>Play scene by scene</button>}
            </div>
          </section>
        </div>
      )}

      {exportState.open && (
        <div className="sx-backdrop" role="presentation" onClick={() => { if (!exportBusy) closeExport(); }}>
          <section className="sx-dialog sx-export" role="dialog" aria-modal="true" aria-labelledby="sx-export-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">{exportState.scene ? 'One scene' : 'Finished video'}</p>
            <h2 id="sx-export-title">{exportState.scene ? `Download ${exportState.scene.label}` : 'Get your video'}</h2>
            {exportState.phase === 'quoting' && <p className="sx-hint">Checking your scenes...</p>}
            {exportState.phase === 'choose' && exportState.demo && (
              <div className="sx-readiness is-blocked" role="status">
                <strong>Demo preview only</strong>
                <span>Rendering and downloads are unavailable in demo mode. No credits will be charged.</span>
                <button type="button" className="sx-btn" onClick={closeExport}>Close</button>
              </div>
            )}
            {exportState.phase === 'choose' && !exportState.demo && (
              <>
                {exportState.free && !exportState.free.ready && (
                  <div className="sx-readiness is-blocked" role="status">
                    <strong>Finish every scene first</strong>
                    {exportState.free.missing.map((m) => <span key={m} className="sx-problem">{m} needs a generated take</span>)}
                  </div>
                )}
                {exportState.free?.unsynced?.length > 0 && (
                  <div className="sx-readiness is-blocked" role="status">
                    <strong>Some sung scenes are not lip-synced yet</strong>
                    {exportState.free.unsynced.map((m) => <span key={m} className="sx-problem">{m}</span>)}
                  </div>
                )}
                {exportState.error && <div className="sx-readiness is-blocked" role="alert"><strong>{exportState.error}</strong>{exportState.needsCredits && <Link href="/account?buy=1" className="sx-link-btn">Buy credits</Link>}</div>}

                <p className="sx-menu-heading">1 · Save to</p>
                <div className="sx-dest-list">
                  <label className="sx-dest">
                    <input type="checkbox" checked={destinations.device} onChange={(e) => setDestinations((d) => ({ ...d, device: e.target.checked }))} />
                    <span className="sx-dest-text"><strong>This device</strong><small>Mac, PC, iPhone, iPad or Android Downloads</small></span>
                  </label>
                  {googleDriveAvailable && (
                    <div className="sx-dest">
                      <input type="checkbox" aria-label="Save to Google Drive" checked={destinations.drive} disabled={!cloud.drive} onChange={(e) => setDestinations((d) => ({ ...d, drive: e.target.checked }))} />
                      <span className="sx-dest-text"><strong>Google Drive</strong><small>{cloud.drive ? 'Connected · saves to My Drive › CineXVideo' : 'Only the files CineXVideo saves, nothing else'}</small></span>
                      <button type="button" className="sx-btn sx-btn-ghost sx-dest-btn" disabled={cloud.busy === 'drive'} onClick={() => toggleCloud('drive')}>{cloud.busy === 'drive' ? 'Connecting...' : cloud.drive ? 'Disconnect' : 'Connect'}</button>
                    </div>
                  )}
                  {dropboxAvailable && (
                    <div className="sx-dest">
                      <input type="checkbox" aria-label="Save to Dropbox" checked={destinations.dropbox} disabled={!cloud.dropbox} onChange={(e) => setDestinations((d) => ({ ...d, dropbox: e.target.checked }))} />
                      <span className="sx-dest-text"><strong>Dropbox</strong><small>{cloud.dropbox ? 'Connected · saves to Apps › CineXVideo' : 'Only its own CineXVideo folder, nothing else'}</small></span>
                      <button type="button" className="sx-btn sx-btn-ghost sx-dest-btn" disabled={cloud.busy === 'dropbox'} onClick={() => toggleCloud('dropbox')}>{cloud.busy === 'dropbox' ? 'Connecting...' : cloud.dropbox ? 'Disconnect' : 'Connect'}</button>
                    </div>
                  )}
                </div>

                {!exportState.scene && lyricPicker}

                <p className="sx-menu-heading">2 · Choose your version</p>
                <div className="sx-export-options">
                  <button type="button" className="sx-export-option" disabled={!exportState.free?.ready} onClick={() => runExport(false)}>
                    <span className="sx-export-preview is-watermarked" aria-hidden="true"><i className="sx-wm-logo"><Logo /></i><i className="sx-wm-name">CINEXVIDEO</i></span>
                    <strong>With watermark</strong>
                    <span>Small logo top right, CINEXVIDEO bottom right</span>
                    <em className="sx-export-price">Free</em>
                  </button>
                  <button type="button" className="sx-export-option is-premium" disabled={!exportState.clean?.ready} onClick={() => runExport(true)}>
                    <span className="sx-export-preview" aria-hidden="true" />
                    <strong>No watermark</strong>
                    <span>{exportState.clean?.already_paid ? (exportState.scene ? 'Already paid for this scene' : 'Already paid for this cut') : 'Paid with purchased credits'}</span>
                    <em className="sx-export-price">
                      {exportState.clean ? (exportState.clean.credits_required ? `${exportState.clean.credits_required} credits · $${(exportState.clean.credits_required / 100).toFixed(2)}` : 'Included') : exportState.cleanError ? 'Not available right now' : '...'}
                    </em>
                  </button>
                </div>
                {exportState.scene
                  ? <p className="sx-hint">Full HD MP4 of this scene exactly as made, with its own sound. It starts on the last frame of the scene before it and ends on the first frame of the next, so scenes posted one by one play on seamlessly. With the watermark it&apos;s free. Without it, a scene costs 20 credits, never more in total than the whole episode, and nothing if you already bought this episode without the watermark. Credits are charged only when it&apos;s ready, and downloading the same take again within 7 days is free.</p>
                  : <>
                    <p className="sx-hint">Full HD MP4 (1080p), with your uploaded track as the soundtrack. Credits are charged only when the video is ready, and downloading the same cut again within 7 days is free. Your latest video is kept below as this project&apos;s Final cut; each new download replaces it.</p>
                    {finalCutStale && <p className="sx-hint sx-finalcut-wait">Your scenes or lyrics have changed since this Final cut was saved. Download again to get the new version.</p>}
                    <FinalCutCard finalCut={project?.final_cut} />
                  </>}
              </>
            )}
            {(exportState.phase === 'rendering' || exportState.phase === 'downloading') && (
              <div className="sx-export-progress" role="status" aria-live="polite">
                <div className="sx-export-bar"><span style={{ width: exportState.phase === 'downloading' ? `${Math.round(exportState.progress * 100)}%` : undefined }} className={exportState.phase === 'rendering' ? 'is-indeterminate' : ''} /></div>
                <strong>{exportState.phase === 'rendering' ? 'Rendering your video...' : `Receiving your video... ${Math.round(exportState.progress * 100)}%`}</strong>
                <span className="sx-hint">{exportState.phase === 'rendering' ? 'Joining your scenes, adding your soundtrack and finishing the picture. This usually takes under a minute, or a few minutes with lyrics on screen. Keep this tab open.' : 'Almost there.'}</span>
              </div>
            )}
            {(exportState.phase === 'delivering' || exportState.phase === 'done') && (
              <div className="sx-export-progress" role="status" aria-live="polite">
                <strong>{exportState.phase === 'done' ? <><Icon.CheckCircle /> Your video is ready</> : 'Saving your video...'}</strong>
                <span className="sx-hint">{exportState.result?.name} · {((exportState.result?.size || 0) / 1048576).toFixed(1)} MB{exportState.result?.credits ? ` · ${exportState.result.credits} credits used` : ''}</span>
                <ul className="sx-deliveries">
                  {(exportState.deliveries || []).map((d) => (
                    <li key={d.key} className={`is-${d.status}`}>
                      <span>{DEST_LABEL[d.key]}</span>
                      {d.status === 'working' && d.key !== 'device' && <span className="sx-export-bar is-small"><span style={{ width: `${Math.round(d.progress * 100)}%` }} /></span>}
                      {d.status === 'done' && (d.link ? <a href={d.link} target="_blank" rel="noopener noreferrer" className="sx-link-btn">Open</a> : <span className="sx-status is-good">Saved</span>)}
                      {d.status === 'failed' && <span className="sx-problem">{d.error}</span>}
                      {d.status === 'waiting' && <span className="sx-hint">Waiting</span>}
                    </li>
                  ))}
                </ul>
                {exportState.phase === 'done' && <span className="sx-hint">On iPhone and iPad, device downloads go to Files › Downloads. On Android, to Downloads. On Mac and Windows, to your Downloads folder.</span>}
                {exportState.phase === 'done' && !exportState.scene && <FinalCutCard finalCut={project?.final_cut} justSaved />}
              </div>
            )}
            <div className="sx-dialog-actions">
              {exportState.phase === 'done' && renderedFile.current && (
                <button type="button" className="sx-btn" onClick={() => saveBlobToDevice(renderedFile.current.blob, renderedFile.current.name)}><Icon.Download /> Save to this device again</button>
              )}
              <button type="button" className="sx-btn sx-btn-gold" disabled={exportBusy} onClick={closeExport}>{exportState.phase === 'done' ? 'Done' : 'Close'}</button>
            </div>
          </section>
        </div>
      )}

      <StudioTour open={tourOpen} onClose={() => setTourOpen(false)} />

      {toast && <div className="sx-toast" role="status" aria-live="polite">{toast}</div>}
    </main>
  );
}
