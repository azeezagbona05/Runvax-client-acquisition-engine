'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronLeft, ChevronRight, Lock, Pause, Play, RotateCcw } from 'lucide-react';
import { SIGNUP } from './content';
import { BUSINESSES } from './tourBusinesses';
import { Chosen, Running, TOURS } from './tourScreens';

/** Choosing a business in one tour changes the other one too. */
const PICKED = 'mk-tour-business';

const useBrowserLayout = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Where an element sits inside the app, ignoring the camera's own zoom. */
function place(app: HTMLElement, name?: string) {
  const el = name ? app.querySelector<HTMLElement>(`[data-t="${name}"]`) : null;
  if (!el) return null;
  let x = 0, y = 0;
  for (let e: HTMLElement | null = el; e && e !== app; e = e.offsetParent as HTMLElement | null) { x += e.offsetLeft; y += e.offsetTop; }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

/**
 * A guided demo of the app: a cursor types and clicks through rebuilt RUNVAX screens while a camera zooms to what matters.
 * It plays only while on screen. It never moves on to the next part while the mouse is over it.
 */
export default function GuidedTour({ tour }: { tour: keyof typeof TOURS }) {
  const { chapters, end, text, first } = TOURS[tour];
  const [biz, setBiz] = useState<string>(first);
  const b = BUSINESSES.find((x) => x.id === biz) ?? BUSINESSES[0];
  const [{ c, n }, setAt] = useState({ c: 0, n: 0 });
  const [seen, setSeen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [over, setOver] = useState(false);
  const [held, setHeld] = useState(false); // the part has finished and waits for the mouse to leave
  const [done, setDone] = useState(false);
  const [cam, setCam] = useState({ s: 1, x: 0, y: 0, cx: 560, cy: 420 });
  const box = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), app = useRef<HTMLDivElement>(null);
  const left = useRef(0);
  const chapter = chapters[c], step = chapter.steps[n], last = n === chapter.steps.length - 1;
  const playing = seen && !paused && !held && !done;

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPaused(true); // stepped through by hand
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.55 });
    if (stage.current) io.observe(stage.current);
    return () => io.disconnect();
  }, []);

  const go = useCallback((c: number, n: number) => { setHeld(false); setDone(false); setAt({ c, n }); }, []);
  // The same part starts again with the chosen business.
  useEffect(() => {
    const on = (e: Event) => { setBiz((e as CustomEvent<string>).detail); setHeld(false); setDone(false); setAt((o) => ({ c: o.c, n: 0 })); };
    window.addEventListener(PICKED, on);
    return () => window.removeEventListener(PICKED, on);
  }, []);
  const nextPart = useCallback(() => { if (c + 1 < chapters.length) go(c + 1, 0); else { setHeld(false); setDone(true); } }, [c, chapters.length, go]);

  // The clock. Pausing keeps what is left of the step.
  useEffect(() => { left.current = step.ms ?? 4000; }, [step, biz]);
  const overRef = useRef(over); overRef.current = over;
  useEffect(() => {
    if (!playing) return;
    const from = Date.now();
    const t = setTimeout(() => {
      if (!last) go(c, n + 1);
      else if (overRef.current) setHeld(true);
      else nextPart();
    }, left.current);
    return () => { clearTimeout(t); left.current = Math.max(300, left.current - (Date.now() - from)); };
  }, [playing, step, biz, last, c, n, go, nextPart]);
  useEffect(() => { if (held && !over) nextPart(); }, [held, over, nextPart]);

  // The camera: fit the named part in the frame, never showing past the edge of the app.
  const aim = useCallback(() => {
    const st = stage.current, ap = app.current; if (!st || !ap) return;
    const vw = st.clientWidth, vh = st.clientHeight, W = ap.offsetWidth, H = Math.max(ap.offsetHeight, vh);
    const base = vw / W, r = place(ap, step.look), p = place(ap, step.point);
    const s = r ? Math.max(base, Math.min(base * (step.zoom ?? 1), (vw * 0.94) / r.w, Math.max(base, (vh * 0.9) / r.h))) : base;
    const mid = (v: number, size: number, view: number, whole: number) => Math.min(0, Math.max(view - whole * s, view / 2 - (v + size / 2) * s));
    const f = r ?? (p && H * base > vh ? p : null);
    setCam((o) => ({ s, x: f ? mid(f.x, f.w, vw, W) : 0, y: f ? mid(f.y, f.h, vh, H) : 0, cx: p ? p.x + Math.min(p.w * 0.6, p.w - 14) : o.cx, cy: p ? p.y + Math.min(p.h * 0.65, 70) : o.cy }));
  }, [step]);
  useBrowserLayout(aim, [aim, done, biz]);
  useEffect(() => { const ro = new ResizeObserver(aim); if (stage.current) ro.observe(stage.current); return () => ro.disconnect(); }, [aim]);

  const pick = (id: string) => { setPaused(false); window.dispatchEvent(new CustomEvent(PICKED, { detail: id })); };
  const back = () => (n > 0 ? go(c, n - 1) : c > 0 ? go(c - 1, chapters[c - 1].steps.length - 1) : undefined);
  const forward = () => (last ? nextPart() : go(c, n + 1));

  return (
    <div className="gt mk-wrap" ref={box} data-play={playing} onPointerEnter={(e) => e.pointerType === 'mouse' && setOver(true)} onPointerLeave={() => setOver(false)}>
      <div className="gt-biz" role="group" aria-label="Show the tour for">
        <span>Show it for</span>
        {BUSINESSES.map((x) => <button key={x.id} type="button" aria-pressed={x.id === b.id} onClick={() => pick(x.id)}>{x.label}</button>)}
      </div>
      <div className="gt-parts">
        {chapters.map((ch, i) => (
          <button key={ch.id} type="button" aria-current={i === c && !done ? 'step' : undefined} onClick={() => { setPaused(false); go(i, 0); }}>
            <i>{i + 1}</i><span><b>{ch.title}</b><small>{ch.text}</small></span>
            <u style={{ transform: `scaleX(${done || i < c ? 1 : i === c ? (n + 1) / ch.steps.length : 0})` }} />
          </button>
        ))}
      </div>
      <p className="gt-part-text">{chapter.text}</p>

      <div className="gt-window">
        <div className="gt-chrome">
          <i aria-hidden /><i aria-hidden /><i aria-hidden /><span aria-hidden><Lock size={11} /> {chapter.url(n, b)}</span><em>Sample data</em>
          {/* Phones pick the business here, in place of the row of buttons above. */}
          <select aria-label="Show the tour for" value={b.id} onChange={(e) => pick(e.target.value)}>{BUSINESSES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        </div>
        <div className="gt-stage" ref={stage}>
          {/* A picture of the app, not controls: the words below say what is happening. */}
          <div className="gt-cam" ref={app} aria-hidden style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.s})` }}>
            <Running.Provider value={playing}><Chosen.Provider value={b}><div key={b.id}>{chapter.screen(n, b)}</div></Chosen.Provider></Running.Provider>
            <div className="gt-cursor" data-hide={!step.point || undefined} style={{ transform: `translate(${cam.cx}px, ${cam.cy}px)` }}>
              {step.click && <i key={`${c}-${n}`} />}
              <svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l16 9.5-7 1.6L9.4 20z" fill="#17132f" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" /></svg>
            </div>
          </div>
          {done && (
            <div className="gt-end"><h3>{end}</h3><p>{text}</p>
              <Link href={SIGNUP} className="mk-btn mk-btn-primary mk-btn-lg">Get Started Free <ArrowRight size={18} aria-hidden /></Link>
              <button type="button" onClick={() => { setPaused(false); go(0, 0); }}><RotateCcw size={16} aria-hidden /> Watch again</button></div>
          )}
        </div>
        <div className="gt-say">
          <p><small>{held ? 'Waiting for you. Move the mouse away to continue.' : <><span className="gt-step">{`Step ${n + 1} of ${chapter.steps.length}`}</span><span className="gt-now">{chapter.title}</span></>}</small><b key={`${c}-${n}`}>{step.say}</b></p>
          <div>
            <button type="button" aria-label="Previous step" onClick={back}><ChevronLeft size={20} aria-hidden /></button>
            <button type="button" aria-label={paused ? 'Play' : 'Pause'} onClick={() => setPaused((v) => !v)}>{paused ? <Play size={18} aria-hidden /> : <Pause size={18} aria-hidden />}</button>
            <button type="button" aria-label="Next step" onClick={forward}><ChevronRight size={20} aria-hidden /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
