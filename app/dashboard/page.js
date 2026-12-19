'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import CinexRoutePage from '@/components/CinexRoutePage';
import { deleteProject, listProjects } from '@/lib/cinexvideo-client';
import { clearJournal } from '@/lib/studio/draft-journal';
import { getSupabaseBrowserClient } from '@/lib/supabase-browser';
import { demoModeEnabled } from '@/lib/demo-mode';
import { listDemoProjects, resetDemoProjects } from '@/lib/demo-project-store';

export default function DashboardPage() {
  const router = useRouter();
  const [drafts, setDrafts] = useState([]);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');
  // Project waiting on "Delete for good?" and the one being deleted now.
  const [confirmId, setConfirmId] = useState('');
  const [deletingId, setDeletingId] = useState('');

  useEffect(() => {
    async function loadDashboard() {
      if (demoModeEnabled) {
        setDrafts(listDemoProjects());
        setChecking(false);
        return;
      }
      const supabase = getSupabaseBrowserClient();
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        router.replace('/auth?next=/dashboard');
        return;
      }
      try {
        const { projects } = await listProjects();
        setDrafts(
          projects.map((project) => ({
            ...project,
            sourceType: project.lane === 'music_video' ? 'Music video' : 'Episode',
            duration: 'Production',
            production: true,
          }))
        );
      } catch (loadError) {
        setError(loadError.message || 'Your projects could not be loaded. Please retry.');
      } finally {
        setChecking(false);
      }
    }

    loadDashboard().catch((loadError) => {
      setError(loadError.message || 'Your account could not be loaded. Please retry.');
      setChecking(false);
    });
  }, [router]);

  if (checking) {
    return <main className="cinex-dashboard-loading">Checking your session...</main>;
  }

  function resetDemoData() {
    if (!window.confirm('Reset all local demo projects and scenes? This cannot be undone.')) return;
    resetDemoProjects();
    setDrafts([]);
  }

  async function removeProject(id) {
    if (deletingId) return;
    setDeletingId(id);
    setError('');
    try {
      await deleteProject(id);
      clearJournal(id);
      setDrafts((cur) => cur.filter((draft) => draft.id !== id));
      setConfirmId('');
    } catch (deleteError) {
      setError(deleteError.message || 'That project could not be deleted. Please retry.');
    } finally {
      setDeletingId('');
    }
  }

  return (
    <CinexRoutePage
      eyebrow="Creator dashboard"
      title="Your projects"
      description={demoModeEnabled
        ? 'Continue a local draft or start a new cinematic project.'
        : 'Open a saved production project or start a new cinematic project.'}
    >
      {demoModeEnabled && <p className="cinex-demo-indicator">Demo mode — local data only</p>}
      <div className="cinex-dashboard-actions">
        <Link href="/create" className="cinex-route-primary">Start a project</Link>
        <Link href="/studio" className="cinex-route-secondary-link">Open AI Video Studio</Link>
        {!demoModeEnabled && <Link href="/account" className="cinex-route-secondary-link">Account and billing</Link>}
        {demoModeEnabled && <button type="button" className="cinex-auth-secondary" onClick={resetDemoData}>Reset demo data</button>}
      </div>
      {error && <p className="cinex-form-error" role="alert">{error}</p>}

      <section className="cinex-dashboard-projects" aria-labelledby="recent-projects-title">
        <h2 id="recent-projects-title">{demoModeEnabled ? 'Recent local drafts' : 'Your production projects'}</h2>
        {drafts.length ? (
          <div className="cinex-dashboard-list">
            {drafts.map((draft) => (
              <div key={draft.id || draft.key} className="cinex-dashboard-row">
                <Link href={draft.production ? `/studio?project=${encodeURIComponent(draft.id)}` : `/create/project/${draft.id}`} className="cinex-dashboard-draft">
                  <strong>{draft.title || 'Untitled project'}</strong>
                  <span>
                    {draft.status || 'Draft'} · {draft.sourceType || draft.mode}
                    {draft.production ? '' : ` · ${draft.duration} seconds`}
                  </span>
                </Link>
                {draft.production && (confirmId === draft.id ? (
                  <div className="cinex-dashboard-confirm" role="group" aria-label={`Delete ${draft.title || 'Untitled project'}`}>
                    <span>Delete it and all its scenes and videos for good? Credits spent are not refunded.</span>
                    <button type="button" className="cinex-dashboard-delete is-confirm" disabled={deletingId === draft.id} onClick={() => removeProject(draft.id)}>
                      {deletingId === draft.id ? 'Deleting...' : 'Delete for good'}
                    </button>
                    <button type="button" className="cinex-auth-secondary" disabled={deletingId === draft.id} onClick={() => setConfirmId('')}>Keep it</button>
                  </div>
                ) : (
                  <button type="button" className="cinex-dashboard-delete" aria-label={`Delete ${draft.title || 'Untitled project'}`} onClick={() => setConfirmId(draft.id)}>Delete</button>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <p className="cinex-dashboard-empty">No projects yet. Your first project will appear here.</p>
        )}
      </section>
    </CinexRoutePage>
  );
}
