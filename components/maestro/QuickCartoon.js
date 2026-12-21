'use client';

// "Make my cartoon": the whole of Maestro on one screen, for creators who
// just want their show made.
//   1. Cast: a name for each character, their own reference pictures
//      (optional) and how they sound.
//   2. Story: written by the creator, or by the AI Director from a rough idea.
//   3. One button, one price. Maestro plans the episodes with the Showrunner
//      skills and the creator's saved preferences, the AI Director writes the
//      dialogue, the acted voices are recorded, the show goes to the Studio
//      and the Studio opens with "Make my episode" and its price ready to
//      confirm. Nothing paid runs before the creator has seen the price.

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { planProduction } from '@/lib/maestro/showrunner';
import { maestroConceptText, normalizeMaestroConcept } from '@/lib/maestro/director-concept';
import { applyDirectorDialogue, maestroDialogueInput, normalizeMaestroDialogue } from '@/lib/maestro/director-dialogue';
import { ELEVEN_VOICES, elevenVoiceLabel } from '@/lib/maestro/voices';
import { getDirectorPricing, maestroDesign, maestroStudio, requestMaestroConcept, requestMaestroDialogue } from '@/lib/cinexvideo-client';
import { VIDEO_TIERS } from '@/lib/generation/video-tiers';
import AskAiDirectorButton from '@/components/AskAiDirectorButton';

const STUDIO_ON = process.env.NEXT_PUBLIC_CINEX_MAESTRO_STUDIO === 'on';
const DIRECTOR_ON = process.env.NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR === 'on';
const MAX_CAST = 6;
const MAX_PICTURES = 3;
const LENGTHS = [[30, '30 seconds'], [60, '1 minute'], [90, '1.5 minutes']];

const emptyMember = () => ({ name: '', role: '', gender: '', voice: '', looks: '', pictures: [], design: { step: 'idle' } });

/** A picture from the device, shrunk to at most 1024 px (JPEG) so it uploads fast. */
function shrink(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That picture could not be read.')); };
    img.src = url;
  });
}

const requestKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export default function QuickCartoon({ memory, onPlan }) {
  const router = useRouter();
  const [cast, setCast] = useState([emptyMember()]);
  const [rights, setRights] = useState(false);
  const [mode, setMode] = useState(DIRECTOR_ON ? 'director' : 'write');
  const [story, setStory] = useState('');
  const [episodes, setEpisodes] = useState(1);
  const [seconds, setSeconds] = useState(60);
  const [tier, setTier] = useState('standard');
  const [aspect, setAspect] = useState('16:9');
  const [price, setPrice] = useState({ step: 'idle' });
  const [job, setJob] = useState({ step: 'idle' });
  const keyRef = useRef(null);

  const named = cast.filter((c) => c.name.trim());
  const hasPictures = named.some((c) => c.pictures.length);
  const ready = named.length > 0 && story.trim().length >= 12 && (!hasPictures || rights);

  const inputFor = (premise) => ({
    premise,
    episodes,
    episodeSeconds: seconds,
    cast: named.map((c) => ({
      name: c.name.trim(),
      role: c.role.trim(),
      ...(c.gender ? { gender: c.gender } : {}),
    })),
  });
  // The voice each creator picked, on the planned character.
  const withVoices = (plan) => ({
    ...plan,
    cast: plan.cast.map((m) => {
      const pick = named.find((c) => c.name.trim() === m.name)?.voice;
      return pick ? { ...m, rig: { ...m.rig, voice: { ...m.rig.voice, eleven: pick } } } : m;
    }),
  });
  const references = () => named.filter((c) => c.pictures.length).map((c) => ({ name: c.name.trim(), rights, images: c.pictures }));

  // Prices change with the inputs; show them again before anything runs.
  const castKey = cast.map((c) => `${c.name}|${c.role}|${c.gender}|${c.voice}|${c.pictures.length}`).join(';');
  useEffect(() => { setPrice({ step: 'idle' }); }, [castKey, story, mode, episodes, seconds, tier]);

  const update = (i, patch) => setCast((list) => list.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const addPictures = async (i, files) => {
    const room = MAX_PICTURES - cast[i].pictures.length;
    const picked = [...files].filter((f) => /^image\/(png|jpe?g|webp)$/.test(f.type) && f.size <= 20 * 1024 * 1024).slice(0, room);
    const pics = [];
    for (const f of picked) {
      try { pics.push(await shrink(f)); } catch { /* skipped */ }
    }
    update(i, { pictures: [...cast[i].pictures, ...pics] });
  };

  // AI character design: an anime model sheet from the description, or the
  // creator's first picture redrawn in anime style. Priced first.
  const designQuote = async (i) => {
    const c = cast[i];
    update(i, { design: { step: 'pricing' } });
    try {
      const fromPicture = c.pictures[0] || null;
      const q = await maestroDesign('quote', { reference: fromPicture, rights });
      update(i, { design: { step: 'confirm', credits: q.credits, fromPicture: Boolean(fromPicture) } });
    } catch (e) {
      update(i, { design: { step: 'error', message: e.status === 401 ? 'Sign in to design characters.' : e.message } });
    }
  };
  const designMake = async (i) => {
    const c = cast[i];
    update(i, { design: { ...c.design, step: 'working' } });
    try {
      const r = await maestroDesign('make', { name: c.name, role: c.role, gender: c.gender, looks: c.looks, reference: c.design.fromPicture ? c.pictures[0] : null, rights, idempotency_key: requestKey() });
      setCast((list) => list.map((m, k) => (k === i ? { ...m, pictures: [r.image, ...m.pictures.filter((_, j) => !(m.design.fromPicture && j === 0))].slice(0, MAX_PICTURES), design: { step: 'done', credits: r.credits_charged } } : m)));
    } catch (e) {
      update(i, { design: { step: 'error', message: e.message || 'The design could not be made.' } });
    }
  };

  const showPrice = async () => {
    setPrice({ step: 'loading' });
    try {
      // A provisional plan, made on this device, prices the episodes.
      const plan = withVoices(planProduction(inputFor(story.trim()), { memory }));
      const [studio, director] = await Promise.all([
        maestroStudio('estimate', { plan, video_tier: tier }),
        DIRECTOR_ON ? getDirectorPricing().catch(() => null) : Promise.resolve(null),
      ]);
      const concept = mode === 'director' ? director?.maestro_concept : null;
      const dialogue = director?.maestro_dialogue || null;
      const directorMax = (concept?.max_credits || 0) + (dialogue ? dialogue.max_credits * episodes : 0);
      const directorTypical = (concept?.typical_credits || 0) + (dialogue ? dialogue.typical_credits * episodes : 0);
      keyRef.current = requestKey();
      setPrice({
        step: 'ready',
        total: studio.total_credits + directorTypical,
        video: studio.total_credits - (studio.voices?.typical_credits || 0),
        voices: studio.voices,
        director: directorTypical ? { typical: directorTypical, max: directorMax } : null,
        scenes: studio.episodes.reduce((a, e) => a + e.scenes, 0),
      });
    } catch (e) {
      setPrice({ step: 'error', message: e.status === 401 ? 'Sign in to make your cartoon.' : e.message || 'Prices are not available right now.' });
    }
  };

  const make = async () => {
    setJob({ step: 'working', label: 'Getting started…' });
    try {
      let premise = story.trim();
      let input = inputFor(premise);
      if (mode === 'director' && DIRECTOR_ON) {
        setJob({ step: 'working', label: 'The AI Director is writing your story…' });
        const c = normalizeMaestroConcept(await requestMaestroConcept(maestroConceptText({ idea: premise, ...input })));
        if (!c) throw new Error('The AI Director answer could not be used. Nothing else was charged.');
        premise = c.premise;
        // The creator's own characters stay; the Director fills in the rest.
        input = { ...input, premise, genre: c.genre, cast: input.cast.length ? input.cast : c.cast };
      }
      setJob({ step: 'working', label: 'Planning your episodes…' });
      let plan = withVoices(planProduction(input, { memory }));
      if (DIRECTOR_ON) {
        for (const ep of plan.episodes) {
          setJob({ step: 'working', label: `The AI Director is writing episode ${ep.number}'s dialogue…` });
          const creatorText = [premise, ...input.cast.map((c) => `${c.name} (${c.role || 'character'})`)].join('\n');
          const raw = await requestMaestroDialogue(plan.id, ep.number, creatorText, maestroDialogueInput(plan, ep.number)).catch(() => null);
          const lines = raw ? normalizeMaestroDialogue(raw, plan, ep.number) : null;
          if (lines) plan = applyDirectorDialogue(plan, lines);
        }
      }
      onPlan?.(plan, input);
      setJob({ step: 'working', label: 'Recording the voices and building your episodes (about a minute)…' });
      const sent = await maestroStudio('create', { plan, video_tier: tier, aspect_ratio: aspect, references: references(), idempotency_key: keyRef.current || requestKey() });
      const first = sent.episodes?.[0];
      if (!first) throw new Error('Your episodes could not be built. Please try again.');
      setJob({ step: 'done', sent });
      router.push(`/studio?project=${encodeURIComponent(first.project_id)}&make=1`);
    } catch (e) {
      setJob({ step: 'error', message: e.status === 401 ? 'Sign in to make your cartoon.' : e.message || 'Your cartoon could not be made.' });
    }
  };

  if (!STUDIO_ON) {
    return (
      <section className="maestro-panel">
        <p className="maestro-muted">Making cartoons opens soon.</p>
      </section>
    );
  }

  const busy = job.step === 'working';
  const steps = [
    ['Characters', named.length > 0 && (!hasPictures || rights)],
    ['Story', story.trim().length >= 12],
    ['Make it', job.step === 'done'],
  ];
  const tierLabel = VIDEO_TIERS.find((t) => t.id === tier)?.label || tier;
  const lengthLabel = LENGTHS.find(([v]) => v === seconds)?.[1] || `${seconds} s`;
  const shapeLabel = { '16:9': 'Wide', '9:16': 'Tall', '1:1': 'Square' }[aspect];
  return (
    <section className="qc">
      <ol className="qc-steps" aria-label="Three steps">
        {steps.map(([label, done], k) => (
          <li key={label} className={done ? 'is-done' : ''}><span>{done ? '✓' : k + 1}</span>{label}</li>
        ))}
      </ol>

      <div className="qc-card">
        <h2><span className="qc-num">1</span> Who is in it?</h2>
        {cast.map((c, i) => (
          <div key={i} className="qc-person">
            <div className="qc-avatar" aria-hidden="true">
              {c.pictures[0]
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={c.pictures[0]} alt="" />
                : <span>{(c.name.trim()[0] || '?').toUpperCase()}</span>}
            </div>
            <div className="qc-person-body">
              <div className="qc-fields">
                <input aria-label="Name" value={c.name} maxLength={40} disabled={busy} placeholder={i === 0 ? 'Name (e.g. Kai)' : 'Another name'} onChange={(e) => update(i, { name: e.target.value })} />
                <input aria-label="Who they are" value={c.role} maxLength={60} disabled={busy} placeholder="Who they are (hero, rival, best friend…)" onChange={(e) => update(i, { role: e.target.value })} />
              </div>
              {c.pictures.length > 1 && (
                <div className="qc-thumbs">
                  {c.pictures.map((p, k) => (
                    <button key={k} type="button" className="qc-thumb" aria-label={`Remove picture ${k + 1}`} disabled={busy} onClick={() => update(i, { pictures: c.pictures.filter((_, j) => j !== k) })}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p} alt="" /><span>×</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="qc-actions">
                {c.pictures.length < MAX_PICTURES && (
                  <label className="qc-chip">
                    + Picture
                    <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden disabled={busy} onChange={(e) => { addPictures(i, e.target.files); e.target.value = ''; }} />
                  </label>
                )}
                {c.design.step === 'confirm' ? (
                  <>
                    <button type="button" className="qc-chip is-gold" disabled={!c.name.trim() || (c.design.fromPicture && !rights)} onClick={() => designMake(i)}>
                      {c.design.fromPicture ? 'Redraw in anime' : 'Draw in anime'} · {c.design.credits} cr
                    </button>
                    <button type="button" className="qc-chip" onClick={() => update(i, { design: { step: 'idle' } })}>Cancel</button>
                  </>
                ) : (
                  <button type="button" className="qc-chip" disabled={busy || !c.name.trim() || ['pricing', 'working'].includes(c.design.step)} onClick={() => designQuote(i)}>
                    {c.design.step === 'working' ? 'Drawing…' : c.design.step === 'pricing' ? '…' : '✦ AI design'}
                  </button>
                )}
                <select aria-label="Voice" className="qc-chip" value={c.voice} disabled={busy} onChange={(e) => {
                  const v = ELEVEN_VOICES.find((x) => x.id === e.target.value);
                  update(i, { voice: e.target.value, gender: v ? v.gender : c.gender });
                }}>
                  <option value="">🎙 Voice: pick for me</option>
                  {ELEVEN_VOICES.map((v) => <option key={v.id} value={v.id}>{elevenVoiceLabel(v.id)}</option>)}
                </select>
                {cast.length > 1 && <button type="button" className="qc-chip qc-remove" aria-label="Remove character" disabled={busy} onClick={() => setCast((l) => l.filter((_, k) => k !== i))}>✕</button>}
              </div>
              {(c.design.step === 'confirm' || c.looks) && (
                <input aria-label="Looks like" value={c.looks} maxLength={400} disabled={busy} placeholder="Looks like (optional): long locs, beard, black hoodie" onChange={(e) => update(i, { looks: e.target.value })} />
              )}
              {c.design.step === 'done' && <p className="qc-note">Anime design added.</p>}
              {c.design.step === 'error' && <p className="qc-note">{c.design.message}</p>}
            </div>
          </div>
        ))}
        {cast.length < MAX_CAST && <button type="button" className="qc-add" disabled={busy} onClick={() => setCast((l) => [...l, emptyMember()])}>+ Add a character</button>}
        {hasPictures && (
          <label className="qc-check">
            <input type="checkbox" checked={rights} disabled={busy} onChange={(e) => setRights(e.target.checked)} />
            I made these pictures or may use them, and anyone in a photo agreed.
          </label>
        )}
      </div>

      <div className="qc-card">
        <h2><span className="qc-num">2</span> What happens?</h2>
        <div className="qc-toggle" role="radiogroup" aria-label="Who writes the story">
          <button type="button" role="radio" aria-checked={mode === 'director'} className={mode === 'director' ? 'is-on' : ''} disabled={busy || !DIRECTOR_ON} onClick={() => setMode('director')}>✦ AI Director</button>
          <button type="button" role="radio" aria-checked={mode === 'write'} className={mode === 'write' ? 'is-on' : ''} disabled={busy} onClick={() => setMode('write')}>I&apos;ll write it</button>
        </div>
        <textarea aria-label={mode === 'director' ? 'Your idea' : 'Your storyline'} rows={mode === 'director' ? 3 : 6} maxLength={mode === 'director' ? 1500 : 4000} value={story} disabled={busy}
          placeholder={mode === 'director' ? 'Your idea in a sentence: Kai races across a neon city to deliver a glowing package before midnight.' : 'Your storyline, start to finish. Use your characters\u2019 names.'}
          onChange={(e) => setStory(e.target.value)} />
        {!busy && <AskAiDirectorButton fieldType={mode === 'director' ? 'idea' : 'story'} label={mode === 'director' ? 'Your idea' : 'Your storyline'} value={story} context={{ sourceType: 'maestro', style: 'Japanese TV anime', characters: named.map((c) => `${c.name.trim()}${c.role ? ` (${c.role})` : ''}`).join(', ') }} onApply={(t) => setStory(t)} />}
        <details className="qc-options">
          <summary>{episodes} episode{episodes === 1 ? '' : 's'} · {lengthLabel} · {tierLabel} · {shapeLabel} <span>Change</span></summary>
          <div className="qc-fields">
            <label>Episodes<select value={episodes} disabled={busy} onChange={(e) => setEpisodes(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
            <label>Length<select value={seconds} disabled={busy} onChange={(e) => setSeconds(Number(e.target.value))}>{LENGTHS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label>Quality<select value={tier} disabled={busy} onChange={(e) => setTier(e.target.value)}>{VIDEO_TIERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
            <label>Shape<select value={aspect} disabled={busy} onChange={(e) => setAspect(e.target.value)}><option value="16:9">Wide</option><option value="9:16">Tall</option><option value="1:1">Square</option></select></label>
          </div>
        </details>
      </div>

      {(price.step === 'error' || job.step === 'error' || job.step === 'working' || job.step === 'done') && (
        <p className="qc-status" role="status">{job.step === 'working' ? job.label : job.step === 'done' ? 'Your episode is ready in the Studio. Opening it now…' : job.step === 'error' ? job.message : price.message}</p>
      )}

      <div className="qc-bar">
        <div className="qc-bar-text">
          <strong><span className="qc-num">3</span> {price.step === 'ready' ? `About ${price.total.toLocaleString()} credits` : 'Make it'}</strong>
          <span>
            {price.step === 'ready'
              ? `$${(price.total / 100).toFixed(2)} · ${price.scenes} scenes · voices and AI Director included`
              : !ready ? `Next: ${!named.length ? 'name a character' : hasPictures && !rights ? 'confirm the pictures' : mode === 'director' ? 'type your idea' : 'write your story'}` : 'See the price first. Nothing is charged yet.'}
          </span>
        </div>
        {price.step === 'ready' ? (
          <button type="button" className="qc-go" disabled={busy || !ready} onClick={make}>{busy ? 'Making…' : 'Make my cartoon'}</button>
        ) : (
          <button type="button" className="qc-go" disabled={!ready || price.step === 'loading'} onClick={showPrice}>{price.step === 'loading' ? 'Pricing…' : 'See the price'}</button>
        )}
      </div>
    </section>
  );
}
