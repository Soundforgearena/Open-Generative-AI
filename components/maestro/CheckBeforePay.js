'use client';

// "Check before you pay" (free): the Production Bible and the storyboard of
// exactly what will be made, built on this device from the plan. The
// storyboard is the Studio's own scene list (framing, who, action, line and
// seconds), so what the creator checks here is what gets made.

import { useMemo, useState } from 'react';
import { partsPlan, studioVoicedEpisodePlan } from '@/lib/maestro/studio-handoff';

const Row = ({ label, value }) => (value ? <p><b>{label}</b> {value}</p> : null);

export default function CheckBeforePay({ plan, pictures = {} }) {
  const [tab, setTab] = useState('bible');
  const parts = useMemo(() => {
    if (!plan) return [];
    const p = partsPlan(plan);
    return p.episodes.map((e) => ({ ep: e, v: studioVoicedEpisodePlan(p, e.number) })).filter((x) => x.v);
  }, [plan]);
  if (!plan) return null;
  const s = plan.series || {};
  const seconds = parts.reduce((a, x) => a + x.v.total_ms / 1000, 0);
  const scenes = parts.reduce((a, x) => a + x.v.plan.scenes.length, 0);
  return (
    <details className="qc-checkpay">
      <summary>Check before you pay <span className="mp-free">Free</span> <em>Production Bible and storyboard of all {scenes} scenes</em></summary>
      <div className="qc-toggle" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'bible'} className={tab === 'bible' ? 'is-on' : ''} onClick={() => setTab('bible')}>Production Bible</button>
        <button type="button" role="tab" aria-selected={tab === 'board'} className={tab === 'board' ? 'is-on' : ''} onClick={() => setTab('board')}>Storyboard</button>
      </div>

      {tab === 'bible' ? (
        <div className="cb-bible">
          <h3>{s.title}{s.rating ? <span className="cb-tag">{s.rating}</span> : null}</h3>
          {s.tagline && <p className="cb-tagline">{s.tagline}</p>}
          <Row label="Story" value={s.logline} />
          <Row label="World" value={s.setting} />
          <Row label="Genre" value={s.genre_words || s.genre} />
          <Row label="Tone" value={s.tone} />
          <Row label="Music" value={s.music} />
          <Row label="Look" value="Anime: crisp line art, cel shading, painted backgrounds, cinematic action." />
          <h4>Characters ({plan.cast.length})</h4>
          <div className="cb-cast">
            {plan.cast.map((c) => (
              <div key={c.id} className="cb-person">
                <div className="qc-avatar" aria-hidden="true">
                  {pictures[c.name]
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={pictures[c.name]} alt="" />
                    : <span>{(c.short || c.name || '?')[0].toUpperCase()}</span>}
                </div>
                <div>
                  <p className="cb-name">{c.name}{c.alias ? ` · ${c.alias}` : ''}</p>
                  <p className="cb-role">{[c.role, c.age ? `age ${c.age}` : ''].filter(Boolean).join(' · ')}</p>
                  <Row label="Looks" value={c.look_text || c.looks} />
                  <Row label="Wears" value={c.outfit_text} />
                  <Row label="Powers" value={c.powers} />
                  <Row label="Weakness" value={c.weakness} />
                  <Row label="Voice" value={c.voice_text} />
                  <Row label="Wants" value={c.goal} />
                  <Row label="Relationships" value={c.relationships} />
                  <Row label="Track" value={c.continuity} />
                  {!pictures[c.name] && <p className="cb-hint">No picture yet: drawn from the description. Add one with + Picture to lock the face.</p>}
                </div>
              </div>
            ))}
          </div>
          {plan.locations?.length > 0 && (
            <>
              <h4>Places ({plan.locations.length})</h4>
              <ul className="cb-list">{plan.locations.map((l) => <li key={l.id}><b>{l.name}</b> {l.description && l.description !== l.name ? l.description : ''}</li>)}</ul>
            </>
          )}
          {s.continuity_rules?.length > 0 && (
            <>
              <h4>Continuity rules</h4>
              <ul className="cb-list">{s.continuity_rules.map((r) => <li key={r}>{r}</li>)}</ul>
            </>
          )}
          {s.season?.length > 0 && (
            <>
              <h4>Season</h4>
              <ol className="cb-list">{s.season.map((e) => <li key={e.number}><b>{e.title}</b> {e.story}</li>)}</ol>
              <p className="cb-hint">This make is episode 1. The rest of the season stays in the Bible for the next episodes.</p>
            </>
          )}
        </div>
      ) : (
        <div className="cb-board">
          <p className="cb-hint">About {Math.round(seconds / 60) || '<1'} min · {scenes} scenes{parts.length > 1 ? ` in ${parts.length} parts of about 2 minutes` : ''}. Each card is one AI video shot.</p>
          {parts.map(({ ep, v }) => (
            <div key={ep.number} className="cb-part">
              {parts.length > 1 && <h4>{ep.title}</h4>}
              <ol className="cb-shots">
                {v.plan.scenes.map((sc, i) => (
                  <li key={i} className="cb-shot">
                    <div className="cb-shot-head"><span>{i + 1}</span>{sc.shot_direction.replace(/\.? ?Anime\.$/, '')}<em>{sc.duration_seconds}s</em></div>
                    <p>{sc.prompt.replace(/ Dynamic anime action:.*$/, '').slice(0, 320)}</p>
                    {sc.dialogue && <p className="cb-line">🎙 {sc.dialogue}</p>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </details>
  );
}
