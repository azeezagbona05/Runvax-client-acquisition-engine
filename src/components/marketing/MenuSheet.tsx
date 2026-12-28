'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { Bot, ChevronRight, Magnet, MessagesSquare, Search, TrendingUp, Users, X } from 'lucide-react';
import { SIGNIN, SIGNUP } from './content';

/* The phone menu: a sheet that rises from the bottom, opened by the button in the top bar. */

const TILES = [
  { label: 'Acquire', href: '/ai-lead-generation', icon: Magnet },
  { label: 'Convert', href: '/ai-lead-follow-up', icon: MessagesSquare },
  { label: 'Visibility', href: '/visibility-agent', icon: TrendingUp },
  { label: 'AI agents', href: '/ai-agents', icon: Bot },
  { label: 'Find leads', href: '/find', icon: Search },
  { label: 'Agencies', href: '/ai-for-client-acquisition', icon: Users },
];

const ROWS = [
  { label: 'How it works', href: '#tours' },
  { label: 'Pricing', href: '#pricing' },
  { label: 'Help & FAQ', href: '/faq' },
];

export default function MenuSheet({ home, onClose }: { home: boolean; onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  const done = useRef(onClose); done.current = onClose;

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    sheet.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { done.current(); return; }
      if (e.key !== 'Tab' || !sheet.current) return;
      const all = Array.from(sheet.current.querySelectorAll<HTMLElement>('a, button'));
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); back?.focus({ preventScroll: true }); };
  }, []);

  return (
    <div className="mk-sheet-wrap">
      <div className="mk-scrim" onClick={onClose} aria-hidden />
      <div className="mk-sheet" role="dialog" aria-modal="true" aria-label="Menu" ref={sheet} tabIndex={-1}>
        <i className="mk-grab" aria-hidden />
        <div className="mk-sheet-head">
          <b>Menu</b>
          <button type="button" onClick={onClose} aria-label="Close menu"><X size={18} aria-hidden /></button>
        </div>
        <div className="mk-tiles">
          {TILES.map(({ label, href, icon: Icon }) => <Link key={href} href={href} prefetch={false} onClick={onClose}><i><Icon size={22} aria-hidden /></i>{label}</Link>)}
        </div>
        <div className="mk-rows">
          {ROWS.map((r) => {
            const inner = <>{r.label}<ChevronRight size={16} aria-hidden /></>;
            return r.href.startsWith('#') ? <a key={r.href} href={home ? r.href : `/${r.href}`} onClick={onClose}>{inner}</a> : <Link key={r.href} href={r.href} prefetch={false} onClick={onClose}>{inner}</Link>;
          })}
        </div>
        <div className="mk-sheet-cta">
          <Link href={SIGNIN} className="mk-btn mk-btn-ghost">Log in</Link>
          <Link href={SIGNUP} className="mk-btn mk-btn-primary">Get Started Free</Link>
        </div>
      </div>
    </div>
  );
}
