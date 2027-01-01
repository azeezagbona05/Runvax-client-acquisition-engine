'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { isWeakDevice } from '@/lib/unveil/core';
import { COVER_MS, liftNewYearCover, newYearWaiting } from '@/lib/newyear/gate';
import type { Scene } from '@/lib/newyear/scene';
import { today } from '@/lib/newyear/today';
import './newyear.css';

const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
/** Nobody is held here: with no mouse, touch or key for this long after the number lands, the page opens by itself. */
const IDLE_MS = 14000;

/** "Welcome to 2027", met before the landing page each time it is opened. The page itself is already there underneath. */
export default function NewYear() {
  const [open, setOpen] = useState(false);
  const [still, setStill] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [touch, setTouch] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene | null>(null);
  const gone = useRef(false);

  // Only the script in the page's HTML decides (see gate.ts).
  useBrowserLayoutEffect(() => {
    if (!newYearWaiting()) return;
    if (performance.now() > COVER_MS) liftNewYearCover(); else setOpen(true);
  }, []);

  useBrowserLayoutEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    if (!el.open) el.showModal?.();
    el.focus({ preventScroll: true });   // the scene itself, so no button starts out ringed; Enter and Escape both open the page
    liftNewYearCover();
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = overflow; };
  }, [open]);

  const leave = useCallback(() => {
    if (gone.current) return;
    gone.current = true;
    setLeaving(true);
    scene.current?.leave();
    window.setTimeout(() => { dialog.current?.close?.(); setOpen(false); }, scene.current ? 1150 : 260);
  }, []);

  useEffect(() => {
    const el = canvas.current, box = dialog.current;
    if (!open || !el || !box) return;
    let live = true;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    setTouch(coarse);
    const settle = () => { setStill(true); setRevealed(true); };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || isWeakDevice(navigator as Parameters<typeof isWeakDevice>[0])) settle();
    else {
      import('@/lib/newyear/scene').then(({ createScene }) => {
        if (!live) return;
        scene.current = createScene(el, {
          coarse, cores: navigator.hardwareConcurrency ?? 8,
          onLayout: (top, bottom) => { box.style.setProperty('--top', `${top}px`); box.style.setProperty('--bottom', `${bottom}px`); },
          onReveal: () => setRevealed(true),
        });
        if (!scene.current) settle();
      }).catch(() => { if (live) settle(); });
    }
    return () => { live = false; scene.current?.destroy(); scene.current = null; };
  }, [open]);

  // Plain listeners, outside React's rendering: a moving mouse re-renders nothing.
  useEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    const move = (e: PointerEvent) => scene.current?.move(e.clientX, e.clientY);
    const down = (e: PointerEvent) => { if (!(e.target as Element).closest('button')) { move(e); scene.current?.burst(e.clientX, e.clientY); } };
    el.addEventListener('pointermove', move); el.addEventListener('pointerdown', down);
    return () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerdown', down); };
  }, [open]);

  useEffect(() => {
    if (!open || !revealed || still) return;
    let timer = window.setTimeout(leave, IDLE_MS);
    const again = () => { window.clearTimeout(timer); timer = window.setTimeout(leave, IDLE_MS); };
    const on = ['pointermove', 'pointerdown', 'keydown'] as const;
    on.forEach((n) => window.addEventListener(n, again));
    return () => { window.clearTimeout(timer); on.forEach((n) => window.removeEventListener(n, again)); };
  }, [open, revealed, still, leave]);

  if (!open) return null;
  const { date, line } = today();   // only ever drawn in the browser, so this is the visitor's own day

  return (
    <dialog ref={dialog} tabIndex={-1} aria-labelledby="ny-title" aria-describedby="ny-date ny-line" onCancel={(e) => { e.preventDefault(); leave(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) leave(); }}
      className={`ny${revealed ? ' is-on' : ''}${still ? ' is-still' : ''}${leaving ? ' is-leaving' : ''}`}>
      <canvas ref={canvas} className="ny-sky" aria-hidden="true" />
      <div className="ny-bar ny-bar-a" aria-hidden="true" /><div className="ny-bar ny-bar-b" aria-hidden="true" />
      <div className="ny-head">
        <span className="ny-logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-icon.png" alt="" width={30} height={30} /> RUNVAX
        </span>
        <button type="button" className="ny-skip" onClick={leave}>Skip</button>
      </div>
      <h2 id="ny-title" className="ny-title"><span>Welcome to</span> <b className="ny-year">2027</b></h2>
      <div className="ny-foot">
        <p id="ny-date" className="ny-date">{date}</p>
        <p id="ny-line" className="ny-line">{line}</p>
        <button type="button" className="ny-enter" onClick={leave}>Enter RUNVAX <ArrowRight size={18} aria-hidden="true" /></button>
      </div>
      {!still && <p className="ny-hint" aria-hidden="true">{touch ? 'Drag to stir the stars. Tap for fireworks.' : 'Move to stir the stars. Click for fireworks.'}</p>}
    </dialog>
  );
}
