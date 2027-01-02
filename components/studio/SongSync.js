'use client';

// Song Sync: lyrics -> exact line timing -> scenes cut to the song.
// Lives in the Studio inspector. Timing is charged in purchased credits and
// always quoted first; reviewing, editing and building scenes are free.

import { useEffect, useMemo, useRef, useState } from 'react';
import { autoCastFromPhotos } from '../../lib/music/cast.js';
import {
  buildScenesFromSong,
  getDirectorPricing,
  getMusicSync,
  getVideoTiers,
  saveLyrics,
  saveLyricTiming,
  saveSongConcept,
  timeLyrics,
  updateProject,
  writeSongConcept,
} from '@/lib/cinexvideo-client';
import AskAiDirectorButton from '@/components/AskAiDirectorButton';

const TIER_FALLBACK = [
  { id: 'budget', label: 'Budget' },
  { id: 'standard', label: 'Standard' },
  { id: 'premium', label: 'Premium' },
  { id: 'best', label: 'Best' },
];

function clock(ms) {
  const t = Math.max(0, Number(ms) || 0) / 1000;
  const m = Math.floor(t / 60);
  const s = (t - m * 60).toFixed(2).padStart(5, '0');
  return `${m}:${s}`;
}

function songDuration(url) {
  return new Promise((resolve) => {
    if (!url) { resolve(0); return; }
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => resolve(Number.isFinite(a.duration) ? Math.round(a.duration * 1000) : 0);
    a.onerror = () => resolve(0);
    a.src = url;
  });
}

const TIMING_STALE_MS = 20 * 60 * 1000;
const POLL_MS = 5000;
const isTimingRunning = (m) => m?.timing?.status === 'running' && Date.now() - Date.parse(m.timing.started_at || 0) < TIMING_STALE_MS;

const isSinger = (c) => (c?.role || 'singer') === 'singer';

function castSummary(cast) {
  if (!cast?.length) return '';
  const names = (list) => list.map((c) => c.label).join(' and ');
  const singers = cast.filter(isSinger);
  const backing = cast.filter((c) => !isSinger(c));
  return ` · ${singers.length} ${singers.length === 1 ? 'singer' : 'singers'} (${names(singers)})${backing.length ? ` · backing chant: ${names(backing)}` : ''}`;
}

const MAX_SINGERS = 4;

