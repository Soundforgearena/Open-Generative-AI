'use client';

import Link from 'next/link';
import { Suspense } from 'react';
import CinexRoutePage from '@/components/CinexRoutePage';
import MaestroStudio from '@/components/maestro/MaestroStudio';
import './maestro.css';

// Staged feature: shown only where NEXT_PUBLIC_CINEX_MAESTRO=on is set at
// build time (staging), so merging this code changes nothing in production.
const enabled = process.env.NEXT_PUBLIC_CINEX_MAESTRO === 'on';

export default function MaestroPage() {
  return (
    <CinexRoutePage
      eyebrow="Maestro"
      title="Maestro anime studio"
      description="Pick how you want to start. You can switch any time."
    >
      {enabled ? <Suspense fallback={null}><MaestroStudio /></Suspense> : <p className="cinex-demo-indicator">Maestro is not open yet.</p>}
      <Link href="/create" className="cinex-route-secondary-link">Make an AI video instead</Link>
    </CinexRoutePage>
  );
}
