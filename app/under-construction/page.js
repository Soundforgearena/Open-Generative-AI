import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isMaintenanceEnabled } from '@/lib/cinexvideo-server';

// Checked on every request: once the site is open, an old link to this page
// goes to the home page instead of saying the site is closed.
export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'CineXVideo — Under construction',
  description: 'CineXVideo is building a cinematic AI creation studio.',
};

export default async function UnderConstructionPage() {
  const forcedOn = process.env.CINEXVIDEO_MAINTENANCE_MODE === 'true';
  let open = false;
  try {
    open = !forcedOn && !(await isMaintenanceEnabled());
  } catch {
    open = false; // if the setting can't be read, keep showing this page
  }
  if (open) redirect('/');
  return (
    <main className="cinex-maintenance-page">
      <div className="cinex-maintenance-glow" aria-hidden="true" />
      <section className="cinex-maintenance-panel" aria-labelledby="maintenance-title">
        <p className="cinex-maintenance-brand">CINEXVIDEO</p>
        <div className="cinex-maintenance-rule" aria-hidden="true" />
        <h1 id="maintenance-title">Under construction</h1>
        <p className="cinex-maintenance-message">
          We&apos;re building a cinematic AI creation studio.<br />
          Please check back soon.
        </p>
        <div className="cinex-maintenance-links">
          <Link href="/privacy" className="cinex-maintenance-link">Privacy</Link>
          <Link href="/auth?next=/admin" className="cinex-maintenance-link">Team sign in</Link>
        </div>
      </section>
    </main>
  );
}