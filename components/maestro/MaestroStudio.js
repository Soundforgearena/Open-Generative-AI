'use client';

// Maestro: Showrunner, Production Bible, Toon Studio preview, Academy and
// CINEX ZERO pricing in one place. Everything on this page runs in the
// browser: planning, the animation preview and voices (the browser's own
// speech engine) cost nothing and call no AI provider.

import { useSearchParams } from 'next/navigation';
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
import { getDirectorPricing, maestroStudio, maestroVoices, requestMaestroConcept, requestMaestroDialogue, saveBlobToDevice } from '@/lib/cinexvideo-client';
import { VIDEO_TIERS } from '@/lib/generation/video-tiers';
import Link from 'next/link';
import CharacterStudio from './CharacterStudio';
import QuickCartoon from './QuickCartoon';
import AskAiDirectorButton from '@/components/AskAiDirectorButton';

// Paid cloud dialogue is offered only where the server mode is switched on.
const directorDialogueEnabled = process.env.NEXT_PUBLIC_CINEX_MAESTRO_DIRECTOR === 'on';
const FINAL_VOICES_ON = process.env.NEXT_PUBLIC_CINEX_MAESTRO_VOICES === 'on';
const RADIO = { display: 'flex', alignItems: 'center', gap: 8, flexDirection: 'row' };

const MEMORY_KEY = 'cinex.maestro.memory.v1';
const DRAFT_KEY = 'cinex.maestro.draft.v1';
// Two separate paths. The anime path is just "Make my cartoon". The
// Showrunner path holds the planning tools; its last step hands the plan to
// AI video.
const SERIES_TABS = [
  ['showrunner', '1 · Plan the series'],
  ['characters', '2 · Design characters'],
  ['bible', '3 · Production Bible'],
  ['toon', '4 · Free storyboard'],
  ['zero', '5 · Make it as AI video'],
  ['academy', 'Academy'],
];
const PATHS = ['anime', 'series'];

function readPath() {
  try {
    const v = new URLSearchParams(window.location.search).get('path');
    return PATHS.includes(v) ? v : null;
  } catch {
    return null;
  }
}

