'use client';

import Link from 'next/link';
import CinexNavigation from '@/components/CinexNavigation';

const MAESTRO_ON = process.env.NEXT_PUBLIC_CINEX_MAESTRO === 'on';

// The three things a creator can make, shown on the first screen.
const makeOptions = [
  { title: 'A video', description: 'From your idea or script. Short films, stories, series.', icon: '🎬', href: '/create' },
  { title: 'A music video', description: 'Upload your song. Lip sync, dance and story shots.', icon: '🎵', href: '/music-video' },
  ...(MAESTRO_ON ? [{ title: 'An anime cartoon', description: 'Your characters, your story, made in anime style.', icon: '✦', href: '/maestro?path=anime' }] : []),
];

const trustPoints = [
  ['▦', 'Cinematic quality'],
  ['ϟ', 'AI-powered tools'],
  ['♫', 'Sound & music'],
  ['☁', 'Cloud storage'],
  ['▣', 'Any device'],
  ['♢', 'Secure & private'],
];

export default function HomePage() {
  return (
    <main className="cinex-page">
      <CinexNavigation showFeatures />

      <section className="cinex-hero cinex-container" aria-labelledby="cinex-title">
        <h1 id="cinex-title" className="cinex-sr-only">CineXVideo</h1>
        <div
          className="cinex-hero-art"
          role="img"
          aria-label="Cinematic worlds brought to life with CineXVideo"
        />
        <div id="create" className="cinex-make">
          <h2 className="cinex-make-title">What do you want to make?</h2>
          <div className="cinex-make-grid">
            {makeOptions.map((option) => (
              <Link key={option.href} href={option.href} className="cinex-make-card">
                <span className="cinex-make-icon" aria-hidden="true">{option.icon}</span>
                <span className="cinex-make-text">
                  <strong>{option.title}</strong>
                  <small>{option.description}</small>
                </span>
                <span className="cinex-make-go" aria-hidden="true">›</span>
              </Link>
            ))}
          </div>
          <p className="cinex-make-note">You always see the price before anything is charged. <Link href="/templates">Or start from a template</Link>.</p>
        </div>
      </section>

      <section id="features" className="cinex-features cinex-container" aria-label="CineXVideo features">
        <div className="cinex-trust-row">
          {trustPoints.map(([icon, label]) => (
            <span key={label} className="cinex-trust-item">
              <span aria-hidden="true">{icon}</span>
              {label}
            </span>
          ))}
        </div>
        <p className="cinex-footer-line">
          Made for <span>creators</span>. Built for <span>impact</span>.
        </p>
      </section>
    </main>
  );
}