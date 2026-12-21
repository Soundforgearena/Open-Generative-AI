'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  addSeriesEpisode,
  createSeries,
  getDirectorPricing,
  listSeries,
  recoverDirector,
  requestSeriesEpisodePlan,
  requestSeriesPlan,
  saveSeriesEpisode,
} from '@/lib/cinexvideo-client';
import VideoTierPicker from '@/components/VideoTierPicker';
import AskAiDirectorButton from '@/components/AskAiDirectorButton';

const EPISODE_COUNTS = [3, 4, 5, 6, 8, 10, 12];
const LENGTHS = [30, 60, 90, 120];
const RATIOS = { '9:16': '9:16 · tall (TikTok, Reels, Shorts)', '16:9': '16:9 · wide (YouTube, TV)', '1:1': '1:1 · square' };
const STYLES = ['Cinematic', 'Neo-noir', 'Documentary', 'Animation', 'Commercial'];
const usd = (credits) => `$${(credits / 100).toFixed(2)}`;
const lengthLabel = (s) => (s < 60 ? `${s} seconds` : `${s / 60} minute${s > 60 ? 's' : ''}`.replace('1.5 minutes', '90 seconds'));

/** Confirms a paid Director call with its usual and maximum price. */
function PriceConfirm({ title, body, price, paidAvailable, atCost, busy, onConfirm, onCancel }) {
  const canAfford = !price || atCost || !Number.isFinite(paidAvailable) || paidAvailable >= price.max_credits;
  return (
    <div className="cinex-plan-confirm" role="dialog" aria-label={title}>
      <strong>{title}</strong>
      <span>{body} Usually about {price?.typical_credits ?? '…'} credits, never more than {price?.max_credits ?? '…'} (1 credit = $0.01), paid with purchased credits. If it fails, you are not charged.</span>
      {Number.isFinite(paidAvailable) && !atCost && <span>Your purchased credits: {paidAvailable}</span>}
      {!canAfford && <span className="cinex-form-error">You need at least {price.max_credits} purchased credits. <Link href="/account?buy=1">Buy credits</Link></span>}
      <div className="cinex-plan-actions">
        <button type="button" className="cinex-route-primary" disabled={busy || !canAfford} onClick={onConfirm}>{busy ? 'The Director is writing...' : `Confirm · max ${price?.max_credits ?? '…'} credits`}</button>
        <button type="button" className="cinex-route-secondary-link" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function CastList({ characters }) {
  if (!characters?.length) return <p className="cinex-series-muted">No characters yet. The Director adds them as the story introduces them.</p>;
  return (
    <ul className="cinex-series-cast">
      {characters.map((c) => (
        <li key={c.name}>
          <strong>{c.name}</strong>{c.role ? <span> · {c.role}</span> : null}
          {c.look && <p><em>Look:</em> {c.look}</p>}
          {c.outfit && <p><em>Wears:</em> {c.outfit}</p>}
          {c.voice && <p><em>Voice:</em> {c.voice}</p>}
          {c.relationships && <p><em>Relationships:</em> {c.relationships}</p>}
        </li>
      ))}
    </ul>
  );
}

function ThreadList({ threads }) {
  if (!threads?.length) return null;
  return (
    <ul className="cinex-series-threads">
      {threads.map((t) => (
        <li key={t.name}>
          <strong>{t.name}</strong> <span className={`cinex-series-thread is-${t.status}`}>{t.status}</span>
          {t.payoff_episode ? <span className="cinex-series-muted"> · pays off in episode {t.payoff_episode}</span> : null}
          {t.setup && <p>{t.setup}</p>}
        </li>
      ))}
    </ul>
  );
}

/**
 * The AI Director at series level: plan every episode as one storyline, or
 * write episodes yourself and let the Director connect them. Characters keep
 * the same name, look, outfit and voice in every episode.
 */
export default function SeriesPlanner({ startFromProject = null }) {
  const [pricing, setPricing] = useState(null);
  const [seriesList, setSeriesList] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [form, setForm] = useState({ idea: '', episodes: 6, seconds: 60, aspect_ratio: '9:16', style: 'Cinematic', videoTier: 'standard' });
  const [estimate, setEstimate] = useState(null);
  const [ownText, setOwnText] = useState({});
  const [planned, setPlanned] = useState(null);
  // A paid result whose free save failed: kept so saving can be retried.
  const [unsaved, setUnsaved] = useState(null);

  const reload = useCallback(async (selectId) => {
    const list = await listSeries().catch(() => []);
    setSeriesList(list);
    if (selectId) setSelectedId(selectId);
    return list;
  }, []);

  useEffect(() => {
    getDirectorPricing().then(setPricing).catch(() => setPricing(null));
    reload();
  }, [reload]);

  // Plans that finished while the page was closed: fetched again (no new
  // charge) and saved, so nothing paid for is ever lost.
  useEffect(() => {
    let live = true;
    (async () => {
      const series = await recoverDirector('series-plan').catch(() => null);
      if (live && series?.data?.series && series.context?.form) {
        setMessage('Your series plan finished while you were away. Saving it now.');
        await saveSeriesResult(series.data, series.context.form).catch(fail);
      }
      const episode = await recoverDirector('series-episode').catch(() => null);
      if (live && episode?.data?.plan && episode.context?.episode) {
        setMessage(`Episode ${episode.context.episode.number}'s plan finished while you were away. Saving it now.`);
        await saveEpisodeResult(episode.data.plan, episode.context.episode, episode.context.seriesId).catch(fail);
      }
    })();
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const paidAvailable = Number(pricing?.paid_credits_available);
  const atCost = Boolean(pricing?.at_cost);
  const selected = seriesList?.find((s) => s.id === selectedId) || null;
  const fail = (err) => {
    setMessage(`${err?.message || 'The Director is unavailable right now.'}${/credit/i.test(err?.message || '') ? '' : ' You were not charged.'}`);
  };

  async function planWholeSeries() {
    setBusy('series');
    setMessage('');
    try {
      const fields = { episodes: form.episodes, episode_seconds: form.seconds, video_tier: form.videoTier };
      const brief = [
        `Plan a ${form.episodes}-episode ${form.style} vertical drama series, about ${form.seconds} seconds per episode, framed for ${form.aspect_ratio}.`,
        `Idea: ${form.idea.trim()}`,
      ].join('\n');
      const result = await requestSeriesPlan(brief, fields, { slot: 'series-plan', context: { form } });
      setConfirm(null);
      await saveSeriesResult(result, form);
    } catch (err) {
      setConfirm(null);
      fail(err);
    } finally {
      setBusy('');
    }
  }

  async function saveSeriesResult(result, form) {
    {
      const save = async () => {
        const saved = await createSeries(result.series, { style: form.style, aspect_ratio: form.aspect_ratio, duration: form.seconds, video_tier: form.videoTier });
        setUnsaved(null);
        setEstimate(result.estimate || null);
        await reload(saved.series_id);
      };
      await save().catch(() => setUnsaved({ label: 'series', save }));
    }
  }

  function episodeBrief(episode) {
    const style = selected?.style || {};
    const seconds = Number(style.duration) || 60;
    const own = String(ownText[episode.project_id] ?? episode.bridge_screenplay ?? '').trim();
    return [
      `Plan episode ${episode.number} of the series, about ${seconds} seconds, shot by shot${style.style ? `, in a ${style.style} style` : ''}.`,
      `Frame everything for ${style.aspect_ratio || '9:16'}. Scene durations should add up to about ${seconds} seconds.`,
      own ? `The creator wrote this episode themselves. Keep their events and lines, and connect them to the series:\n${own}` : '',
    ].filter(Boolean).join('\n');
  }

  async function planEpisode(episode) {
    if (String(ownText[episode.project_id] ?? episode.bridge_screenplay ?? '').length > 4500) {
      setMessage('This screenplay exceeds the current Director input limit. Select a segment of up to 4,500 characters for this episode; the original import remains saved.');
      setConfirm(null);
      return;
    }
    setBusy(episode.project_id);
    setMessage('');
    try {
      const plan = await requestSeriesEpisodePlan(episodeBrief(episode), episode.project_id, { video_tier: selected?.style?.video_tier }, { slot: 'series-episode', context: { episode, seriesId: selected.id } });
      setConfirm(null);
      await saveEpisodeResult(plan, episode, selected.id);
    } catch (err) {
      setConfirm(null);
      fail(err);
    } finally {
      setBusy('');
    }
  }

  async function saveEpisodeResult(plan, episode, seriesId) {
    {
      if (!plan?.scenes?.length) throw new Error('The Director could not plan this episode. You were not charged.');
      const save = async () => {
        await saveSeriesEpisode(episode.project_id, plan);
        setUnsaved(null);
        setPlanned({ projectId: episode.project_id, number: episode.number, scenes: plan.scenes.length, recap: plan.recap, estimate: plan.estimate || null, newCast: (plan.new_characters || []).map((c) => c.name) });
        await reload(seriesId);
      };
      await save().catch(() => setUnsaved({ label: `episode ${episode.number}`, save }));
    }
  }

  async function addEpisode() {
    setBusy('add');
    setMessage('');
    try {
      await addSeriesEpisode({ seriesId: selected.id });
      await reload(selected.id);
    } catch (err) {
      setMessage(err?.message || 'The episode could not be added.');
    } finally {
      setBusy('');
    }
  }

  async function startFrom(projectId) {
    setBusy('start');
    setMessage('');
    try {
      const result = await addSeriesEpisode({ projectId });
      await reload(result.series_id);
    } catch (err) {
      setMessage(err?.message || 'The series could not be started.');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="cinex-series">
      {startFromProject && !seriesList?.some((s) => s.episodes.some((e) => e.project_id === startFromProject)) && (
        <div className="cinex-plan-confirm" role="region" aria-label="Continue your episode as a series">
          <strong>Turn your episode into a series</strong>
          <span>Your episode becomes episode 1 and its cast becomes the series cast. Then add episode 2: write it yourself or let the Director write it, and it picks up the story with the same characters. Free.</span>
          <div className="cinex-plan-actions">
            <button type="button" className="cinex-route-primary" disabled={Boolean(busy)} onClick={() => startFrom(startFromProject)}>{busy === 'start' ? 'Starting...' : 'Start the series'}</button>
          </div>
        </div>
      )}

      {seriesList?.length > 0 && (
        <nav className="cinex-create-tabs" aria-label="Your series">
          {seriesList.map((s) => (
            <button key={s.id} type="button" className={s.id === selectedId ? 'is-selected' : ''} aria-pressed={s.id === selectedId} onClick={() => { setSelectedId(s.id); setPlanned(null); setEstimate(null); }}>{s.title}</button>
          ))}
          <button type="button" className={!selectedId ? 'is-selected' : ''} aria-pressed={!selectedId} onClick={() => setSelectedId(null)}>+ New series</button>
        </nav>
      )}

      {!selected && (
        <form className="cinex-workflow-form" onSubmit={(e) => { e.preventDefault(); if (form.idea.trim().length >= 10) setConfirm({ kind: 'series' }); else setMessage('Tell the Director a little more about your series first.'); }} noValidate>
          <label>
            What is your series about?
            <textarea value={form.idea} onChange={(e) => setForm({ ...form, idea: e.target.value })} rows={5} placeholder="Example: A nurse finds out the billionaire she is caring for is the father who left her. Each episode a new secret about the family comes out." />
          </label>
          <AskAiDirectorButton fieldType="idea" label="Series idea" value={form.idea} context={{ sourceType: 'series' }} onApply={(t) => setForm((f) => ({ ...f, idea: t }))} />
          <div className="cinex-form-grid">
            <label>
              Episodes
              <select value={form.episodes} onChange={(e) => setForm({ ...form, episodes: Number(e.target.value) })}>
                {EPISODE_COUNTS.map((n) => <option key={n} value={n}>{n} episodes</option>)}
              </select>
            </label>
            <label>
              Each episode
              <select value={form.seconds} onChange={(e) => setForm({ ...form, seconds: Number(e.target.value) })}>
                {LENGTHS.map((s) => <option key={s} value={s}>{lengthLabel(s)}</option>)}
              </select>
            </label>
            <label>
              Shape
              <select value={form.aspect_ratio} onChange={(e) => setForm({ ...form, aspect_ratio: e.target.value })}>
                {Object.entries(RATIOS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label>
              Style
              <select value={form.style} onChange={(e) => setForm({ ...form, style: e.target.value })}>
                {STYLES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <VideoTierPicker value={form.videoTier} onChange={(videoTier) => setForm({ ...form, videoTier })} />
          <button type="submit" className="cinex-route-primary" disabled={Boolean(busy)}>
            {busy === 'series' ? 'The Director is writing your series...' : `Plan the whole series${pricing?.series ? ` · about ${pricing.series.typical_credits} credits` : ''}`}
          </button>
          {confirm?.kind === 'series' && (
            <PriceConfirm
              title="Let the AI Director write your series?"
              body={`It writes one storyline across all ${form.episodes} episodes: the cast with a fixed look and voice for each person, the places, the mysteries and when they pay off, and what happens in every episode. You then plan each episode's scenes when you are ready, with its price shown first.`}
              price={pricing?.series}
              paidAvailable={paidAvailable}
              atCost={atCost}
              busy={busy === 'series'}
              onConfirm={planWholeSeries}
              onCancel={() => setConfirm(null)}
            />
          )}
        </form>
      )}

      {selected && (
        <section className="cinex-series-view" aria-labelledby="series-title">
          <h2 id="series-title">{selected.title}</h2>
          {selected.logline && <p className="cinex-shot-plan-logline">{selected.logline}</p>}
          {estimate && (
            <p className="cinex-series-note">
              Making every episode costs about {estimate.total_credits} credits ({usd(estimate.total_credits)}), about {estimate.per_episode_credits} per {estimate.episode_seconds}-second episode.
              Nothing is charged until you confirm each step in the Studio.
            </p>
          )}
          <details open>
            <summary>Characters · the same in every episode</summary>
            <CastList characters={selected.bible?.characters} />
          </details>
          {selected.bible?.plot_threads?.length > 0 && (
            <details>
              <summary>Storylines across the series</summary>
              <ThreadList threads={selected.bible.plot_threads} />
            </details>
          )}

          {planned && (
            <div className="cinex-plan-confirm" role="status" aria-label="Your planned episode">
              <strong>Episode {planned.number}: {planned.scenes} scene{planned.scenes === 1 ? '' : 's'} planned</strong>
              {planned.recap && <span><em>Previously:</em> {planned.recap}</span>}
              {planned.newCast?.length > 0 && <span>New to the series: {planned.newCast.join(', ')}. They now keep the same look and voice in later episodes.</span>}
              {planned.estimate && <span>Making it costs about {planned.estimate.total_credits} credits ({usd(planned.estimate.total_credits)}). Nothing is charged until you confirm each step in the Studio.</span>}
              <div className="cinex-plan-actions">
                <Link className="cinex-route-primary" href={`/studio?project=${encodeURIComponent(planned.projectId)}&welcome=1`}>Open in the Studio</Link>
              </div>
            </div>
          )}

          <ol className="cinex-series-episodes">
            {selected.episodes.map((episode) => (
              <li key={episode.project_id} className="cinex-scene-card">
                <div className="cinex-scene-card-header">
                  <strong>Episode {episode.number}: {episode.title.replace(/^.*· Ep \d+: /, '')}</strong>
                  <span>{episode.scene_count ? `${episode.scene_count} scenes planned` : 'Not planned yet'}</span>
                </div>
                {episode.recap && <p className="cinex-series-muted"><em>Previously:</em> {episode.recap}</p>}
                {(episode.planned_summary || episode.summary || episode.logline) && <p>{episode.planned_summary || episode.summary || episode.logline}</p>}
                {episode.scene_count ? (
                  <Link className="cinex-route-secondary-link" href={`/studio?project=${encodeURIComponent(episode.project_id)}`}>Open in the Studio</Link>
                ) : (
                  <>
                    <label>
                      Write this episode yourself <span className="cinex-form-optional">Optional</span>
                      {episode.bridge_screenplay && <details><summary>Original imported screenplay</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{episode.bridge_screenplay}</pre>{episode.bridge_segments?.length ? <><p>Worker prepared {episode.bridge_segments.length} lossless script segments.</p><div>{episode.bridge_segments.map(segment=><button key={segment.number} type="button" className="cinex-route-secondary-link" onClick={()=>setOwnText({...ownText,[episode.project_id]:segment.text})}>Use segment {segment.number}</button>)}</div></> : <p>Long-script preparation is queued. Refresh the series after the worker finishes.</p>}<p>The draft below is editable. The current Director accepts up to 4,500 characters for an episode plan; use a shorter segment for longer scripts. Planning uses purchased credits.</p></details>}
                      <textarea
                        rows={3}
                        value={ownText[episode.project_id] ?? episode.bridge_screenplay ?? ''}
                        onChange={(e) => setOwnText({ ...ownText, [episode.project_id]: e.target.value })}
                        placeholder="What happens, or lines you want said. The Director keeps your ideas and ties them to the story so far, with the same characters."
                      />
                    </label>
                    <AskAiDirectorButton fieldType="story" label="This episode" value={ownText[episode.project_id] || ''} context={{ sourceType: 'series-episode' }} onApply={(t) => setOwnText((o) => ({ ...o, [episode.project_id]: t }))} />
                    <button type="button" className="cinex-route-primary" disabled={Boolean(busy)} onClick={() => setConfirm({ kind: 'episode', id: episode.project_id })}>
                      {busy === episode.project_id ? 'The Director is planning...' : `Plan this episode's scenes${pricing?.series_episode ? ` · about ${pricing.series_episode.typical_credits} credits` : ''}`}
                    </button>
                    {confirm?.kind === 'episode' && confirm.id === episode.project_id && (
                      <PriceConfirm
                        title={`Plan episode ${episode.number}?`}
                        body={`The Director reads the series so far and plans this episode's scenes: it picks up from the last cliffhanger, moves the storylines on, and writes every character with the same look, outfit and voice${String(ownText[episode.project_id] ?? episode.bridge_screenplay ?? '').trim() ? ', keeping what you wrote' : ''}.`}
                        price={pricing?.series_episode}
                        paidAvailable={paidAvailable}
                        atCost={atCost}
                        busy={busy === episode.project_id}
                        onConfirm={() => planEpisode(episode)}
                        onCancel={() => setConfirm(null)}
                      />
                    )}
                  </>
                )}
              </li>
            ))}
          </ol>
          <button type="button" className="cinex-route-secondary-link" disabled={Boolean(busy)} onClick={addEpisode}>{busy === 'add' ? 'Adding...' : '+ Add an episode (free)'}</button>
        </section>
      )}

      {unsaved && (
        <div className="cinex-plan-confirm" role="alert">
          <strong>The Director finished your {unsaved.label}, but it could not be saved.</strong>
          <span>Saving is free. Keep this page open and try again.</span>
          <div className="cinex-plan-actions">
            <button type="button" className="cinex-route-primary" disabled={busy === 'save'} onClick={async () => { setBusy('save'); await unsaved.save().catch(() => {}); setBusy(''); }}>{busy === 'save' ? 'Saving...' : 'Try saving again'}</button>
          </div>
        </div>
      )}
      {seriesList === null && <p className="cinex-series-muted">Loading your series...</p>}
      {message && <p className="cinex-form-success" role="status">{message}{/credit/i.test(message) && <> <Link href="/account?buy=1">Buy credits</Link></>}</p>}
    </div>
  );
}

