'use client';

import { useEffect, useRef, useState } from 'react';

// Every text box in the app grows to show what has been typed, up to most of
// the screen, and scrolls after that. While a box has focus a small "Expand"
// button opens it full screen so long text can be read and edited in one go.
// Edits made full screen are written back through the box's own input event,
// so each page's own state (React) stays the single source of truth.

const MAX_SHARE = 0.6;

function fit(box, force = false) {
  if (!(box instanceof HTMLTextAreaElement) || box.dataset.noAutogrow !== undefined) return;
  // Only re-measure when the text or the width changed, so a box the writer
  // resized by hand keeps its size and the page never jumps.
  const sig = `${box.value.length}:${box.value.slice(-24)}:${box.clientWidth}`;
  if (!force && box.dataset.fitSig === sig) return;
  box.dataset.fitSig = sig;
  const max = Math.round(window.innerHeight * MAX_SHARE);
  const scrollY = window.scrollY;
  const inner = box.scrollTop;
  box.style.height = 'auto';
  const wanted = box.scrollHeight + 2;
  box.style.height = `${Math.min(wanted, max)}px`;
  box.scrollTop = inner;
  if (window.scrollY !== scrollY) window.scrollTo(window.scrollX, scrollY);
  box.style.overflowY = wanted > max ? 'auto' : 'hidden';
}

function writeBack(box, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(box, value);
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

export default function TextBoxHelper() {
  const [target, setTarget] = useState(null);
  const [spot, setSpot] = useState(null);
  const [full, setFull] = useState(null);
  const hideTimer = useRef(0);

  useEffect(() => {
    const fitAll = () => document.querySelectorAll('textarea').forEach((b) => fit(b));
    const onInput = (e) => fit(e.target, true);
    const onFocus = (e) => {
      if (!(e.target instanceof HTMLTextAreaElement) || e.target.closest('.tbh-full')) return;
      window.clearTimeout(hideTimer.current);
      fit(e.target);
      setTarget(e.target);
    };
    const onBlur = (e) => {
      if (!(e.target instanceof HTMLTextAreaElement)) return;
      hideTimer.current = window.setTimeout(() => setTarget(null), 150);
    };
    document.addEventListener('input', onInput, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    window.addEventListener('resize', fitAll);
    // Text can also change without typing (the AI Director fills a box), so
    // re-fit now and then. This is cheap: a handful of boxes per page.
    const timer = window.setInterval(fitAll, 800);
    fitAll();
    return () => {
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      window.removeEventListener('resize', fitAll);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!target) { setSpot(null); return undefined; }
    let frame = 0;
    const place = () => {
      const r = target.getBoundingClientRect();
      setSpot(r.width > 0 ? { top: Math.max(4, r.top + 4), left: Math.min(window.innerWidth - 4, r.right - 4) } : null);
      frame = window.requestAnimationFrame(place);
    };
    place();
    return () => window.cancelAnimationFrame(frame);
  }, [target]);

  const open = () => {
    if (!target || target.disabled || target.readOnly) return;
    setFull({ box: target, value: target.value, label: target.getAttribute('aria-label') || target.closest('label')?.textContent?.trim().slice(0, 60) || 'Your text', max: target.maxLength > 0 ? target.maxLength : undefined });
    setTarget(null);
  };
  const close = () => {
    const box = full?.box;
    setFull(null);
    if (box?.isConnected) window.setTimeout(() => { fit(box); box.focus(); }, 0);
  };

  return (
    <>
      {spot && target && !target.disabled && !target.readOnly && (
        <button
          type="button"
          className="tbh-expand"
          style={{ top: spot.top, left: spot.left }}
          aria-label="Expand this text box to full screen"
          onPointerDown={(e) => e.preventDefault()}
          onClick={open}
        >
          ⤢ Expand
        </button>
      )}
      {full && (
        <div className="tbh-full" role="dialog" aria-modal="true" aria-label={full.label}>
          <div className="tbh-full-bar">
            <strong>{full.label}</strong>
            <span>{full.value.length.toLocaleString()}{full.max ? ` / ${full.max.toLocaleString()}` : ''}</span>
            <button type="button" className="tbh-done" onClick={close}>Done</button>
          </div>
          <textarea
            data-no-autogrow
            autoFocus
            value={full.value}
            maxLength={full.max}
            onChange={(e) => {
              const value = e.target.value;
              setFull((f) => ({ ...f, value }));
              if (full.box.isConnected) writeBack(full.box, value);
            }}
            onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
          />
        </div>
      )}
    </>
  );
}
