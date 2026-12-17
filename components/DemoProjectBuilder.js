'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createProject, getDirectorPricing, recoverDirector, requestDirectorPlan } from '@/lib/cinexvideo-client';
import { createDemoProject, saveDemoProject } from '@/lib/demo-project-store';
import { demoModeEnabled } from '@/lib/demo-mode';
import { createStoryboard } from '@/lib/storyboard';
import { validateProjectInput } from '@/lib/validation';
import AskAiDirectorButton from './AskAiDirectorButton';
import { titleFromIdea } from '@/lib/studio/title-from-idea';
import VideoTierPicker from './VideoTierPicker';

const STYLES = ['Cinematic', 'Neo-noir', 'Documentary', 'Music video', 'Animation', 'Commercial'];
const RATIOS = ['16:9', '9:16', '4:3', '1:1', '2.39:1'];
const RATIO_LABEL = { '16:9': '16:9 · wide (YouTube, TV)', '9:16': '9:16 · tall (TikTok, Reels, Shorts)', '4:3': '4:3 · classic', '1:1': '1:1 · square', '2.39:1': '2.39:1 · cinema' };

const DURATIONS = [15, 30, 60, 120];

export default function DemoProjectBuilder({ sourceType = 'idea', template, onCreated }) {
  const [values, setValues] = useState({
    title: template?.title || '',
    sourceText: template?.starterPrompt || '',
    style: template?.category || 'Cinematic',
    aspectRatio: template?.aspectRatio || '16:9',
    duration: template?.duration || 30,
    notes: '',
    videoTier: 'standard',
  });
  const [errors, setErrors] = useState({});
  // Content check: a blocked idea comes back with a safe version to accept.
  const [blocked, setBlocked] = useState(null);
  const [blockedDraft, setBlockedDraft] = useState('');
  const [message, setMessage] = useState('');
  const [project, setProject] = useState(null);
  const [saving, setSaving] = useState(false);
  // AI Director planning (paid with purchased credits, price shown first).
  const router = useRouter();
  const [pricing, setPricing] = useState(null);
  const [confirmPlan, setConfirmPlan] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [needsCredits, setNeedsCredits] = useState(false);
  // The planned episode, shown with its scene count and cost before the Studio.
  const [planned, setPlanned] = useState(null);
  useEffect(() => {
    if (demoModeEnabled) return;
    getDirectorPricing().then(setPricing).catch(() => setPricing(null));
  }, []);
  const planPrice = pricing?.plan;
  const paidAvailable = Number(pricing?.paid_credits_available);
  const canAffordPlan = !planPrice || !Number.isFinite(paidAvailable) || pricing?.at_cost || paidAvailable >= planPrice.max_credits;

  function openStudio(id) {
    if (onCreated) onCreated(id);
    else router.push(`/studio?project=${encodeURIComponent(id)}&welcome=1`);
  }

  function directorBrief() {
    const kind = sourceType === 'script' ? 'script' : sourceType === 'story' ? 'story' : 'idea';
    return [
      `Plan a ${values.duration}-second ${values.style} episode, shot by shot, from this ${kind}.`,
      `${kind[0].toUpperCase()}${kind.slice(1)}: ${values.sourceText.trim()}`,
      values.title.trim() ? `Working title: ${values.title.trim()}.` : '',
      values.notes.trim() ? `Visual notes: ${values.notes.trim()}` : '',
      `Frame everything for ${values.aspectRatio}. Scene durations should add up to about ${values.duration} seconds.`,
      template?.title ? `Template: ${template.title}.` : '',
    ].filter(Boolean).join('\n');
  }

  // The title is optional: without one, the first words of the idea name it.
  const effective = () => ({ ...values, title: values.title.trim() || titleFromIdea(values.sourceText) });

  function askPlan(event) {
    event.preventDefault();
    if (saving || planning) return;
    const nextErrors = validateProjectInput(effective());
    setErrors(nextErrors);
    setMessage('');
    setNeedsCredits(false);
    if (Object.keys(nextErrors).length) return;
    setConfirmPlan(true);
  }

  // Turns a paid plan into a project (free). Shared with the refresh recovery.
  async function projectFromPlan(plan, values) {
      if (!plan?.scenes?.length) throw new Error('The Director could not plan this one. You were not charged. Try adding more detail.');
      const result = await createProject({
        lane: 'episode',
        title: values.title.trim() || plan.creative_title || titleFromIdea(values.sourceText),
        video_tier: values.videoTier,
        plan: {
          ...plan,
          creative_title: values.title.trim() || plan.creative_title,
          visual_identity: { ...(plan.visual_identity || {}), style: values.style, aspect_ratio: values.aspectRatio, duration: values.duration, style_notes: values.notes.trim() || undefined },
        },
      });
      setConfirmPlan(false);
      setPlanned({ projectId: result.project_id, scenes: plan.scenes.length, estimate: plan.estimate || null });
  }

  async function runPlan() {
    if (planning) return;
    setPlanning(true);
    setMessage('');
    try {
      const plan = await requestDirectorPlan(directorBrief(), 'episode', { sourceText: values.sourceText, notes: values.notes, title: values.title, video_tier: values.videoTier }, { slot: 'create-plan', context: { values } });
      await projectFromPlan(plan, values);
    } catch (planError) {
      if (planError.data?.blocked) {
        const block = planError.data.block || {};
        const field = ['sourceText', 'notes', 'title'].includes(block.field) ? block.field : null;
        setConfirmPlan(false);
        setBlocked({ message: planError.data.error, field, severe: Boolean(block.severe), alternative: field ? block.alternative : null });
        setBlockedDraft(field && block.alternative ? block.alternative.text : '');
        return;
      }
      setNeedsCredits(/credit/i.test(planError.message || ''));
      setMessage(planError.message || 'The Director is unavailable right now. You were not charged.');
    } finally {
      setPlanning(false);
    }
  }

  // A plan that finished while the page was closed or refreshed: the paid
  // answer is fetched again (no new charge) and turned into the project.
  useEffect(() => {
    let live = true;
    (async () => {
      const saved = await recoverDirector('create-plan').catch(() => null);
      if (!live || !saved?.data?.plan) return;
      const kept = saved.context?.values || values;
      setValues((current) => ({ ...current, ...kept }));
      setPlanning(true);
      setMessage('Your Director plan finished while you were away. Setting up your project...');
      try { await projectFromPlan(saved.data.plan, kept); setMessage(''); } catch (error) { setMessage(error.message || 'Your plan is safe, but the project could not be created. Try again.'); } finally { setPlanning(false); }
    })();
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!template) return;
    setValues((current) => ({
      ...current,
      title: current.title || template.title,
      sourceText: current.sourceText || template.starterPrompt,
      style: template.category || current.style,
      aspectRatio: template.aspectRatio || current.aspectRatio,
    }));
  }, [template]);

  const sourceLabel = sourceType === 'script' ? 'Script' : sourceType === 'story' ? 'Story / prompt' : sourceType === 'template' ? 'Template prompt' : 'Idea';
  const ideaLabel = sourceType === 'idea' || sourceType === 'template' ? 'What is your video about?' : sourceLabel;

  function updateValue(event) {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: name === 'duration' ? Number(value) : value }));
    setErrors((current) => ({ ...current, [name]: '' }));
    setMessage('');
  }

  async function createProjectDraft(event) {
    event.preventDefault();
    if (saving) return;
    const filled = effective();
    const nextErrors = validateProjectInput(filled);
    setErrors(nextErrors);
    setMessage('');
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    const scenes = createStoryboard(values.sourceText, values.duration, values.style);
    try {
      let nextProject;
      if (demoModeEnabled) {
        nextProject = createDemoProject({ ...filled, sourceType, scenes });
      } else {
        const result = await createProject({
          lane: 'episode',
          title: filled.title,
          video_tier: values.videoTier,
          plan: {
            creative_title: filled.title,
            logline: values.sourceText,
            visual_identity: { style: values.style, aspect_ratio: values.aspectRatio, duration: values.duration },
            scenes: scenes.map((scene) => ({
              title: scene.title,
              purpose: scene.summary,
              duration_seconds: scene.estimatedDuration,
              shot_direction: scene.visualPrompt,
              prompt: scene.visualPrompt,
              narration: scene.narration,
            })),
          },
        });
        nextProject = { ...filled, sourceType, id: result.project_id, scenes };
      }
      setProject(nextProject);
      setMessage('Draft saved. Review the shot plan before generation.');
      if (!demoModeEnabled) openStudio(nextProject.id);
      else onCreated?.(nextProject.id);
    } catch (saveError) {
      setMessage(saveError.message || 'The draft could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cinex-builder-wrap">
      {!demoModeEnabled && (
        <div className="cinex-auth-required" role="status">
          Your draft will be saved to your authenticated CineXVideo account.
        </div>
      )}
      {demoModeEnabled && <p className="cinex-demo-indicator">Demo mode — local data only</p>}
      <form className="cinex-workflow-form" onSubmit={createProjectDraft} noValidate>
        {template && <div className="cinex-selected-template">Template selected: <strong>{template.title}</strong></div>}
        <label>
          {ideaLabel}
          <textarea name="sourceText" value={values.sourceText} onChange={updateValue} rows={sourceType === 'script' ? 10 : 5} placeholder="A sentence or two is enough. Example: Two sisters find a hidden letter that changes everything they knew about their father. You can also paste a whole story or script." required />
          {errors.sourceText && <span className="cinex-form-error">{errors.sourceText}</span>}
          <AskAiDirectorButton fieldType={sourceType === 'script' ? 'script' : sourceType === 'idea' ? 'idea' : 'story'} value={values.sourceText} context={{ sourceType, genre: values.style, duration: values.duration, style: values.style }} onApply={(suggestion) => setValues((current) => ({ ...current, sourceText: suggestion }))} />
        </label>
        <div className="cinex-form-grid">
          <label>
            Shape
            <select name="aspectRatio" value={values.aspectRatio} onChange={updateValue}>
              {RATIOS.map((ratio) => <option key={ratio} value={ratio}>{RATIO_LABEL[ratio] || ratio}</option>)}
            </select>
          </label>
          <label>
            Length
            <select name="duration" value={values.duration} onChange={updateValue}>
              {DURATIONS.map((duration) => <option key={duration} value={duration}>{duration < 60 ? `${duration} seconds` : `${duration / 60} minute${duration > 60 ? 's' : ''}`}</option>)}
            </select>
          </label>
        </div>
        <VideoTierPicker value={values.videoTier} onChange={(videoTier) => setValues((current) => ({ ...current, videoTier }))} />
        <details className="cinex-more-options">
          <summary>More options (title, style, visual notes)</summary>
          <label>
            Project title <span className="cinex-form-optional">Optional</span>
            <input name="title" value={values.title} onChange={updateValue} placeholder={titleFromIdea(values.sourceText) || 'Midnight Signal'} />
            {errors.title && <span className="cinex-form-error">{errors.title}</span>}
            <AskAiDirectorButton fieldType="title" value={values.title} context={{ sourceType, style: values.style, duration: values.duration }} onApply={(suggestion) => setValues((current) => ({ ...current, title: suggestion.split('\n')[0] }))} />
          </label>
          <label>
            Visual style
            <select name="style" value={values.style} onChange={updateValue}>
              {STYLES.map((style) => <option key={style}>{style}</option>)}
            </select>
          </label>
          <label>
            Visual notes <span className="cinex-form-optional">Optional</span>
            <textarea name="notes" value={values.notes} onChange={updateValue} rows={3} placeholder="Lighting, camera movement, or references..." />
            <AskAiDirectorButton fieldType="visualNotes" value={values.notes} context={{ sourceType, style: values.style, duration: values.duration }} onApply={(suggestion) => setValues((current) => ({ ...current, notes: suggestion }))} />
          </label>
        </details>
        {demoModeEnabled ? (
          <button type="submit" className="cinex-route-primary" disabled={saving}>
            {saving ? 'Saving draft...' : 'Save draft and build shot plan'}
          </button>
        ) : (
          <div className="cinex-plan-actions">
            <button type="button" className="cinex-route-primary" disabled={saving || planning} onClick={askPlan}>
              {planning ? 'The Director is planning...' : `Plan my scenes${planPrice ? ` · about ${planPrice.typical_credits} credits` : ''}`}
            </button>
            <button type="submit" className="cinex-route-secondary-link" disabled={saving || planning}>
              {saving ? 'Saving draft...' : 'Or start with a basic plan (free)'}
            </button>
          </div>
        )}
        {confirmPlan && !demoModeEnabled && (
          <div className="cinex-plan-confirm" role="dialog" aria-label="Confirm AI Director plan">
            <strong>Let the AI Director plan your scenes?</strong>
            <span>It turns your idea into a list of short scenes, each one described and ready to make. Usually about {planPrice?.typical_credits ?? 10} credits, never more than {planPrice?.max_credits ?? 23} (1 credit = $0.01), paid with purchased credits. If it fails, you are not charged.</span>
            {Number.isFinite(paidAvailable) && !pricing?.at_cost && <span>Your purchased credits: {paidAvailable}</span>}
            {!canAffordPlan && <span className="cinex-form-error">You need at least {planPrice.max_credits} purchased credits. <Link href="/account?buy=1">Buy credits</Link></span>}
            <div className="cinex-plan-actions">
              <button type="button" className="cinex-route-primary" disabled={planning || !canAffordPlan} onClick={runPlan}>{planning ? 'Planning...' : `Confirm · max ${planPrice?.max_credits ?? 23} credits`}</button>
              <button type="button" className="cinex-route-secondary-link" disabled={planning} onClick={() => setConfirmPlan(false)}>Cancel</button>
            </div>
          </div>
        )}
        {planned && (
          <div className="cinex-plan-confirm" role="dialog" aria-label="Your planned episode">
            <strong>The Director planned {planned.scenes} scene{planned.scenes === 1 ? '' : 's'}{planned.estimate ? ` · about ${planned.estimate.total_seconds} seconds` : ''}</strong>
            {planned.estimate ? (
              <span>
                Making all of them costs about {planned.estimate.total_credits} credits (${planned.estimate.usd.toFixed(2)}):
                {' '}{planned.estimate.still_credits} for the stills you approve first, then {planned.estimate.video_credits} to animate them at {planned.estimate.video_tier === 'best' ? '1080p' : '720p'} in {({ budget: 'Budget', standard: 'Standard', premium: 'Premium', best: 'Best' })[planned.estimate.video_tier] || 'Standard'} quality{planned.estimate.speaking_scenes ? `, including sound for the ${planned.estimate.speaking_scenes} scene${planned.estimate.speaking_scenes === 1 ? '' : 's'} where characters speak` : ''}.
                Nothing is charged until you confirm each step in the Studio. For a series, expect about this much per episode.
              </span>
            ) : (
              <span>The Studio shows the exact price of each scene before anything is charged.</span>
            )}
            <div className="cinex-plan-actions">
              <button type="button" className="cinex-route-primary" onClick={() => openStudio(planned.projectId)}>Open in the Studio</button>
            </div>
          </div>
        )}
        {blocked && (
          <div className="cinex-plan-confirm cinex-content-check" role="dialog" aria-label="Content check">
            <strong>Content check: the Director can&apos;t plan this as written</strong>
            <span>{blocked.message.replace(/ See our content policy at \/content-policy\.?$/, '')}</span>
            {blocked.alternative && !blocked.severe ? (
              <>
                <label className="cinex-content-check-alt">
                  Suggested {blocked.field === 'notes' ? 'visual notes' : blocked.field === 'title' ? 'title' : sourceLabel.toLowerCase()} <span className="cinex-form-optional">{blocked.alternative.note}</span>
                  <textarea value={blockedDraft} onChange={(e) => setBlockedDraft(e.target.value)} rows={5} />
                </label>
                <span>Edit it if you like. Using it replaces your {blocked.field === 'notes' ? 'visual notes' : blocked.field === 'title' ? 'title' : sourceLabel.toLowerCase()}, then shows the Director price again before anything is charged.</span>
                <div className="cinex-plan-actions">
                  <button type="button" className="cinex-route-primary" disabled={!blockedDraft.trim()} onClick={() => {
                    setValues((current) => ({ ...current, [blocked.field]: blockedDraft.trim() }));
                    setBlocked(null);
                    setConfirmPlan(true);
                  }}>Use this and continue</button>
                  <button type="button" className="cinex-route-secondary-link" onClick={() => setBlocked(null)}>I&apos;ll rewrite it</button>
                </div>
              </>
            ) : (
              <div className="cinex-plan-actions">
                <span>{blocked.severe ? 'This can never be made on CineXVideo.' : 'Change your idea so it fits our content policy, then plan again.'} <Link href="/content-policy">Content policy</Link></span>
                <button type="button" className="cinex-route-secondary-link" onClick={() => setBlocked(null)}>Close</button>
              </div>
            )}
          </div>
        )}
        {message && <p className="cinex-form-success" role="status">{message}{needsCredits && <> <Link href="/account?buy=1">Buy credits</Link></>}</p>}
        {project && demoModeEnabled && (
          <div className="cinex-dashboard-actions">
            <Link href={`/create/review?project=${encodeURIComponent(project.id)}`} className="cinex-route-primary">Review Shot Plan</Link>
            <Link href="/create" className="cinex-route-secondary-link">Back to Creation Hub</Link>
          </div>
        )}
      </form>
    </div>
  );
}

export function StoryboardPreview({ project }) {
  return (
    <section className="cinex-shot-plan" aria-labelledby="storyboard-preview-title">
      <p className="cinex-shot-plan-eyebrow">Storyboard preview</p>
      <h2 id="storyboard-preview-title">{project.title}</h2>
      <p className="cinex-shot-plan-logline">Demo preview — no video was generated and no credits were used.</p>
      <div className="cinex-scene-list">
        {(project.scenes || []).map((scene) => (
          <article className="cinex-scene-card" key={scene.id}>
            <div className="cinex-scene-card-header"><strong>Scene {scene.sceneNumber}</strong><span>{scene.status} · {scene.estimatedDuration}s</span></div>
            <p><strong>{scene.title}</strong></p>
            <p>{scene.summary}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