export default function SongSync({ project, audioAsset, demo = false, onRefresh, onToast, onCharged, onUpload, onAddFace, faces = [], lyricPicker = null }) {
  const music = project?.music || null;
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState('');
  const [lyricsDraft, setLyricsDraft] = useState('');
  const [review, setReview] = useState(null); // { lines, cast }
  const [confirmTime, setConfirmTime] = useState(false);
  const [confirmBuild, setConfirmBuild] = useState(false);
  const [resolution, setResolution] = useState('1080p');
  // Full HD by default: 720p b-roll looked soft next to the sung shots.
  const [brollResolution, setBrollResolution] = useState('1080p');
  // Video quality for this project (changeable any time; applies to new takes).
  const [tiers, setTiers] = useState(null);
  const [tier, setTier] = useState(project?.visual_identity?.video_tier || 'standard');
  const [savingTier, setSavingTier] = useState(false);
  const [listening, setListening] = useState(false);
  const [stars, setStars] = useState(null); // editable copy of the singers
  const [storyNotes, setStoryNotes] = useState('');
  const [storyDraft, setStoryDraft] = useState(null);
  const [storyPrice, setStoryPrice] = useState(null);
  const [confirmStory, setConfirmStory] = useState(false);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [takeoverAsk, setTakeoverAsk] = useState(false);
  const [takeoverPrice, setTakeoverPrice] = useState(null);
  const player = useRef(null);
  const stopAt = useRef(0);
  const polling = useRef(false);

  const step = !audioAsset ? 'song' : !project?.has_lyrics ? 'lyrics' : !music?.lines?.length ? 'time' : !music.confirmed ? 'review' : !music.built_at ? 'build' : 'done';

  useEffect(() => {
    if (demo) return undefined;
    let live = true;
    getVideoTiers().then((d) => { if (live) setTiers(d?.tiers || []); }).catch(() => { if (live) setTiers([]); });
    return () => { live = false; };
  }, [demo]);
  useEffect(() => { setTier(project?.visual_identity?.video_tier || 'standard'); }, [project?.id, project?.visual_identity?.video_tier]);

  async function chooseTier(next) {
    const before = tier;
    setTier(next);
    if (demo || !project?.id) return;
    setSavingTier(true);
    try {
      await updateProject(project.id, { visual_identity: { video_tier: next } });
      onToast?.(next === 'best' ? 'Best quality on: every new shot is made in Full HD with the top video model. Singing shots keep their lip sync.' : 'Video quality saved. It applies to shots you make from now on.');
      onRefresh?.();
    } catch (err) {
      setTier(before);
      onToast?.(err?.message || 'Video quality could not be saved. Try again.');
    } finally {
      setSavingTier(false);
    }
  }

  useEffect(() => {
    let live = true;
    if (demo || !project?.id || !audioAsset) return undefined;
    (async () => {
      const ms = music?.duration_ms || (await songDuration(audioAsset.preview_url));
      try {
        const data = await getMusicSync(project.id, ms);
        if (live) setInfo({ ...data, duration_ms: ms });
      } catch { /* panel still works without the quote */ }
    })();
    return () => { live = false; };
  }, [demo, project?.id, audioAsset?.id, music?.duration_ms, music?.timed_at]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fresh copy of the cast whenever the saved one changes.
  // The creator's photos fill in the artists when none has a photo yet
  // (shown here first, saved with Save artists or when the Director starts).
  useEffect(() => {
    setStars(music?.cast ? autoCastFromPhotos(music.cast, faces) : null);
  }, [JSON.stringify(music?.cast || null), faces.map((f) => f.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (demo || !music?.confirmed || storyPrice) return;
    getDirectorPricing().then((p) => { setStoryPrice(p?.song_concept || null); setTakeoverPrice(p?.song_takeover || null); }).catch(() => {});
  }, [demo, music?.confirmed, storyPrice]);

  const lowConfidence = useMemo(() => (music?.lines || []).filter((l) => l.confidence < 0.5).length, [music]);

  async function run(label, fn) {
    if (busy) return;
    setBusy(label);
    try { await fn(); } catch (error) { onToast?.(error.message || 'That did not work. Please try again.'); } finally { setBusy(''); }
  }

  const submitLyrics = () => run('lyrics', async () => {
    if (!lyricsDraft.trim()) { onToast?.('Paste your lyrics first.'); return; }
    await saveLyrics(project.id, lyricsDraft);
    onToast?.('Lyrics saved. Next, time them to your song.');
    await onRefresh?.();
  });

  // Listening runs on the server in the background; wait for it here.
  async function waitForTiming() {
    if (polling.current) return;
    polling.current = true;
    setListening(true);
    try {
      const until = Date.now() + TIMING_STALE_MS;
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        let data;
        try { data = await getMusicSync(project.id); } catch { continue; }
        const m = data?.music;
        if (isTimingRunning(m)) continue;
        await onRefresh?.();
        if (m?.timing?.status === 'done') {
          onCharged?.(m.timing.credits || 0);
          const flagged = (m.lines || []).filter((l) => l.confidence < 0.5).length;
          onToast?.(`Every line is timed (${m.timing.credits || 0} credits).${flagged ? ` ${flagged} line${flagged > 1 ? 's' : ''} to check.` : ''} Review the timing before building scenes.`);
          openReview(m);
        } else if (m?.timing?.status === 'failed') {
          onToast?.(m.timing.message || 'Your song could not be timed right now. You were not charged.');
        }
        return;
      }
      onToast?.('Timing is taking longer than expected. Refresh the page in a few minutes.');
    } finally {
      polling.current = false;
      setListening(false);
    }
  }

  useEffect(() => {
    if (!demo && project?.id && isTimingRunning(music)) waitForTiming();
  }, [demo, project?.id, music?.timing?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const startTiming = () => run('time', async () => {
    setConfirmTime(false);
    await timeLyrics(project.id, info?.timing_credits);
    waitForTiming();
  });

  const timingBusy = listening || busy === 'time' || isTimingRunning(music);

  function timingControl(again) {
    if (timingBusy) {
      return (
        <p className="sx-hint" role="status" aria-live="polite">
          Listening to your song and timing every line. This takes about 2 to 4 minutes; you can keep working.
        </p>
      );
    }
    if (!confirmTime) {
      return (
        <button type="button" className={`sx-btn ${again ? 'sx-btn-ghost' : 'sx-btn-gold'}`} onClick={() => setConfirmTime(true)} disabled={!info?.timing_credits || Boolean(busy)}>
          {info?.timing_credits ? `${again ? 'Time again' : 'Time my lyrics'} · ${info.timing_credits} credits` : 'Pricing...'}
        </button>
      );
    }
    return (
      <div className="sx-readiness" role="group" aria-label="Confirm lyric timing">
        <strong>{again ? 'Time your song again' : 'Time your lyrics'} for {info.timing_credits} credits (${(info.timing_credits / 100).toFixed(2)})?</strong>
        <span>{again ? 'This replaces the current timing and any line edits. ' : ''}Paid with purchased credits. If timing fails you are not charged.</span>
        <div className="sx-dialog-actions">
          <button type="button" className="sx-btn" onClick={() => setConfirmTime(false)}>Cancel</button>
          <button type="button" className="sx-btn sx-btn-gold" onClick={startTiming} disabled={Boolean(busy)}>Confirm</button>
        </div>
      </div>
    );
  }

  function openReview(m = music) {
    if (!m?.lines) return;
    setReview({ lines: m.lines.map((l) => ({ ...l })), cast: (m.cast || []).map((c) => ({ ...c })) });
  }

  function playLine(line) {
    const el = player.current;
    if (!el) return;
    el.currentTime = Math.max(0, line.start_ms / 1000 - 0.05);
    stopAt.current = line.end_ms / 1000 + 0.1;
    el.play().catch(() => {});
  }

  function patchLine(i, patch) {
    setReview((r) => ({ ...r, lines: r.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));
  }

  const saveReview = (confirmed) => run('save', async () => {
    await saveLyricTiming(project.id, { lines: review.lines.map(({ start_ms, end_ms, vocalist }) => ({ start_ms, end_ms, vocalist })), cast: review.cast, confirmed });
    if (confirmed) setReview(null);
    onToast?.(confirmed ? 'Timing confirmed. Build your scenes from the song.' : 'Timing saved.');
    await onRefresh?.();
  });

  const build = (replaceTakes, { skipChecks = false } = {}) => run('build', async () => {
    // Ask (never block): scenes built without the artists or the story fall
    // back to made-up people and generic shots.
    if (!skipChecks && !replaceTakes && (needsStars || !music?.concept)) { setConfirmSkip(true); return; }
    setConfirmSkip(false);
    if (starsChanged) await saveLyricTiming(project.id, { lines: music.lines.map(({ start_ms, end_ms, vocalist }) => ({ start_ms, end_ms, vocalist })), cast: stars, confirmed: true });
    try {
      const r = await buildScenesFromSong(project.id, { replaceTakes, resolution, brollResolution });
      setConfirmBuild(false);
      onToast?.(`${r.scenes} scenes built from your song. ${r.lip_sync_scenes} are lip-synced to the vocals.`);
      await onRefresh?.();
    } catch (error) {
      if (error.data?.code === 'has_takes') { setConfirmBuild(true); return; }
      throw error;
    }
  });

  const singerRows = (stars || []).filter(isSinger);
  const starsChanged = JSON.stringify(stars || []) !== JSON.stringify(music?.cast || []);
  const needsStars = singerRows.length > 0 && singerRows.every((c) => !c.face_asset_id && !String(c.description || '').trim());

  function patchStar(key, patch) {
    setStars((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  }

  function addStar() {
    setStars((list) => {
      let n = 2;
      while (list.some((c) => c.key === `artist-${n}`)) n += 1;
      return [...list, { key: `artist-${n}`, label: `Artist ${list.filter(isSinger).length + 1}`, role: 'singer', description: '', face_asset_id: null }];
    });
  }

  const saveStars = () => run('stars', async () => {
    await saveLyricTiming(project.id, { lines: music.lines.map(({ start_ms, end_ms, vocalist }) => ({ start_ms, end_ms, vocalist })), cast: stars, confirmed: true });
    onToast?.('Your artists are saved. They are the main characters in every scene.');
    await onRefresh?.();
  });

  const writeStory = () => run('story', async () => {
    setConfirmStory(false);
    if (starsChanged) await saveLyricTiming(project.id, { lines: music.lines.map(({ start_ms, end_ms, vocalist }) => ({ start_ms, end_ms, vocalist })), cast: stars, confirmed: true });
    const r = await writeSongConcept(project.id, { notes: storyNotes });
    if (r?.credits_charged) onCharged?.(r.credits_charged);
    setStoryDraft(null);
    onToast?.('Your video story is written. Read it, change anything, then build your scenes.');
    await onRefresh?.();
  });

  const saveStory = () => run('story-save', async () => {
    await saveSongConcept(project.id, { story: storyDraft });
    setStoryDraft(null);
    onToast?.('Story saved.');
    await onRefresh?.();
  });

  // The Director takes over only after the creator says yes on this card.
  const takeOver = () => run('takeover', async () => {
    setTakeoverAsk(false);
    if (starsChanged) await saveLyricTiming(project.id, { lines: music.lines.map(({ start_ms, end_ms, vocalist }) => ({ start_ms, end_ms, vocalist })), cast: stars, confirmed: true });
    onToast?.('The Director is planning every shot of your video. This takes about a minute.');
    const r = await writeSongConcept(project.id, { notes: storyNotes, takeover: true });
    if (r?.credits_charged) onCharged?.(r.credits_charged);
    const built = await buildScenesFromSong(project.id, { replaceTakes: true, resolution, brollResolution });
    onToast?.(`The Director planned ${built.scenes} shots: performance, epic wides, story and dance. Next: make the pictures.`);
    await onRefresh?.();
  });

  function takeoverCard() {
    const price = takeoverPrice?.max_credits;
    const directed = Boolean(music?.concept?.slots?.length);
    return (
      <div className="sx-stars sx-takeover" aria-label="Let the Director take over">
        <p className="sx-menu-heading">{directed ? 'Directed by the AI Director' : 'Let the AI Director take over'}</p>
        <p className="sx-hint">{directed
          ? 'Every shot was planned by the Director. You can still change any scene, or ask it to direct again.'
          : 'The Director plans the whole video for you: the story, several big locations, which lines are close-ups, which are epic wide shots, story moments and dance, and how the camera moves in each one.'}</p>
        {!takeoverAsk && (
          <button type="button" className="sx-btn sx-btn-gold sx-btn-sm" onClick={() => setTakeoverAsk(true)} disabled={Boolean(busy)}>
            {busy === 'takeover' ? 'Directing...' : directed ? 'Direct it again' : 'Let the Director take over'}
          </button>
        )}
        {takeoverAsk && (
          <div className="sx-readiness" role="alertdialog" aria-label="Allow the Director to take over">
            <strong>Allow the AI Director to direct this video?</strong>
            <span>
              It writes the plan for up to {price ?? '...'} credits (usually about {takeoverPrice?.typical_credits ?? '...'}), then rebuilds every scene from it.
              {music?.built_at ? ' Your current scenes and their takes are replaced.' : ''} No pictures or videos are made until you see their price and say yes.
            </span>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn" onClick={() => setTakeoverAsk(false)}>Not now</button>
              <button type="button" className="sx-btn sx-btn-gold" onClick={takeOver} disabled={Boolean(busy)}>Yes, take over</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  function starsCard() {
    if (!stars) return null;
    return (
      <div className="sx-stars" aria-label="Who stars in this video">
        <p className="sx-menu-heading">Who stars in this video</p>
        <p className="sx-hint">{needsStars ? 'Tell us who the artists are so they are the main characters, not made-up people. Add their photo for their real face, or describe them.' : 'These artists are the main characters in the singing and story shots.'}</p>
        {singerRows.map((c) => (
          <div key={c.key} className="sx-star-row">
            <input className="sx-inline-input" value={c.label} maxLength={60} aria-label="Artist name" placeholder="Artist name" onChange={(e) => patchStar(c.key, { label: e.target.value })} />
            <span className="sx-select-wrap">
              <select value={c.face_asset_id || ''} aria-label={`Photo of ${c.label}`} onChange={(e) => patchStar(c.key, { face_asset_id: e.target.value || null })}>
                <option value="">{faces.length ? 'No photo (describe below)' : 'No photo added yet'}</option>
                {faces.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </span>
            <input className="sx-inline-input" value={c.description || ''} maxLength={400} aria-label={`What ${c.label} looks like`} placeholder="What they look like: age, hair, skin, outfit" onChange={(e) => patchStar(c.key, { description: e.target.value })} />
            {/^artist-\d+$/.test(c.key) && <button type="button" className="sx-link-btn" onClick={() => setStars((list) => list.filter((x) => x.key !== c.key))}>Remove</button>}
          </div>
        ))}
        <div className="sx-sync-actions">
          {onAddFace && <button type="button" className="sx-btn sx-btn-ghost sx-btn-sm" onClick={onAddFace}>Add an artist photo</button>}
          {singerRows.length < MAX_SINGERS && <button type="button" className="sx-btn sx-btn-ghost sx-btn-sm" onClick={addStar}>Add another artist</button>}
          {starsChanged && <button type="button" className="sx-btn sx-btn-gold sx-btn-sm" onClick={saveStars} disabled={Boolean(busy)}>{busy === 'stars' ? 'Saving...' : 'Save artists'}</button>}
        </div>
        {singerRows.length > 1 && <p className="sx-hint sx-muted">Pick who sings each line in Review timing.</p>}
      </div>
    );
  }

  function storyCard() {
    const concept = music?.concept;
    const price = storyPrice?.max_credits;
    return (
      <div className="sx-stars" aria-label="Video story">
        <p className="sx-menu-heading">The video&apos;s story</p>
        {concept ? (
          <>
            {storyDraft === null ? (
              <p className="sx-story">{concept.story}</p>
            ) : (
              <textarea className="sx-inline-input sx-sync-lyrics" rows={5} value={storyDraft} maxLength={1500} aria-label="Video story" onChange={(e) => setStoryDraft(e.target.value)} />
            )}
            {storyDraft !== null && <AskAiDirectorButton fieldType="story" label="Video story" value={storyDraft} context={{ sourceType: 'music-video' }} onApply={(t) => setStoryDraft(t.slice(0, 1500))} />}
            {concept.setting && <p className="sx-hint sx-muted">Setting: {concept.setting}</p>}
            <p className="sx-hint sx-muted">{concept.shots.length} story shots written from your lyrics.</p>
            <div className="sx-sync-actions">
              {storyDraft === null
                ? <button type="button" className="sx-btn sx-btn-ghost sx-btn-sm" onClick={() => setStoryDraft(concept.story)}>Edit story</button>
                : <button type="button" className="sx-btn sx-btn-gold sx-btn-sm" onClick={saveStory} disabled={Boolean(busy)}>Save story</button>}
              <button type="button" className="sx-btn sx-btn-ghost sx-btn-sm" onClick={() => setConfirmStory(true)} disabled={Boolean(busy)}>Write it again</button>
            </div>
          </>
        ) : (
          <>
            <p className="sx-hint">The Director reads your lyrics and writes the video&apos;s setting and the shots between sung lines, so every picture fits what your song is about.</p>
            <textarea className="sx-inline-input" rows={2} value={storyNotes} maxLength={1500} aria-label="Your idea for the video (optional)" placeholder="Optional: your idea, e.g. two brothers at a family funeral who keep making each other laugh" onChange={(e) => setStoryNotes(e.target.value)} />
            <AskAiDirectorButton fieldType="idea" label="Your idea for the video" value={storyNotes} context={{ sourceType: 'music-video' }} onApply={(t) => setStoryNotes(t.slice(0, 1500))} />
            {!confirmStory && <button type="button" className="sx-btn sx-btn-gold sx-btn-sm" onClick={() => setConfirmStory(true)} disabled={Boolean(busy)}>{price ? `Write my video's story · up to ${price} credits` : "Write my video's story"}</button>}
          </>
        )}
        {confirmStory && (
          <div className="sx-readiness" role="group" aria-label="Confirm story">
            <strong>Write the story for up to {price ?? '...'} credits?</strong>
            <span>Usually about {storyPrice?.typical_credits ?? '...'}. You only pay for what the Director uses, and nothing if it fails.</span>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn" onClick={() => setConfirmStory(false)}>Cancel</button>
              <button type="button" className="sx-btn sx-btn-gold" onClick={writeStory} disabled={Boolean(busy)}>{busy === 'story' ? 'Writing...' : 'Confirm'}</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (demo) return <p className="sx-hint">Song Sync is available when you are signed in.</p>;

  return (
    <div className="sx-sync">
      <ol className="sx-sync-steps" aria-label="Song sync progress">
        {[['song', 'Song'], ['lyrics', 'Lyrics'], ['time', 'Timing'], ['review', 'Review'], ['build', 'Scenes']].map(([key, label], i, all) => {
          const order = ['song', 'lyrics', 'time', 'review', 'build', 'done'];
          const state = order.indexOf(step) > i ? 'is-done' : step === key ? 'is-now' : '';
          return <li key={key} className={state}><span>{order.indexOf(step) > i ? '✓' : i + 1}</span>{label}{i < all.length - 1 && <i aria-hidden="true" />}</li>;
        })}
      </ol>

      {step === 'song' && (
        <>
          <p className="sx-hint">Upload your finished song. Every scene will be cut to it, and sung lines are lip-synced to the vocals.</p>
          <button type="button" className="sx-btn sx-btn-gold" onClick={onUpload}>Upload your song</button>
        </>
      )}

      {step === 'lyrics' && (
        <>
          <p className="sx-hint">Paste the lyrics. Put the singer in brackets above their lines, for example [Afro-Canadian], [Jamaican], [Ladies] or [Both].</p>
          <textarea className="sx-inline-input sx-sync-lyrics" rows={6} value={lyricsDraft} onChange={(e) => setLyricsDraft(e.target.value)} placeholder={'[Lead]\nFirst line of the song\nSecond line'} maxLength={20000} aria-label="Song lyrics" />
          <button type="button" className="sx-btn sx-btn-gold" onClick={submitLyrics} disabled={busy === 'lyrics'}>{busy === 'lyrics' ? 'Saving...' : 'Save lyrics'}</button>
        </>
      )}

      {step === 'time' && (
        <>
          <p className="sx-hint">{info?.parsed_lines || 0} lines found{castSummary(info?.cast)}. CineXVideo listens to your song and finds exactly when each line is sung.</p>
          {timingControl(false)}
        </>
      )}

      {(step === 'review' || step === 'build' || step === 'done') && (
        <>
          <p className="sx-hint">
            {music.lines.length} lines timed · song {clock(music.duration_ms)}
            {lowConfidence ? ` · ${lowConfidence} line${lowConfidence > 1 ? 's' : ''} to check` : ' · all lines matched'}
            {music.built_at ? ` · ${music.scene_count} scenes built` : ''}
          </p>
          {step !== 'review' && starsCard()}
          {step !== 'review' && takeoverCard()}
          {step !== 'review' && !music?.concept?.slots?.length && storyCard()}
          {step !== 'review' && (
            <>
              <label className="sx-field" htmlFor="sx-sync-tier">
                <span className="sx-field-label">Video quality</span>
                <span className="sx-select-wrap">
                  <select id="sx-sync-tier" value={tier} disabled={savingTier} onChange={(e) => chooseTier(e.target.value)}>
                    {(tiers?.length ? tiers : TIER_FALLBACK).map((t) => (
                      <option key={t.id} value={t.id} disabled={t.available === false}>
                        {t.label}{Number.isFinite(t.video_credits) ? ` · ${t.video_credits} credits per 5 s shot` : ''}{t.id === 'best' ? ' · Full HD' : ''}
                      </option>
                    ))}
                  </select>
                </span>
              </label>
              <label className="sx-field" htmlFor="sx-sync-res">
                <span className="sx-field-label">Singing shots</span>
                <span className="sx-select-wrap">
                  <select id="sx-sync-res" value={resolution} onChange={(e) => setResolution(e.target.value)}>
                    <option value="720p">720p HD · lower cost</option>
                    <option value="1080p">1080p Full HD · most lifelike</option>
                  </select>
                </span>
              </label>
              <label className="sx-field" htmlFor="sx-sync-broll">
                <span className="sx-field-label">Crowd and b-roll shots</span>
                <span className="sx-select-wrap">
                  <select id="sx-sync-broll" value={brollResolution} onChange={(e) => setBrollResolution(e.target.value)}>
                    <option value="720p">720p HD · saves about half on these shots</option>
                    <option value="1080p">1080p Full HD · match the singing shots</option>
                  </select>
                </span>
              </label>
              {tier === 'best' && <p className="sx-hint">Best quality makes every shot in 1080p, whatever is picked above.</p>}
            </>
          )}
          {step !== 'review' && lyricPicker}
          <div className="sx-sync-actions">
            <button type="button" className={`sx-btn ${step === 'review' ? 'sx-btn-gold' : 'sx-btn-ghost'}`} onClick={() => openReview()}>Review timing</button>
            {step !== 'review' && (
              <button type="button" className={`sx-btn ${step === 'build' ? 'sx-btn-gold' : 'sx-btn-ghost'}`} onClick={() => build(false)} disabled={busy === 'build' || timingBusy}>
                {busy === 'build' ? 'Building...' : music.built_at ? 'Rebuild scenes' : 'Build scenes from song'}
              </button>
            )}
          </div>
          {confirmSkip && (
            <div className="sx-readiness" role="alertdialog" aria-label="Build without artists or story">
              <strong>{needsStars && !music?.concept ? 'Build without your artists and story?' : needsStars ? 'Build without your artists?' : 'Build without a story?'}</strong>
              <span>{needsStars ? 'The singers will be made-up people. ' : ''}{!music?.concept ? 'The shots between sung lines will only follow the nearby lyrics. ' : ''}You can add these first above.</span>
              <div className="sx-dialog-actions">
                <button type="button" className="sx-btn" onClick={() => setConfirmSkip(false)}>Go back</button>
                <button type="button" className="sx-btn sx-btn-gold" onClick={() => build(false, { skipChecks: true })}>Build anyway</button>
              </div>
            </div>
          )}
          {timingControl(true)}
          {confirmBuild && (
            <div className="sx-readiness is-blocked" role="alertdialog" aria-label="Replace scenes">
              <strong>Replace every scene?</strong>
              <span>Some scenes already have takes. Rebuilding removes all scenes and their takes. Credits already spent are not refunded.</span>
              <div className="sx-dialog-actions">
                <button type="button" className="sx-btn" onClick={() => setConfirmBuild(false)}>Keep my scenes</button>
                <button type="button" className="sx-btn sx-btn-danger" onClick={() => build(true, { skipChecks: true })}>Replace scenes</button>
              </div>
            </div>
          )}
        </>
      )}

      {review && (
        <div className="sx-backdrop" role="presentation" onClick={() => setReview(null)}>
          <section className="sx-dialog sx-sync-dialog" role="dialog" aria-modal="true" aria-labelledby="sx-sync-title" onClick={(e) => e.stopPropagation()}>
            <p className="sx-kicker">Song Sync</p>
            <h2 id="sx-sync-title">Check every line lands on the vocal</h2>
            <p className="sx-hint">Press play on a line to hear it. Nudge the start or end until it matches the singing exactly. Lip sync uses these times, so accuracy here is accuracy on screen.</p>
            {audioAsset && <audio ref={player} src={audioAsset.preview_url} preload="auto" onTimeUpdate={(e) => { if (stopAt.current && e.currentTarget.currentTime >= stopAt.current) { e.currentTarget.pause(); stopAt.current = 0; } }} hidden />}

            <div className="sx-cast">
              <p className="sx-menu-heading">Who sings · {review.cast.filter(isSinger).length} {review.cast.filter(isSinger).length === 1 ? 'singer' : 'singers'}</p>
              {review.cast.map((c, i) => (
                <div key={c.key} className="sx-cast-row">
                  <span>{c.label}</span>
                  <input className="sx-inline-input" value={c.description || ''} maxLength={400} aria-label={`Describe ${c.label}`}
                    placeholder={isSinger(c) ? 'Describe how this singer looks' : 'Describe who is heard (shown at a distance, not lip-synced)'}
                    onChange={(e) => setReview((r) => ({ ...r, cast: r.cast.map((x, k) => (k === i ? { ...x, description: e.target.value } : x)) }))} />
                  {isSinger(c) && (
                    <span className="sx-select-wrap">
                      <select value={c.face_asset_id || ''} aria-label={`Real face for ${c.label}`}
                        onChange={(e) => setReview((r) => ({ ...r, cast: r.cast.map((x, k) => (k === i ? { ...x, face_asset_id: e.target.value || null } : x)) }))}>
                        <option value="">{faces.length ? 'Choose their face' : 'Add faces in Cast Faces'}</option>
                        {faces.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                      </select>
                    </span>
                  )}
                  <span className="sx-select-wrap">
                    <select value={c.role || 'singer'} aria-label={`Role of ${c.label}`}
                      onChange={(e) => setReview((r) => ({ ...r, cast: r.cast.map((x, k) => (k === i ? { ...x, role: e.target.value } : x)) }))}>
                      <option value="singer">Singer on camera</option>
                      <option value="backing">Backing vocal</option>
                    </select>
                  </span>
                </div>
              ))}
            </div>

            <ol className="sx-lines">
              {review.lines.map((l, i) => (
                <li key={l.index ?? i} className={l.confidence < 0.5 ? 'is-check' : ''}>
                  <button type="button" className="sx-line-play" aria-label={`Play line ${i + 1}`} onClick={() => playLine(l)}>▶</button>
                  <div className="sx-line-main">
                    <span className="sx-line-text">{l.text}</span>
                    <span className="sx-line-meta">
                      <select value={l.vocalist || ''} onChange={(e) => patchLine(i, { vocalist: e.target.value })} aria-label={`Singer for line ${i + 1}`}>
                        {review.cast.filter(isSinger).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                        {review.cast.filter(isSinger).length > 1 && <option value="both">Both singers</option>}
                        {review.cast.filter((c) => !isSinger(c)).map((c) => <option key={c.key} value={c.key}>{c.label} (backing, no lip sync)</option>)}
                      </select>
                      {l.confidence < 0.5 && <em>Check timing</em>}
                    </span>
                  </div>
                  <div className="sx-line-times">
                    {['start_ms', 'end_ms'].map((field) => (
                      <span key={field} className="sx-line-time">
                        <button type="button" aria-label={`${field === 'start_ms' ? 'Start' : 'End'} 0.1 seconds earlier`} onClick={() => patchLine(i, { [field]: Math.max(0, l[field] - 100) })}>−</button>
                        <span>{clock(l[field])}</span>
                        <button type="button" aria-label={`${field === 'start_ms' ? 'Start' : 'End'} 0.1 seconds later`} onClick={() => patchLine(i, { [field]: Math.min(music.duration_ms, l[field] + 100) })}>+</button>
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ol>
            <div className="sx-dialog-actions">
              <button type="button" className="sx-btn" onClick={() => saveReview(false)} disabled={Boolean(busy)}>Save for later</button>
              <button type="button" className="sx-btn sx-btn-gold" onClick={() => saveReview(true)} disabled={Boolean(busy)}>{busy === 'save' ? 'Saving...' : 'Timing is right'}</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
