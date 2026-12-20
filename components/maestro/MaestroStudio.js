'use client';

// Maestro: Showrunner, Production Bible, Toon Studio preview, Academy and
// CINEX ZERO pricing in one place. Everything on this page runs in the
// browser: planning, the animation preview and voices (the browser's own
// speech engine) cost nothing and call no AI provider.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { planProduction, GENRES } from '@/lib/maestro/showrunner';
import { buildBible, bibleSheetSvg, verifyContinuity } from '@/lib/maestro/production-bible';
import { characterSheetSvg } from '@/lib/maestro/character-package';
import { compileShot, sampleShot } from '@/lib/maestro/toon/timeline';
import { frameSvg } from '@/lib/maestro/toon/frame';
import { recordEvent, normalizeMemory, levelFor } from '@/lib/maestro/skill-memory';
import { COURSES, gradeLesson, academyProgress } from '@/lib/maestro/academy';
import { quoteProduction, checkSpend } from '@/lib/maestro/pricing';
import { applyDirectorDialogue, maestroDialogueInput, normalizeMaestroDialogue } from '@/lib/maestro/director-dialogue';
import { maestroConceptText, normalizeMaestroConcept } from '@/lib/maestro/director-concept';
import { getDirectorPricing, requestMaestroConcept, requestMaestroDialogue, saveBlobToDevice } from '@/lib/cinexvideo-client';
import CharacterStudio from './CharacterStudio';

// Paid cloud dialogue is offered only where the server mode is switched on.
const directorDialogueEnabled = process.env.NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR === 'on';

const MEMORY_KEY = 'cinex.maestro.memory.v1';
const DRAFT_KEY = 'cinex.maestro.draft.v1';
const TABS = [
  ['showrunner', 'Showrunner'],
  ['characters', 'Character Studio'],
  ['bible', 'Production Bible'],
  ['toon', 'Toon Studio'],
  ['academy', 'Academy'],
  ['zero', 'Download my video'],
];

const DEFAULT_INPUT = {
  premise: 'A bike courier discovers the package she is delivering is a talking robot cat that someone wants back.',
  genre: '',
  episodes: 2,
  episodeSeconds: 75,
  cast: [
    { name: 'Juno Park', role: 'bike courier' },
    { name: 'Otis Bell', role: 'best friend' },
    { name: 'Mara Quinn', role: 'the landlord' },
  ],
};

