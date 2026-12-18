'use client';

import { useEffect, useState } from 'react';
import HeroNetwork from '@/components/home/HeroNetwork';
import './scenes.css';

// Launch moment for RUNVAX 3.0. Change the date with NEXT_PUBLIC_RUNVAX3_LAUNCH_AT (ISO 8601, e.g. 2027-01-04T05:00:00+01:00).
const LAUNCH_AT = new Date(process.env.NEXT_PUBLIC_RUNVAX3_LAUNCH_AT || '2027-01-04T05:00:00+01:00').getTime();
const SEEN = 'rvx_launch3_seen';

function parts(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [
    { label: 'Days', v: Math.floor(s / 86400) },
    { label: 'Hours', v: Math.floor((s % 86400) / 3600) },
    { label: 'Minutes', v: Math.floor((s % 3600) / 60) },
    { label: 'Seconds', v: s % 60 },
  ];
}

/** Shown right after the intro: the official RUNVAX 3.0 launch and a live countdown. Once per browser session. */
export default function LaunchScene() {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    try { if (sessionStorage.getItem(SEEN)) return; } catch { /* storage blocked: show it */ }
    const root = document.documentElement;
    if (!root.hasAttribute('data-intro')) { setOpen(true); return; }
    // The intro clears this attribute when it ends (or is skipped).
    const mo = new MutationObserver(() => {
      if (!root.hasAttribute('data-intro')) { mo.disconnect(); setOpen(true); }
    });
    mo.observe(root, { attributes: true, attributeFilter: ['data-intro'] });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open]);

  const close = () => {
    try { sessionStorage.setItem(SEEN, '1'); } catch { /* ignore */ }
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);

  if (!open) return null;
  const live = now >= LAUNCH_AT;
  return (
    <div className="scene launch" role="dialog" aria-modal="true" aria-label="RUNVAX 3.0 official launch">
      <HeroNetwork className="scene-map" />
      <p className="launch-kicker">{live ? 'It’s here' : 'Official launch'}</p>
      <h2 className="launch-title">RUNVAX <span>3.0</span></h2>
      <p className="launch-sub">
        {live
          ? 'RUNVAX 3.0 is live. Find your next customers and put an AI workforce on approaching, engaging and winning them.'
          : 'Find your next customers, with an AI workforce to approach, engage and win them. Launching in:'}
      </p>
      {!live && (
        <div className="launch-clock" role="timer" aria-live="off">
          {parts(LAUNCH_AT - now).map((p) => (
            <div key={p.label} className="launch-cell">
              <b>{String(p.v).padStart(2, '0')}</b>
              <i>{p.label}</i>
            </div>
          ))}
        </div>
      )}
      <button type="button" onClick={close} className="launch-cta">{live ? 'Enter RUNVAX 3.0' : 'Continue to RUNVAX 2.0'}</button>
    </div>
  );
}
