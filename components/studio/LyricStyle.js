'use client';

// Animated lyrics on the finished music video: one choice, free, saved on
// the project. Shown in Song Sync and in the download dialog.

import { LYRIC_STYLES, cleanLyricStyle } from '../../lib/music/lyric-video.js';

export default function LyricStyle({ value, timed = false, disabled = false, onChange }) {
  const current = cleanLyricStyle(value);
  return (
    <fieldset className="sx-lyric-styles" disabled={disabled || !timed}>
      <legend>Lyrics on screen <em>Free</em></legend>
      <div className="sx-lyric-grid">
        {LYRIC_STYLES.map((s) => (
          <button key={s.id} type="button" className="sx-lyric-style" aria-pressed={current === s.id} title={s.hint} onClick={() => { if (current !== s.id) onChange?.(s.id); }}>
            {s.id === 'off'
              ? <span className="sx-lyric-none" aria-hidden="true">No lyrics</span>
              : <img src={`/lyric-styles/${s.id}.webp`} alt="" width="320" height="180" loading="lazy" />}
            <strong>{s.label}</strong>
          </button>
        ))}
      </div>
      <p className="sx-hint">{timed ? `${LYRIC_STYLES.find((s) => s.id === current).hint}. The words follow your Song Sync timing.` : 'Time your lyrics in Song Sync and press "Timing is right" to put them on screen.'}</p>
    </fieldset>
  );
}
