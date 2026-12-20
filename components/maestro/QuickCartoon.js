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
  const [cast, setCast] = useState([{ ...emptyMember(), name: '', role: 'hero' }, emptyMember()]);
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
        <h2>Make my cartoon</h2>
        <p className="maestro-muted">Add your characters, write your story or let the AI Director write it, and your anime-style episode is made in one go. This opens soon.</p>
      </section>
    );
  }

  const busy = job.step === 'working';
  return (
    <section className="maestro-panel">
      <h2>Make my cartoon</h2>
      <p className="maestro-muted">Add your characters, tell us the story, and press one button. Your episode is made in anime style, with acted voices and every character looking the same in every shot.</p>

      <h3>1. Your characters</h3>
      {cast.map((c, i) => (
        <div key={i} className="maestro-download">
          <div className="maestro-row">
            <label>Name<input value={c.name} maxLength={40} disabled={busy} placeholder={i === 0 ? 'Your main character' : 'Another character'} onChange={(e) => update(i, { name: e.target.value })} /></label>
            <label>Who they are<input value={c.role} maxLength={60} disabled={busy} placeholder="bike courier, best friend…" onChange={(e) => update(i, { role: e.target.value })} /></label>
            <label>
              Sounds like
              <select value={c.gender} disabled={busy} onChange={(e) => update(i, { gender: e.target.value, voice: '' })}>
                <option value="">Either</option>
                <option value="f">A woman or girl</option>
                <option value="m">A man or boy</option>
              </select>
            </label>
            <label>
              Voice
              <select value={c.voice} disabled={busy} onChange={(e) => {
                const v = ELEVEN_VOICES.find((x) => x.id === e.target.value);
                update(i, { voice: e.target.value, gender: v ? v.gender : c.gender });
              }}>
                <option value="">Pick for me</option>
                {ELEVEN_VOICES.filter((v) => !c.gender || v.gender === c.gender).map((v) => <option key={v.id} value={v.id}>{elevenVoiceLabel(v.id)}</option>)}
              </select>
            </label>
          </div>
          <div className="maestro-row">
            {c.pictures.map((p, k) => (
              <span key={k} style={{ position: 'relative' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p} alt={`${c.name || 'Character'} reference ${k + 1}`} style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8 }} />
                <button type="button" aria-label="Remove picture" disabled={busy} onClick={() => update(i, { pictures: c.pictures.filter((_, j) => j !== k) })}>×</button>
              </span>
            ))}
            {c.pictures.length < MAX_PICTURES && (
              <label>
                Reference pictures (optional, up to {MAX_PICTURES})
                <input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={busy} onChange={(e) => { addPictures(i, e.target.files); e.target.value = ''; }} />
              </label>
            )}
            {cast.length > 1 && <button type="button" disabled={busy} onClick={() => setCast((l) => l.filter((_, k) => k !== i))}>Remove character</button>}
          </div>
          <label>Looks like (optional)<input value={c.looks} maxLength={400} disabled={busy} placeholder="long locs, beard, black hoodie, white cargo pants" onChange={(e) => update(i, { looks: e.target.value })} /></label>
          <div className="maestro-row">
            {c.design.step === 'confirm' ? (
              <>
                <button type="button" className="maestro-primary" disabled={!c.name.trim() || (c.design.fromPicture && !rights)} onClick={() => designMake(i)}>
                  {c.design.fromPicture ? 'Redraw my picture in anime style' : 'Design this character'} ({c.design.credits} credit{c.design.credits === 1 ? '' : 's'})
                </button>
                <button type="button" onClick={() => update(i, { design: { step: 'idle' } })}>Cancel</button>
              </>
            ) : (
              <button type="button" disabled={busy || !c.name.trim() || ['pricing', 'working'].includes(c.design.step)} onClick={() => designQuote(i)}>
                {c.design.step === 'working' ? 'Drawing your character… (up to a minute)' : c.design.step === 'pricing' ? 'Getting the price…' : 'AI character design (price shown first)'}
              </button>
            )}
            {c.design.step === 'done' && <span className="maestro-muted">Design added as the first picture{c.design.credits != null ? ` (${c.design.credits} credits)` : ''}.</span>}
            {c.design.step === 'error' && <span className="maestro-muted">{c.design.message}</span>}
          </div>
        </div>
      ))}
      {cast.length < MAX_CAST && <button type="button" disabled={busy} onClick={() => setCast((l) => [...l, emptyMember()])}>Add a character</button>}
      <p className="maestro-muted">Reference pictures can be a photo, a drawing or an AI character design. Your character is drawn in anime style from them, the same in every shot.</p>
      {hasPictures && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={rights} disabled={busy} onChange={(e) => setRights(e.target.checked)} />
          I made these pictures or have the right to use them, and anyone in a photo has agreed.
        </label>
      )}

      <h3>2. Your story</h3>
      <fieldset style={{ border: 0, padding: 0, display: 'grid', gap: 8 }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="radio" name="story" checked={mode === 'director'} disabled={busy || !DIRECTOR_ON} onChange={() => setMode('director')} /> The AI Director writes it from my idea{DIRECTOR_ON ? '' : ' (opens soon)'}</label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="radio" name="story" checked={mode === 'write'} disabled={busy} onChange={() => setMode('write')} /> I&apos;ll write the story myself</label>
      </fieldset>
      <label>
        {mode === 'director' ? 'Your idea, in a sentence or two' : 'Your storyline'}
        <textarea rows={mode === 'director' ? 3 : 6} maxLength={mode === 'director' ? 1500 : 4000} value={story} disabled={busy}
          placeholder={mode === 'director' ? 'A courier finds out the package she is carrying is a talking robot cat, and someone dangerous wants it back.' : 'What happens, start to finish. Name your characters so we know who does what.'}
          onChange={(e) => setStory(e.target.value)} />
      </label>

      <h3>3. Make it</h3>
      <div className="maestro-row">
        <label>Episodes<select value={episodes} disabled={busy} onChange={(e) => setEpisodes(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>Length each<select value={seconds} disabled={busy} onChange={(e) => setSeconds(Number(e.target.value))}>{LENGTHS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Video quality<select value={tier} disabled={busy} onChange={(e) => setTier(e.target.value)}>{VIDEO_TIERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
        <label>Shape<select value={aspect} disabled={busy} onChange={(e) => setAspect(e.target.value)}><option value="16:9">Wide (16:9)</option><option value="9:16">Tall (9:16)</option><option value="1:1">Square (1:1)</option></select></label>
      </div>

      {price.step === 'ready' && (
        <div className="maestro-banner">
          <p><strong>About {price.total.toLocaleString()} credits (${(price.total / 100).toFixed(2)})</strong> for {episodes} episode{episodes === 1 ? '' : 's'}, {price.scenes} scenes.</p>
          <p className="maestro-muted">
            Pictures and video about {price.video.toLocaleString()}
            {price.voices ? ` · voices about ${price.voices.typical_credits} (never more than ${price.voices.max_credits})` : ''}
            {price.director ? ` · AI Director about ${price.director.typical} (never more than ${price.director.max})` : ''}.
            The Studio shows the exact picture and video price once more before it makes them.
          </p>
        </div>
      )}
      {price.step === 'error' && <p className="maestro-banner">{price.message}</p>}
      {job.step === 'working' && <p className="maestro-banner">{job.label}</p>}
      {job.step === 'error' && <p className="maestro-banner">{job.message}</p>}
      {job.step === 'done' && <p className="maestro-banner">Your episodes are ready in the Studio. Opening it now…</p>}

      {price.step === 'ready' ? (
        <button type="button" className="maestro-primary maestro-big" disabled={busy || !ready} onClick={make}>
          {busy ? 'Making your cartoon…' : `Make my cartoon (about ${price.total.toLocaleString()} credits)`}
        </button>
      ) : (
        <button type="button" className="maestro-primary maestro-big" disabled={!ready || price.step === 'loading'} onClick={showPrice}>
          {price.step === 'loading' ? 'Working out the price…' : 'See the price'}
        </button>
      )}
      {!ready && <p className="maestro-muted">Name at least one character and write your {mode === 'director' ? 'idea' : 'story'}{hasPictures && !rights ? ', and confirm you can use the pictures' : ''}.</p>}
    </section>
  );
}