function PathChooser({ onPick }) {
  return (
    <div className="mp-choose">
      <button type="button" className="mp-card is-main" onClick={() => onPick('anime')}>
        <span className="mp-icon" aria-hidden="true">🎬</span>
        <span className="mp-text">
          <strong>Make an anime cartoon</strong>
          <span>Add your characters, say what happens, and we make a finished anime episode with AI video and acted voices.</span>
          <em>Paid per episode. You see the exact price before anything is charged.</em>
        </span>
        <span className="mp-go" aria-hidden="true">›</span>
      </button>
      <button type="button" className="mp-card" onClick={() => onPick('series')}>
        <span className="mp-icon" aria-hidden="true">📝</span>
        <span className="mp-text">
          <strong>Plan a whole series with the Showrunner</strong>
          <span>Map out episodes, scenes and dialogue, design your cast, and watch a storyboard before you spend anything.</span>
          <em>Free to plan. It runs on your device with no AI fees. You only pay if you ask the AI Director for help or turn an episode into AI video.</em>
        </span>
        <span className="mp-go" aria-hidden="true">›</span>
      </button>
    </div>
  );
}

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
  const [path, setPathState] = useState(null);
  const [tab, setTab] = useState('showrunner');
  const search = useSearchParams();
  const urlPath = search?.get('path');
  useEffect(() => { setPathState(readPath()); }, [urlPath]);
  const setPath = (next) => {
    setPathState(next);
    if (next === 'series') setTab('showrunner');
    try {
      const url = new URL(window.location.href);
      if (next) url.searchParams.set('path', next); else url.searchParams.delete('path');
      window.history.pushState(null, '', url);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch { /* ignore */ }
  };
  useEffect(() => {
    const onPop = () => setPathState(readPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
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

  if (!path) return <div className="maestro"><PathChooser onPick={setPath} /></div>;

  if (path === 'anime') {
    return (
      <div className="maestro">
        <div className="mp-bar">
          <strong>🎬 Anime cartoon</strong>
          <button type="button" className="mp-switch" onClick={() => setPath(null)}>Change</button>
        </div>
        <QuickCartoon memory={memory} onPlan={(p, inp) => { setPlan(p); setInput((cur) => ({ ...cur, ...inp })); }} />
        <p className="mp-other">Want to plan a whole series first? <button type="button" onClick={() => setPath('series')}>Use the free Showrunner</button></p>
      </div>
    );
  }

  return (
    <div className="maestro">
      <div className="mp-bar">
        <strong>📝 Showrunner</strong>
        <span className="mp-free">Free to plan</span>
        <button type="button" className="mp-switch" onClick={() => setPath(null)}>Change</button>
      </div>
      <p className="mp-why">The Showrunner plans on your device, so planning, the Production Bible and the storyboard cost nothing. You only pay for the AI Director&apos;s writing help (priced first) or when you make an episode as AI video in step 5.</p>
      <nav className="maestro-tabs mp-steps" aria-label="Showrunner steps">
        {SERIES_TABS.map(([id, label]) => (
          <button key={id} type="button" className={`${tab === id ? 'is-active' : ''}${id === 'zero' ? ' is-video' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>
      {tab === 'showrunner' && <ShowrunnerPanel input={input} setInput={setInput} plan={plan} setPlan={setPlan} makePlan={makePlan} feedback={feedback} record={record} />}
      {tab === 'characters' && <CharacterStudio input={input} setInput={setInput} plan={plan} makePlan={makePlan} />}
      {tab === 'bible' && plan && <BiblePanel plan={plan} />}
      {tab === 'toon' && plan && <ToonPanel plan={plan} />}
      {tab === 'academy' && plan && <AcademyPanel plan={plan} memory={memory} record={record} />}
      {tab === 'zero' && plan && <ZeroPanel plan={plan} />}
      {tab !== 'zero' && (
        <p className="mp-next">
          <span className="maestro-level">{levelFor(memory.xp).title} · {memory.xp} XP · Academy {academyProgress(memory).percent}%</span>
          <button type="button" className="maestro-primary" onClick={() => setTab(SERIES_TABS[Math.min(SERIES_TABS.findIndex(([id]) => id === tab) + 1, 4)][0])}>Next step ›</button>
        </p>
      )}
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
        <AskAiDirectorButton fieldType="idea" label="Premise" value={input.premise} context={{ sourceType: 'maestro', style: 'Japanese TV anime' }} onApply={(t) => setInput((s) => ({ ...s, premise: t.slice(0, 600) }))} />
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
      <AskAiDirectorButton fieldType="idea" label="Your idea" value={idea} context={{ sourceType: 'maestro', style: 'Japanese TV anime' }} onApply={(t) => setIdea(t.slice(0, 1500))} />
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

const STUDIO_ON = process.env.NEXT_PUBLIC_CINEX_MAESTRO_STUDIO === 'on';

/**
 * The finished episode: sends the show to the Studio, where every scene is
 * made with AI video from the cast sheet. Prices come from the Studio's own
 * live price rules and are shown before anything is sent; sending is free,
 * and nothing is made or charged until the creator presses make in the Studio.
 */
function StudioHandoff({ plan }) {
  const [tier, setTier] = useState('standard');
  const [aspect, setAspect] = useState('16:9');
  const [estimate, setEstimate] = useState({ step: 'idle' });
  const [sent, setSent] = useState({ step: 'idle' });
  const key = `${plan.id}:${tier}`;

  useEffect(() => {
    if (!STUDIO_ON) return undefined;
    let live = true;
    setEstimate({ step: 'loading' });
    maestroStudio('estimate', { plan, video_tier: tier })
      .then((r) => live && setEstimate({ step: 'ready', ...r }))
      .catch((e) => live && setEstimate({ step: 'error', message: e.message || 'Prices are not available right now.' }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!STUDIO_ON) {
    return (
      <div className="maestro-download">
        <h2>Make the finished episode</h2>
        <p className="maestro-muted">Finished episodes are made with AI video in the Studio, from your characters&apos; sheets, with the price shown before anything runs. This opens soon.</p>
      </div>
    );
  }

  const voices = estimate.step === 'ready' ? estimate.voices : null;
  const send = async () => {
    setSent({ step: 'working' });
    try {
      const { newRequestKey } = await import('@/lib/maestro/zero/final-voice-browser');
      const r = await maestroStudio('create', { plan, video_tier: tier, aspect_ratio: aspect, idempotency_key: newRequestKey() });
      setSent({ step: 'done', ...r });
    } catch (e) {
      setSent({ step: 'error', message: e.message || 'Your show could not be sent to the Studio.' });
    }
  };

  return (
    <div className="maestro-download">
      <h2>Make the finished episode</h2>
      <p className="maestro-muted">Each scene is made as anime-style AI video, and every character keeps the same design in every shot.{FINAL_VOICES_ON ? ' Your characters\u2019 voices are recorded first, and every speaking shot is lip-synced to them.' : ''}</p>
      <div className="maestro-row">
        <label>
          Video quality
          <select value={tier} disabled={sent.step === 'working' || sent.step === 'done'} onChange={(e) => setTier(e.target.value)}>
            {VIDEO_TIERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <label>
          Shape
          <select value={aspect} disabled={sent.step === 'working' || sent.step === 'done'} onChange={(e) => setAspect(e.target.value)}>
            <option value="16:9">Wide (16:9)</option>
            <option value="9:16">Tall (9:16)</option>
            <option value="1:1">Square (1:1)</option>
          </select>
        </label>
      </div>
      <p className="maestro-muted">{VIDEO_TIERS.find((t) => t.id === tier)?.blurb}</p>
      {estimate.step === 'loading' && <p className="maestro-muted">Working out the price…</p>}
      {estimate.step === 'error' && <p className="maestro-banner">{estimate.message}</p>}
      {estimate.step === 'ready' && (
        <table className="maestro-quote">
          <thead><tr><th>Episode</th><th>Scenes</th><th>Length</th><th>About</th></tr></thead>
          <tbody>
            {estimate.episodes.map((e) => (
              <tr key={e.number}><td>Episode {e.number}</td><td>{e.scenes}</td><td>{e.seconds} s</td><td>{e.credits.toLocaleString()} credits (${e.usd.toFixed(2)})</td></tr>
            ))}
            {voices && <tr><td>Voices (all episodes)</td><td /><td /><td>{voices.typical_credits.toLocaleString()} credits (never more than {voices.max_credits.toLocaleString()})</td></tr>}
            <tr><td><strong>Whole show</strong></td><td /><td /><td><strong>{estimate.total_credits.toLocaleString()} credits (${(estimate.total_credits / 100).toFixed(2)})</strong></td></tr>
          </tbody>
        </table>
      )}
      {sent.step === 'done' ? (
        <div className="maestro-banner">
          <p>Your show is in the Studio as {sent.episodes.length} episode{sent.episodes.length === 1 ? '' : 's'}.{sent.voiced ? ` The voices are recorded${sent.voice_credits_charged != null ? ` (${sent.voice_credits_charged} credits)` : ''}.` : ''}{sent.cast_sheet ? ' Every picture is drawn from your cast sheet.' : ''} Press Make my episode in the Studio to make the pictures and video.</p>
          {sent.episodes.map((e) => (
            <Link key={e.project_id} className="cinex-route-primary" href={`/studio?project=${encodeURIComponent(e.project_id)}&welcome=1`}>Open episode {e.number} in the Studio</Link>
          ))}
        </div>
      ) : (
        <button type="button" className="maestro-primary maestro-big" disabled={sent.step === 'working' || estimate.step !== 'ready'} onClick={send}>
          {sent.step === 'working' ? (voices ? 'Recording the voices and building your episodes… (about a minute)' : 'Sending to the Studio…') : voices ? `Record the voices and send to the Studio (about ${voices.typical_credits} credits)` : 'Send my show to the Studio (free)'}
        </button>
      )}
      {sent.step === 'error' && <p className="maestro-banner">{sent.message}</p>}
    </div>
  );
}

function ZeroPanel({ plan }) {
  const [mode, setMode] = useState('zero');
  const [cloudVoice, setCloudVoice] = useState(false);
  const [cloudRender, setCloudRender] = useState(false);
  const [episode, setEpisode] = useState(plan.episodes[0]?.number || 1);
  const [job, setJob] = useState({ step: 'idle' });
  const [voiceChoice, setVoiceChoice] = useState('draft');
  const [finalQuote, setFinalQuote] = useState({ step: 'idle' });
  const abort = useRef(null);
  useEffect(() => {
    if (voiceChoice !== 'final') return undefined;
    let live = true;
    setFinalQuote({ step: 'loading' });
    maestroVoices('quote', { plan, episode })
      .then((r) => live && setFinalQuote({ step: 'ready', ...r.quote }))
      .catch((e) => live && setFinalQuote({ step: 'error', message: e.status === 401 ? 'Sign in to use final voices.' : e.message }));
    return () => { live = false; };
  }, [voiceChoice, plan, episode]);
  const quote = useMemo(() => quoteProduction(plan, { mode, options: { cloudVoice, cloudRender } }), [plan, mode, cloudVoice, cloudRender]);
  const spend = checkSpend({ quoteCredits: quote.total_credits });
  useEffect(() => () => abort.current?.abort(), []);

  const make = async () => {
    const controller = new AbortController();
    abort.current = controller;
    const started = Date.now();
    setJob({ step: 'working', percent: 0, label: 'Getting the voices ready…' });
    try {
      const { renderEpisodeInBrowser, voicesFromSceneTakes } = await import('@/lib/maestro/zero/browser-render');
      let finalVoices = {};
      let charged = null;
      if (voiceChoice === 'final') {
        setJob({ step: 'working', percent: 5, label: 'Recording the final voices…' });
        const { decodeVoiceAudio, newRequestKey } = await import('@/lib/maestro/zero/final-voice-browser');
        const res = await maestroVoices('record', { plan, episode, idempotency_key: newRequestKey() });
        charged = res.credits_charged;
        const takes = [];
        for (const sc of res.scenes || []) {
          if (!sc.audio) continue;
          try { takes.push({ sceneId: sc.sceneId, ...(await decodeVoiceAudio(sc.audio)) }); } catch { /* this scene shows subtitles only */ }
        }
        finalVoices = voicesFromSceneTakes(plan, episode, takes);
      }
      const ep0 = plan.episodes.find((e) => e.number === episode);
      const lineCount = (ep0?.scenes || []).reduce((a, sc) => a + sc.lines.filter((l) => String(l.text || '').trim()).length, 0);
      const voices = finalVoices;
      const usedFinal = Object.keys(finalVoices).length;
      const drawStart = Date.now();
      const result = await renderEpisodeInBrowser(plan, {
        episode,
        voices,
        signal: controller.signal,
        onProgress: ({ stage, done, total }) => {
          if (stage !== 'frames') return;
          const percent = Math.round((done / Math.max(1, total)) * 100);
          const elapsed = (Date.now() - drawStart) / 1000;
          const left = done > 12 ? Math.max(0, Math.round((elapsed / done) * (total - done))) : null;
          setJob({ step: 'working', percent, label: left === null ? 'Drawing your preview…' : `Drawing your preview… about ${left < 60 ? `${left} s` : `${Math.ceil(left / 60)} min`} left` });
        },
      });
      const ep = plan.episodes.find((e) => e.number === episode);
      const name = `${plan.series.title} - Episode ${episode} - ${ep?.title || ''}`.replace(/[^a-z0-9 \-]+/gi, '').trim();
      saveBlobToDevice(result.blob, `${name}.mp4`);
      setJob({ step: 'done', seconds: Math.round(result.seconds), usedFinal, allFinal: usedFinal >= lineCount, charged, took: Math.round((Date.now() - started) / 1000) });
    } catch (e) {
      if (e?.name === 'AbortError') return setJob({ step: 'idle' });
      setJob({ step: 'error', message: e.status === 401 ? 'Sign in to use final voices.' : e.message || 'The video could not be made.' });
    }
    return undefined;
  };

  return (
    <section className="maestro-panel">
      <StudioHandoff plan={plan} />

      <div className="maestro-download">
        <h2>Free storyboard preview</h2>
        <p className="maestro-muted">A quick cartoon storyboard of your episode, so you can check the story, timing and dialogue before you pay for anything. It is made on this device.</p>
        <p className="maestro-banner">The free preview has music and subtitles, with no voices.{FINAL_VOICES_ON ? ' Add your characters\u2019 final voices to hear the dialogue acted out.' : ''}</p>
        {FINAL_VOICES_ON && (
          <fieldset style={{ border: 0, padding: 0, display: 'grid', gap: 8 }}>
            <legend>Voices in this preview</legend>
            <label style={RADIO}><input type="radio" name="voices" checked={voiceChoice === 'draft'} disabled={job.step === 'working'} onChange={() => setVoiceChoice('draft')} /> Subtitles only (free)</label>
            <label style={RADIO}>
              <input type="radio" name="voices" checked={voiceChoice === 'final'} disabled={job.step === 'working'} onChange={() => setVoiceChoice('final')} /> Final voices
              {voiceChoice === 'final' && finalQuote.step === 'ready' && ` (about ${finalQuote.typical_credits} credits, never more than ${finalQuote.max_credits})`}
              {voiceChoice === 'final' && finalQuote.step === 'loading' && ' (getting the price…)'}
            </label>
            {voiceChoice === 'final' && finalQuote.step === 'error' && <p className="maestro-muted">{finalQuote.message}</p>}
          </fieldset>
        )}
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
          <button type="button" className="maestro-big" disabled={voiceChoice === 'final' && finalQuote.step !== 'ready'} onClick={make}>{voiceChoice === 'final' && finalQuote.step === 'ready' ? `Download preview with final voices (about ${finalQuote.typical_credits} credits)` : 'Download free preview'}</button>
        )}
        {job.step === 'done' && (
          <p className="maestro-banner">
            Your {job.seconds}-second preview is saved to your device.
            {job.allFinal ? ' It uses the final voices.' : job.usedFinal ? ' A few lines show as subtitles only because their voice could not be recorded.' : ''}
            {job.charged != null ? ` Charged ${job.charged} credits.` : ''}
          </p>
        )}
        {job.step === 'error' && <p className="maestro-banner">{job.message}</p>}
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
