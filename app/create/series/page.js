'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import CinexRoutePage from '@/components/CinexRoutePage';
import SeriesPlanner from '@/components/series/SeriesPlanner';
import { demoModeEnabled } from '@/lib/demo-mode';
import './series.css';

export default function SeriesPage() {
  const [fromProject, setFromProject] = useState(null);
  useEffect(() => {
    setFromProject(new URLSearchParams(window.location.search).get('project'));
  }, []);
  return (
    <CinexRoutePage
      eyebrow="CineXVideo series room"
      title="Make a series"
      description="The AI Director writes every episode as one storyline, or connects the episodes you write yourself. Every character keeps the same name, look, outfit and voice in every episode."
    >
      {demoModeEnabled ? (
        <p className="cinex-demo-indicator">Series planning needs a signed-in account. It is not available in demo mode.</p>
      ) : (
        <SeriesPlanner startFromProject={fromProject} />
      )}
      <Link href="/create" className="cinex-route-secondary-link">Make a single video instead</Link>
    </CinexRoutePage>
  );
}
