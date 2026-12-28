'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { ArrowRight, Sparkles } from 'lucide-react';
import OrgSwitcher, { OrgAvatar } from '@/components/org/OrgSwitcher';
import { ROLE_LABEL, useOrg } from '@/context/OrgContext';
import { useAppPathname } from '@/lib/useAppPathname';
import { DEFAULT_HOME, LANDING_HOME } from '@/lib/home';
import { hasSeenUnveil, isWeakDevice, LINE_MS, markUnveilSeen, NEW_LINES, RETURNING_LINES, uncover, UNVEIL_ANY_KEY, UNVEIL_EVENT } from '@/lib/unveil/core';
import { createVeil, type Veil } from '@/lib/unveil/veil';
import PasskeyOffer from '@/components/auth/PasskeyOffer';
import './unveil.css';

const EXIT_MS = 520;
const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** The welcome itself: the person's own name and organization, under a veil they wipe away. */
function Stage({ userId, firstName, onClosed }: { userId: string; firstName: string; onClosed: () => void }) {
  const router = useRouter();
  const pathname = useAppPathname();
  const { active: org, orgs, available } = useOrg();
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const veil = useRef<Veil | null>(null);
  const enter = useRef<HTMLButtonElement>(null);
  const [still, setStill] = useState<boolean | null>(null);   // null until we know the device
  const [cleared, setCleared] = useState(false);
  const [moved, setMoved] = useState(false);
  const [touch, setTouch] = useState(false);
  const [leaving, setLeaving] = useState(false);

  // The account's age decides the greeting; until it is known the neutral one shows.
  const [newAccount, setNewAccount] = useState<boolean | null>(null);
  const [step, setStep] = useState(0);
  const fresh = newAccount === true;
  const known = newAccount === false;
  const revealed = cleared || still === true;

  const close = useCallback((to?: string) => {
    if (leaving) return;
    markUnveilSeen(userId);
    setLeaving(true);
    if (to && to !== pathname) router.push(to);
    window.setTimeout(onClosed, still ? 0 : EXIT_MS);
  }, [leaving, userId, pathname, router, onClosed, still]);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    let live = true;
    fetch('/api/user/plan')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d) setNewAccount(!!d.newAccount); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  // A new line every few seconds; people who ask for less motion keep the first one.
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setStep((n) => n + 1), LINE_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    setTouch(coarse);
    const el = canvas.current;
    if (reduced || isWeakDevice(navigator as Parameters<typeof isWeakDevice>[0]) || !el) { setStill(true); return; }
    const v = createVeil(el, { coarse, cores: navigator.hardwareConcurrency ?? 8, onCleared: () => setCleared(true), onFirstMove: () => setMoved(true) });
    veil.current = v;
    setStill(!v);
    return () => { v?.destroy(); veil.current = null; };
  }, []);

  // Native listeners: React events would also arrive from popups portalled out of this screen.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const at = (e: PointerEvent) => { const r = el.getBoundingClientRect(); veil.current?.move(e.clientX - r.left, e.clientY - r.top + el.scrollTop); };
    const lift = () => veil.current?.lift();
    const release = (e: PointerEvent) => { if (e.pointerType !== 'mouse') lift(); };
    const key = (e: KeyboardEvent) => {
      // Escape closes an open organization list first, not the welcome.
      if (e.key === 'Escape' && !el.querySelector('[aria-expanded="true"]')) { closeRef.current(); return; }
      if (e.key !== 'Tab') return;
      const items = Array.from(el.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')).filter((n) => n.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1], here = document.activeElement;
      if (e.shiftKey && (here === first || here === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && here === last) { e.preventDefault(); first.focus(); }
    };
    el.addEventListener('pointermove', at); el.addEventListener('pointerdown', at);
    el.addEventListener('pointerup', release); el.addEventListener('pointercancel', release);
    el.addEventListener('pointerleave', lift); el.addEventListener('keydown', key);
    return () => {
      el.removeEventListener('pointermove', at); el.removeEventListener('pointerdown', at);
      el.removeEventListener('pointerup', release); el.removeEventListener('pointercancel', release);
      el.removeEventListener('pointerleave', lift); el.removeEventListener('keydown', key);
    };
  }, []);

  // The app behind is out of reach while this is up, and focus goes back where it was afterwards.
  useEffect(() => {
    const el = root.current;
    if (!el?.parentElement) return;
    const before = document.activeElement as HTMLElement | null;
    const behind = Array.from(el.parentElement.children).filter((n): n is HTMLElement => n !== el && n instanceof HTMLElement && !n.inert);
    behind.forEach((n) => { n.inert = true; });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    el.focus({ preventScroll: true });
    return () => { behind.forEach((n) => { n.inert = false; }); document.body.style.overflow = overflow; before?.focus?.({ preventScroll: true }); };
  }, []);

  useEffect(() => { if (cleared) enter.current?.focus({ preventScroll: true }); }, [cleared]);

  const title = fresh ? 'Welcome to RUNVAX' : known ? 'Welcome back' : 'Welcome';
  const lines = fresh ? NEW_LINES : RETURNING_LINES;
  const line = lines[step % lines.length];

  return (
    <div ref={root} className={`rvu${revealed ? ' is-clear' : ''}${leaving ? ' is-leaving' : ''}`} role="dialog" aria-modal="true" aria-labelledby="rvu-title" aria-describedby="rvu-line" tabIndex={-1}>
      <div className="rvu-light" aria-hidden="true" />
      <div className="rvu-content">
        <span className="rvu-mark" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-icon.png" alt="" width={44} height={44} />
        </span>
        <p className="rvu-eyebrow">RUNVAX</p>
        <h1 id="rvu-title" className="rvu-title">{title}{firstName && <>, <span>{firstName}</span></>}</h1>
        <p id="rvu-line" className="rvu-line"><span key={line}>{line}</span></p>
        {available && org && (
          <div className="rvu-org">
            {orgs.length > 1
              ? <div className="rvu-switch"><span>Choose your organization</span><OrgSwitcher variant="header" /></div>
              : <p><OrgAvatar org={org} size={22} /><span>Working in <strong>{org.name}</strong> · {ROLE_LABEL[org.role]}</span></p>}
          </div>
        )}
        <div className="rvu-actions">
          <button ref={enter} type="button" className="rvu-enter" onClick={() => close(fresh ? DEFAULT_HOME : undefined)}>
            {fresh ? 'Find your first prospects' : 'Enter your workspace'} <ArrowRight size={18} aria-hidden="true" />
          </button>
          {fresh && <button type="button" className="rvu-quiet" onClick={() => close(LANDING_HOME)}>Go to Home</button>}
        </div>
      </div>
      <canvas ref={canvas} className="rvu-veil" aria-hidden="true" />
      {!revealed && still === false && (
        <div className="rvu-bar">
          <p className={`rvu-hint${moved ? ' is-gone' : ''}`}><Sparkles size={14} aria-hidden="true" />{touch ? 'Drag your finger to unveil' : 'Move your mouse to unveil'}</p>
          <div>
            <button type="button" className="rvu-ghost" onClick={() => veil.current?.clearAll()}>Clear all</button>
            <button type="button" className="rvu-ghost rvu-ghost-solid" onClick={() => close()}>Continue</button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * "RUNVAX Unveil": shown once after each login, over Home, the first page after signing in. It changes no routing:
 * the workspace loads underneath, and closing it simply shows it. Replay from Settings → Appearance.
 */
export default function Unveil() {
  const { data: session, status } = useSession();
  const pathname = useAppPathname();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  const [open, setOpen] = useState(false);
  const [cover, setCover] = useState(false);
  const decided = useRef(false);
  const landedHome = useRef(pathname === LANDING_HOME);

  // Nobody has finished it in this browser: hide the page until we know who this is, so it does not flash first.
  useBrowserLayoutEffect(() => {
    if (!landedHome.current || status !== 'loading') { setCover(false); return; }
    try { setCover(!localStorage.getItem(UNVEIL_ANY_KEY)); } catch { setCover(false); }
  }, [status]);

  // Once we know who this is, React's own cover or welcome takes over from the one drawn before the page loaded.
  useBrowserLayoutEffect(() => { if (status !== 'loading') uncover(); }, [status]);

  // Decided once per page load: arriving on a deep link and going Home later never interrupts.
  useBrowserLayoutEffect(() => {
    if (decided.current || status !== 'authenticated') return;
    decided.current = true;
    if (userId && landedHome.current && !hasSeenUnveil(userId)) setOpen(true);
  }, [status, userId]);

  useEffect(() => {
    const replay = () => setOpen(true);
    window.addEventListener(UNVEIL_EVENT, replay);
    return () => window.removeEventListener(UNVEIL_EVENT, replay);
  }, []);

  if (open && userId) return <Stage userId={userId} firstName={session?.user?.name?.trim().split(/\s+/)[0] ?? ''} onClosed={() => setOpen(false)} />;
  if (cover) return <div className="rvu" aria-hidden="true" />;
  return <PasskeyOffer />;   // after the welcome, never over it
}
