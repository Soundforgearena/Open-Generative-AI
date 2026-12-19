'use client';

import Link from 'next/link';
import CinexRoutePage from '@/components/CinexRoutePage';
import MaestroStudio from '@/components/maestro/MaestroStudio';
import './maestro.css';

// Staged feature: shown only where NEXT_PUBLIC_CINEX_MAESTRO=on is set at
// build time (staging), so merging this code changes nothing in production.
const enabled = process.env.NEXT_PUBLIC_CINEX_MAESTRO === 'on';

export default function MaestroPage() {
  return (
    <CinexRoutePage
      eyebrow="CineXVideo Maestro"
      title="Maestro: your animated show, start to finish"
      description="The Showrunner plans your series, the Production Bible locks every character's look, Toon Studio animates it, and CINEX ZERO renders it on your own computer with no AI fees."
    >
      {enabled ? <MaestroStudio /> : <p className="cinex-demo-indicator">Maestro is in staging and is not open yet.</p>}
      <Link href="/create" className="cinex-route-secondary-link">Make an AI video instead</Link>
    </CinexRoutePage>
  );
}