function loadJson(key, fallback) {
  try {
    const v = JSON.parse(window.localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function useMemoryProfile() {
  const [memory, setMemory] = useState(() => normalizeMemory(null));
  useEffect(() => setMemory(normalizeMemory(loadJson(MEMORY_KEY, null))), []);
  const record = useCallback((type, data) => {
    setMemory((m) => {
      const next = recordEvent(m, { type, data });
      try {
        window.localStorage.setItem(MEMORY_KEY, JSON.stringify(next));
      } catch {
        /* storage full or blocked: memory still works for this visit */
      }
      return next;
    });
  }, []);
  return [memory, record];
}

export default function MaestroStudio() {
  const [tab, setTab] = useState('showrunner');
  const [input, setInput] = useState(DEFAULT_INPUT);
  const [memory, record] = useMemoryProfile();
  const [plan, setPlan] = useState(null);

  useEffect(() => {
    const draft = loadJson(DRAFT_KEY, null);
    if (draft?.premise) setInput({ ...DEFAULT_INPUT, ...draft });
  }, []);

  const makePlan = useCallback(
    (nextInput = input, mem = memory) => {
      const clean = { ...nextInput, genre: nextInput.genre || undefined, cast: nextInput.cast.filter((c) => c.name?.trim()) };
      const p = planProduction(clean, { memory: mem });
      setPlan(p);
      try {
        window.localStorage.setItem(DRAFT_KEY, JSON.stringify(nextInput));
      } catch {
        /* ignore */
      }
      return p;
    },
    [input, memory],
  );

  useEffect(() => {
    if (!plan) makePlan();
  }, [plan, makePlan]);

  const feedback = (type, direction) => {
    const next = recordEvent(memory, { type, data: { direction } });
    record(type, { direction });
    makePlan(input, next);
  };

  return (
    <div className="maestro">
      <nav className="maestro-tabs" aria-label="Maestro sections">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>
      <p className="maestro-level">
        {levelFor(memory.xp).title} · {memory.xp} XP · Academy {academyProgress(memory).percent}%
      </p>
      {tab === 'showrunner' && <ShowrunnerPanel input={input} setInput={setInput} plan={plan} setPlan={setPlan} makePlan={makePlan} feedback={feedback} record={record} />}
      {tab === 'characters' && <CharacterStudio input={input} setInput={setInput} plan={plan} makePlan={makePlan} />}
      {tab === 'bible' && plan && <BiblePanel plan={plan} />}
      {tab === 'toon' && plan && <ToonPanel plan={plan} />}
      {tab === 'academy' && plan && <AcademyPanel plan={plan} memory={memory} record={record} />}
      {tab === 'zero' && plan && <ZeroPanel plan={plan} />}
    </div>
  );
}

function ShowrunnerPanel({ input, setInput, plan, setPlan, makePlan, feedback, record }) {
  const setCast = (i, key, value) => setInput((s) => ({ ...s, cast: s.cast.map((c, j) => (j === i ? { ...c, [key]: value } : c)) }));
  return (
    <section className="maestro-panel">
      {directorDialogueEnabled && <DirectorConcept input={input} setInput={setInput} makePlan={makePlan} />}
      <form
        className="maestro-form"
        onSubmit={(e) => {
          e.preventDefault();
          record('plan_regenerated');
          if (input.genre) record('genre_used', { genre: input.genre });
          makePlan();
        }}
      >
        <label>
          Premise
          <textarea rows={3} value={input.premise} maxLength={600} onChange={(e) => setInput((s) => ({ ...s, premise: e.target.value }))} />
        </label>
        <div className="maestro-row">
          <label>
            Genre
            <select value={input.genre} onChange={(e) => setInput((s) => ({ ...s, genre: e.target.value }))}>
              <option value="">Read it from the premise</option>
              {GENRES.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
          </label>
          <label>
            Episodes
            <input type="number" min={1} max={12} value={input.episodes} onChange={(e) => setInput((s) => ({ ...s, episodes: Number(e.target.value) }))} />
          </label>
          <label>
            Seconds per episode
            <input type="number" min={30} max={120} step={5} value={input.episodeSeconds} onChange={(e) => setInput((s) => ({ ...s, episodeSeconds: Number(e.target.value) }))} />
          </label>
        </div>
        <fieldset className="maestro-cast-inputs">
          <legend>Cast (leave blank and the Showrunner casts originals)</legend>
          {input.cast.map((c, i) => (
            <div className="maestro-row" key={i}>
              <input aria-label={`Character ${i + 1} name`} placeholder="Name" value={c.name} maxLength={40} onChange={(e) => setCast(i, 'name', e.target.value)} />
              <input aria-label={`Character ${i + 1} role`} placeholder="Role" value={c.role} maxLength={60} onChange={(e) => setCast(i, 'role', e.target.value)} />
            </div>
          ))}
        </fieldset>
        <button type="submit" className="maestro-primary">Plan my show (free)</button>
      </form>

      {plan && (
        <div className="maestro-plan">
          <h2>{plan.series.title}</h2>
          <p className="maestro-muted">
            {plan.series.genre} · {plan.episodes.length} episode(s) · writers&apos; room score {plan.review.score}/100
          </p>
          <details>
            <summary>Writers&apos; room review ({plan.review.passed}/{plan.review.total} checks pass)</summary>
            <ul className="maestro-checks">
              {plan.review.checks.map((c, i) => (
                <li key={i} className={c.passed ? 'ok' : 'bad'}>
                  <strong>{c.passed ? '✓' : '✗'}</strong> {c.note}
                </li>
              ))}
            </ul>
          </details>
          <div className="maestro-feedback">
            <span>Teach the Showrunner:</span>
            <button type="button" onClick={() => feedback('pacing_feedback', 1)}>Faster pace</button>
            <button type="button" onClick={() => feedback('pacing_feedback', -1)}>Slower pace</button>
            <button type="button" onClick={() => feedback('dialogue_feedback', -1)}>Less talk</button>
            <button type="button" onClick={() => feedback('camera_feedback', 1)}>Livelier camera</button>
            <button type="button" onClick={() => feedback('closeup_feedback', 1)}>More close-ups</button>
            <button type="button" onClick={() => record('plan_accepted')}>Approve plan</button>
          </div>
          {plan.episodes.map((ep) => (
            <article key={ep.number} className="maestro-episode">
              <h3>
                Episode {ep.number}: {ep.title} <span className="maestro-muted">~{Math.round(ep.estimated_seconds)}s</span>
              </h3>
              {directorDialogueEnabled && <DirectorDialogue plan={plan} episode={ep} input={input} setPlan={setPlan} />}
              {ep.scenes.map((sc) => (
                <div key={sc.id} className="maestro-scene">
                  <p>
                    <strong>{sc.number}. {sc.purpose}</strong> · {sc.location_name} · <em>{sc.turn}</em>
                  </p>
                  <p className="maestro-muted">{sc.summary}</p>
                  <ul>
                    {sc.lines.map((l) => (
                      <li key={l.id}>
                        <b>{plan.cast.find((c) => c.id === l.speaker)?.short}</b>: {l.text}
                      </li>
                    ))}
                  </ul>
                  <p className="maestro-muted">Shots: {sc.shots.map((s) => `${s.framing}${s.move !== 'static' ? `/${s.move}` : ''}`).join(' → ')}</p>
                </div>
              ))}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function DirectorConcept({ input, setInput, makePlan }) {
  const [idea, setIdea] = useState('');
  const [state, setState] = useState({ step: 'idle' });
  const quote = async () => {
    if (!idea.trim() && !input.premise.trim()) return setState({ step: 'error', message: 'Type your idea first.' });
    setState({ step: 'pricing' });
    try {
      const prices = await getDirectorPricing();
      if (!prices?.maestro_concept) return setState({ step: 'error', message: 'The AI Director is not available right now.' });
      return setState({ step: 'confirm', price: prices.maestro_concept });
    } catch (e) {
      return setState({ step: 'error', message: e.status === 401 ? 'Sign in to use the AI Director.' : e.message });
    }
  };
  const run = async () => {
    setState((s) => ({ ...s, step: 'working' }));
    try {
      const raw = await requestMaestroConcept(maestroConceptText({ idea, ...input }));
      const c = normalizeMaestroConcept(raw);
      if (!c) return setState({ step: 'error', message: 'The AI Director answer could not be used. Nothing changed.' });
      const next = { ...input, premise: c.premise, genre: c.genre, episodes: c.episodes, episodeSeconds: c.episodeSeconds, cast: c.cast.length ? c.cast : input.cast };
      setInput(next);
      makePlan(next);
      return setState({ step: 'done', concept: c });
    } catch (e) {
      return setState({ step: 'error', message: e.message });
    }
  };
  return (
    <div className="maestro-director">
      <label>
        Your idea, in your own words
        <textarea rows={2} maxLength={1500} value={idea} placeholder="Two rival food-truck owners have to team up when a storm traps them at a night market" onChange={(e) => setIdea(e.target.value)} />
      </label>
      {state.step === 'confirm' ? (
        <div className="maestro-row">
          <button type="button" className="maestro-primary" onClick={run}>Fill it in (up to {state.price.max_credits} credits, usually {state.price.typical_credits})</button>
          <button type="button" onClick={() => setState({ step: 'idle' })}>Cancel</button>
        </div>
      ) : (
        <button type="button" disabled={state.step === 'pricing' || state.step === 'working'} onClick={quote}>
          {state.step === 'working' ? 'The AI Director is working on your idea…' : 'Let the AI Director fill this in: premise, cast and looks (paid, price shown first)'}
        </button>
      )}
      {state.step === 'error' && <p className="maestro-muted">{state.message}</p>}
      {state.step === 'done' && (
        <div className="maestro-banner">
          <strong>{state.concept.title}</strong>
          {state.concept.tone && <p className="maestro-muted">{state.concept.tone}</p>}
          {state.concept.episodeIdeas.length > 0 && (
            <ol>
              {state.concept.episodeIdeas.map((e, i) => (
                <li key={i}><b>{e.title}</b>: {e.idea}</li>
              ))}
            </ol>
          )}
          <p className="maestro-muted">Everything below is filled in. Change anything, then plan your show. Open Character Studio to fine-tune the cast.</p>
        </div>
      )}
    </div>
  );
}

function DirectorDialogue({ plan, episode, input, setPlan }) {
  const [state, setState] = useState({ step: 'idle' });
  const creatorText = [input.premise, ...input.cast.map((c) => `${c.name} (${c.role})`)].join('\n');
  const quote = async () => {
    setState({ step: 'pricing' });
    try {
      const prices = await getDirectorPricing();
      const price = prices?.maestro_dialogue;
      if (!price) return setState({ step: 'error', message: 'Fresh dialogue is not available right now.' });
      setState({ step: 'confirm', price });
    } catch (e) {
      setState({ step: 'error', message: e.status === 401 ? 'Sign in to use the AI Director.' : e.message });
    }
  };
  const run = async () => {
    setState((s) => ({ ...s, step: 'working' }));
    try {
      const raw = await requestMaestroDialogue(plan.id, episode.number, creatorText, maestroDialogueInput(plan, episode.number));
      const normalized = normalizeMaestroDialogue(raw, plan, episode.number);
      if (!normalized) return setState({ step: 'error', message: 'The Director answer could not be used. Nothing in your plan changed.' });
      setPlan(applyDirectorDialogue(plan, normalized));
      setState({ step: 'done', scenes: Object.keys(normalized.scenes).length });
    } catch (e) {
      setState({ step: 'error', message: e.message });
    }
  };
  if (state.step === 'confirm') {
    return (
      <p className="maestro-row">
        <button type="button" className="maestro-primary" onClick={run}>Write fresh dialogue (up to {state.price.max_credits} credits, usually {state.price.typical_credits})</button>
        <button type="button" onClick={() => setState({ step: 'idle' })}>Cancel</button>
      </p>
    );
  }
  return (
    <p className="maestro-row">
      <button type="button" disabled={state.step === 'pricing' || state.step === 'working'} onClick={quote}>
        {state.step === 'working' ? 'The AI Director is writing…' : 'Fresh dialogue from the AI Director (paid, price shown first)'}
      </button>
      {state.step === 'done' && <span className="maestro-muted">New lines in {state.scenes} scene(s).</span>}
      {state.step === 'error' && <span className="maestro-muted">{state.message}</span>}
    </p>
  );
}

function BiblePanel({ plan }) {
  const bible = useMemo(() => buildBible(plan), [plan]);
  const issues = useMemo(() => verifyContinuity(bible, plan), [bible, plan]);
  return (
    <section className="maestro-panel">
      <p className="maestro-muted">Locked assets: every shot draws each character from the same rig, so looks never drift. {issues.length ? `${issues.length} continuity issue(s).` : 'Continuity holds across every shot.'}</p>
      {/* SVG is generated by our own renderer; all user text in it is XML-escaped. */}
      <div className="maestro-svg" dangerouslySetInnerHTML={{ __html: bibleSheetSvg(bible) }} />
      <h3>Character model sheets</h3>
      {bible.characters.map((c) => (
        <div key={c.id} className="maestro-svg" dangerouslySetInnerHTML={{ __html: characterSheetSvg(c.rig) }} />
      ))}
    </section>
  );
}

function ToonPanel({ plan }) {
  const [episode, setEpisode] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [voices, setVoices] = useState(true);
  const holder = useRef(null);
  const spoken = useRef(new Set());
  const ep = plan.episodes.find((e) => e.number === episode) || plan.episodes[0];
  const rigs = useMemo(() => Object.fromEntries(plan.cast.map((c) => [c.id, c.rig])), [plan]);
  const names = useMemo(() => Object.fromEntries(plan.cast.map((c) => [c.id, c.short])), [plan]);
  const shots = useMemo(() => {
    let t = 0;
    return ep.scenes.flatMap((sc) =>
      sc.shots.map((sh) => {
        const c = compileShot(sh, { rigs });
        const out = { c, start: t };
        t += c.duration;
        return out;
      }),
    );
  }, [ep, rigs]);
  const total = shots.reduce((s, x) => s + x.c.duration, 0);

  const draw = useCallback(
    (t) => {
      const i = Math.max(0, shots.findIndex((x) => t < x.start + x.c.duration));
      const s = shots[i] || shots[shots.length - 1];
      if (!s || !holder.current) return;
      const sample = sampleShot(s.c, t - s.start);
      holder.current.innerHTML = frameSvg(sample, { rigs, names, width: 960, height: 540, watermark: 'CINEX ZERO preview' });
      if (voices && playing && typeof window !== 'undefined' && window.speechSynthesis) {
        for (const l of s.c.lines) {
          const key = `${episode}:${l.id}`;
          if (t - s.start >= l.start && !spoken.current.has(key)) {
            spoken.current.add(key);
            const u = new SpeechSynthesisUtterance(l.text);
            const rig = rigs[l.speaker];
            u.pitch = 0.6 + ((rig?.voice?.pitch ?? 50) / 99) * 1.2;
            u.rate = 1.05;
            window.speechSynthesis.speak(u);
          }
        }
      }
    },
    [shots, rigs, names, voices, playing, episode],
  );

  useEffect(() => {
    draw(time);
  }, [time, draw]);

  useEffect(() => {
    if (!playing) return undefined;
    let raf;
    let last = performance.now();
    const loop = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      setTime((t) => {
        const n = t + dt;
        if (n >= total) {
          setPlaying(false);
          return total;
        }
        return n;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, total]);

  const play = () => {
    if (time >= total - 0.05) setTime(0);
    spoken.current = new Set();
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    setPlaying(true);
  };

  return (
    <section className="maestro-panel">
      <div className="maestro-row">
        <label>
          Episode
          <select value={episode} onChange={(e) => { setEpisode(Number(e.target.value)); setTime(0); setPlaying(false); }}>
            {plan.episodes.map((e) => (
              <option key={e.number} value={e.number}>{e.number}. {e.title}</option>
            ))}
          </select>
        </label>
        <label className="maestro-inline">
          <input type="checkbox" checked={voices} onChange={(e) => setVoices(e.target.checked)} /> Voices (your browser&apos;s speech, free)
        </label>
      </div>
      <div className="maestro-player" ref={holder} />
      <div className="maestro-row">
        {playing ? (
          <button type="button" onClick={() => { setPlaying(false); window.speechSynthesis?.cancel(); }}>Pause</button>
        ) : (
          <button type="button" className="maestro-primary" onClick={play}>Play</button>
        )}
        <input aria-label="Timeline" type="range" min={0} max={total} step={0.04} value={time} onChange={(e) => { setPlaying(false); setTime(Number(e.target.value)); }} />
        <span className="maestro-muted">{time.toFixed(1)}s / {total.toFixed(1)}s</span>
      </div>
      <p className="maestro-muted">Preview timing uses estimated line lengths. The CINEX ZERO render records real voices and syncs lips to them.</p>
    </section>
  );
}

function AcademyPanel({ plan, memory, record }) {
  const [results, setResults] = useState({});
  const level = levelFor(memory.xp);
  return (
    <section className="maestro-panel">
      <p>
        <strong>{level.title}</strong> · {memory.xp} XP{level.next ? ` · ${level.next.xp - memory.xp} XP to ${level.next.title}` : ''}
      </p>
      {COURSES.map((course) => (
        <div key={course.id} className="maestro-course">
          <h3>{course.title}</h3>
          {course.lessons.map((l) => {
            const done = memory.lessons[l.id]?.score >= 70;
            const r = results[l.id];
            return (
              <div key={l.id} className={`maestro-lesson ${done ? 'is-done' : ''}`}>
                <p>
                  <strong>{done ? '✓ ' : ''}{l.title}</strong> <span className="maestro-muted">+{l.xp} XP</span>
                </p>
                <p>{l.teaches}</p>
                <p className="maestro-muted">Exercise: {l.exercise}</p>
                <button
                  type="button"
                  onClick={() => {
                    const g = gradeLesson(l.id, { plan });
                    setResults((s) => ({ ...s, [l.id]: g }));
                    record('lesson_completed', { lesson: l.id, score: g.score, xp: l.xp });
                  }}
                >
                  Check my current plan
                </button>
                {r && (
                  <ul className="maestro-checks">
                    <li className={r.passed ? 'ok' : 'bad'}>Score {r.score}/100 {r.passed ? '— passed' : '— try again'}</li>
                    {r.feedback.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}

function ZeroPanel({ plan }) {
  const [mode, setMode] = useState('zero');
  const [cloudVoice, setCloudVoice] = useState(false);
  const [cloudRender, setCloudRender] = useState(false);
  const [episode, setEpisode] = useState(plan.episodes[0]?.number || 1);
  const [job, setJob] = useState({ step: 'idle' });
  const abort = useRef(null);
  const quote = useMemo(() => quoteProduction(plan, { mode, options: { cloudVoice, cloudRender } }), [plan, mode, cloudVoice, cloudRender]);
  const spend = checkSpend({ quoteCredits: quote.total_credits });
  useEffect(() => () => abort.current?.abort(), []);

  const make = async () => {
    const controller = new AbortController();
    abort.current = controller;
    const started = Date.now();
    setJob({ step: 'working', percent: 0, label: 'Getting ready…' });
    try {
      const { renderEpisodeInBrowser } = await import('@/lib/maestro/zero/browser-render');
      const result = await renderEpisodeInBrowser(plan, {
        episode,
        signal: controller.signal,
        onProgress: ({ stage, done, total }) => {
          if (stage !== 'frames') return;
          const percent = Math.round((done / Math.max(1, total)) * 100);
          const elapsed = (Date.now() - started) / 1000;
          const left = done > 12 ? Math.max(0, Math.round((elapsed / done) * (total - done))) : null;
          setJob({ step: 'working', percent, label: left === null ? 'Drawing your episode…' : `Drawing your episode… about ${left < 60 ? `${left} s` : `${Math.ceil(left / 60)} min`} left` });
        },
      });
      const ep = plan.episodes.find((e) => e.number === episode);
      const name = `${plan.series.title} - Episode ${episode} - ${ep?.title || ''}`.replace(/[^a-z0-9 \-]+/gi, '').trim();
      saveBlobToDevice(result.blob, `${name}.mp4`);
      setJob({ step: 'done', seconds: Math.round(result.seconds) });
    } catch (e) {
      if (e?.name === 'AbortError') return setJob({ step: 'idle' });
      setJob({ step: 'error', message: e.message || 'The video could not be made.' });
    }
    return undefined;
  };

  return (
    <section className="maestro-panel">
      <div className="maestro-download">
        <h2>Download my video (free)</h2>
        <p className="maestro-muted">Your episode is made right here on this device. Nothing is uploaded and nothing is charged. Keep this page open while it works.</p>
        <div className="maestro-row">
          <label>
            Episode
            <select value={episode} disabled={job.step === 'working'} onChange={(e) => setEpisode(Number(e.target.value))}>
              {plan.episodes.map((e) => (
                <option key={e.number} value={e.number}>Episode {e.number}: {e.title}</option>
              ))}
            </select>
          </label>
        </div>
        {job.step === 'working' ? (
          <div className="maestro-progress">
            <div className="maestro-progress-bar"><span style={{ width: `${job.percent}%` }} /></div>
            <p className="maestro-muted">{job.percent}% · {job.label}</p>
            <button type="button" onClick={() => abort.current?.abort()}>Cancel</button>
          </div>
        ) : (
          <button type="button" className="maestro-primary maestro-big" onClick={make}>Download my video</button>
        )}
        {job.step === 'done' && <p className="maestro-banner">Your {job.seconds}-second episode is saved to your device.</p>}
        {job.step === 'error' && <p className="maestro-banner">{job.message}</p>}
        <p className="maestro-muted">Characters speak in their cartoon voices, with subtitles. Fully spoken voices are coming with cloud voices.</p>
      </div>

      <details>
        <summary>Pricing proposal (for review, nothing here charges you)</summary>
        <div className="maestro-row">
          {['zero', 'hybrid', 'cloud'].map((m) => (
            <label key={m} className="maestro-inline">
              <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} /> {m === 'zero' ? 'CINEX ZERO (on your device, free)' : m === 'hybrid' ? 'Hybrid' : 'Cloud'}
            </label>
          ))}
        </div>
        {mode === 'hybrid' && (
          <div className="maestro-row">
            <label className="maestro-inline"><input type="checkbox" checked={cloudRender} onChange={(e) => setCloudRender(e.target.checked)} /> Render in the cloud</label>
            <label className="maestro-inline"><input type="checkbox" checked={cloudVoice} onChange={(e) => setCloudVoice(e.target.checked)} /> Cloud voices</label>
          </div>
        )}
        <table className="maestro-quote">
          <thead>
            <tr><th>Item</th><th>Basis</th><th>Our cost</th><th>Credits</th></tr>
          </thead>
          <tbody>
            {quote.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.item}</td>
                <td>{l.basis}</td>
                <td>{l.cost_cents === null ? '—' : `$${(l.cost_cents / 100).toFixed(2)}`}</td>
                <td>{l.credits}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={3}>Total ({quote.runtime_seconds}s of animation)</td><td>{quote.total_credits} credits (${quote.total_usd.toFixed(2)})</td></tr>
          </tfoot>
        </table>
        {quote.warnings.map((w, i) => (
          <p key={i} className="maestro-muted">{w}</p>
        ))}
        <p className="maestro-muted">Spend guard: {spend.reasons.join(' ') || (spend.needsConfirmation ? 'You would be asked to confirm first.' : 'Within your limits.')}</p>
      </details>
    </section>
  );
}
