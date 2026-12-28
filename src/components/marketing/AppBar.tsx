'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bot, Home, LayoutGrid, Magnet, MessagesSquare, Moon, PlayCircle, Plus, Search, Sun, Tag, TrendingUp, Users, X, ChevronRight } from 'lucide-react';
import { SIGNIN, SIGNUP } from './content';

/* The phone layout's two app controls: the tab bar along the bottom and the menu sheet that rises from it. */

const TILES = [
  { label: 'Acquire', href: '/ai-lead-generation', icon: Magnet },
  { label: 'Convert', href: '/ai-lead-follow-up', icon: MessagesSquare },
  { label: 'Visibility', href: '/visibility-agent', icon: TrendingUp },
  { label: 'AI agents', href: '/ai-agents', icon: Bot },
  { label: 'Find leads', href: '/find', icon: Search },
  { label: 'Agencies', href: '/ai-for-client-acquisition', icon: Users },
];

const ROWS = [
  { label: 'AI Receptionist', href: '/ai-receptionist' },
  { label: 'For web developers', href: '/for-web-developers' },
  { label: 'For AI builders', href: '/for-ai-agent-builders' },
  { label: 'Help & FAQ', href: '/faq' },
];

const TABS = [
  { id: 'top', label: 'Home', icon: Home },
  { id: 'agents', label: 'Tour', icon: PlayCircle },
  { id: 'pricing', label: 'Pricing', icon: Tag },
];

export default function AppBar({ home, light, onTheme }: { home: boolean; light: boolean; onTheme: () => void }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState('top');
  const sheet = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const to = (href: string) => (home || !href.startsWith('#') ? href : `/${href}`);

  // The tab for the part of the page on screen stays lit.
  useEffect(() => {
    if (!home) { setAt(''); return; }
    const onScroll = () => {
      const line = window.innerHeight * 0.5;
      let now = 'top';
      for (const { id } of TABS.slice(1)) {
        const r = document.getElementById(id)?.getBoundingClientRect();
        if (r && r.top < line && r.bottom > line) now = id;
      }
      const crm = document.getElementById('tour')?.getBoundingClientRect(); // the second half of the tour
      if (crm && crm.top < line && crm.bottom > line) now = 'agents';
      setAt(now);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [home]);

  useEffect(() => {
    if (!open) return;
    const back = trigger.current;
    document.body.style.overflow = 'hidden';
    sheet.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key !== 'Tab' || !sheet.current) return;
      const all = Array.from(sheet.current.querySelectorAll<HTMLElement>('a, button'));
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.body.style.overflow = ''; document.removeEventListener('keydown', key); back?.focus({ preventScroll: true }); };
  }, [open]);

  const close = () => setOpen(false);
  const tab = ({ id, label, icon: Icon }: (typeof TABS)[number]) => (
    <a key={id} href={home ? `#${id}` : id === 'top' ? '/' : `/#${id}`} aria-current={at === id && !open ? 'page' : undefined} onClick={close}>
      <Icon size={22} aria-hidden /><span>{label}</span>
    </a>
  );

  return (
    <>
      {open && (
        <div className="mk-sheet-wrap">
          <div className="mk-scrim" onClick={close} aria-hidden />
          <div className="mk-sheet" role="dialog" aria-modal="true" aria-label="Menu" ref={sheet} tabIndex={-1}>
            <i className="mk-grab" aria-hidden />
            <div className="mk-sheet-head">
              <b>Menu</b>
              <button type="button" onClick={onTheme} aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'}>{light ? <Moon size={18} aria-hidden /> : <Sun size={18} aria-hidden />}</button>
              <button type="button" onClick={close} aria-label="Close menu"><X size={18} aria-hidden /></button>
            </div>
            <div className="mk-tiles">
              {TILES.map(({ label, href, icon: Icon }) => (
                <Link key={href} href={to(href)} prefetch={false} onClick={close}><i><Icon size={22} aria-hidden /></i>{label}</Link>
              ))}
            </div>
            <div className="mk-rows">
              {ROWS.map((r) => <Link key={r.href} href={r.href} prefetch={false} onClick={close}>{r.label}<ChevronRight size={16} aria-hidden /></Link>)}
            </div>
            <div className="mk-sheet-cta">
              <Link href={SIGNIN} className="mk-btn mk-btn-ghost">Log in</Link>
              <Link href={SIGNUP} className="mk-btn mk-btn-primary">Get Started Free</Link>
            </div>
          </div>
        </div>
      )}

      <nav className="mk-tabbar" aria-label="App">
        {TABS.slice(0, 2).map(tab)}
        <Link href={SIGNUP} className="mk-tab-start"><i><Plus size={24} aria-hidden /></i><span>Start free</span></Link>
        {tab(TABS[2])}
        <button type="button" ref={trigger} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((v) => !v)}>
          <LayoutGrid size={22} aria-hidden /><span>Menu</span>
        </button>
      </nav>
    </>
  );
}
