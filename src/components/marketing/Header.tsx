'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, Moon, Sun, X } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { NAV, SIGNIN, SIGNUP } from './content';
import MenuSheet from './MenuSheet';

export default function Header() {
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const ref = useRef<HTMLElement>(null);
  // Section links ("#pricing") live on the home page, so from any other page they lead back there.
  const home = usePathname() === '/';
  const to = (href: string) => (home || !href.startsWith('#') ? href : `/${href}`);
  const { setMode } = useTheme();
  const [light, setLight] = useState(false);

  useEffect(() => { setLight(document.documentElement.hasAttribute('data-mk-light')); }, []);

  // The same saved choice the app uses, so signing up keeps the look you picked.
  const switchTheme = () => {
    const next = !light;
    setLight(next);
    document.documentElement.toggleAttribute('data-mk-light', next);
    setMode(next ? 'light' : 'dark');
  };

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 16);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open && !mobile) return;
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setMobile(false); } };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open, mobile]);

  useEffect(() => {
    document.body.style.overflow = mobile ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mobile]);

  const close = () => { setOpen(null); setMobile(false); };

  return (
    <>
    <header className="mk-header" data-solid={solid || mobile || !!open} ref={ref}>
      <div className="mk-wrap mk-header-in">
        <a href={home ? '#top' : '/'} className="mk-logo" onClick={close}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-icon.webp" alt="" width={28} height={28} />
          RUNVAX
        </a>

        <nav className="mk-nav" aria-label="Main">
          {NAV.map((m) => 'href' in m ? (
            <a key={m.id} href={to(m.href)} className="mk-nav-btn" onClick={close}>{m.label}</a>
          ) : (
            <div key={m.id} className="mk-nav-item" onMouseEnter={() => setOpen(m.id)} onMouseLeave={() => setOpen(null)}>
              <button type="button" className="mk-nav-btn" aria-expanded={open === m.id} aria-controls={`mk-menu-${m.id}`} onClick={() => setOpen((o) => (o === m.id ? null : m.id))}>
                {m.label} <ChevronDown size={14} aria-hidden />
              </button>
              {/* Always in the HTML so search engines can follow the links; shown when open. */}
              <div className="mk-menu" id={`mk-menu-${m.id}`} hidden={open !== m.id}>
                {m.items.map((it) => (
                  <Link key={it.href} href={to(it.href)} prefetch={false} onClick={close}><b>{it.label}</b><span>{it.note}</span></Link>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="mk-header-cta">
          <button type="button" className="mk-icon-btn" onClick={switchTheme} aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'} title={light ? 'Dark theme' : 'Light theme'}>
            {/* Both are in the HTML; the stylesheet shows the right one before any script runs. */}
            <Sun size={18} className="mk-sun" aria-hidden />
            <Moon size={18} className="mk-moon" aria-hidden />
          </button>
          <Link href={SIGNIN} className="mk-login">Log in</Link>
          <Link href={SIGNUP} className="mk-btn mk-btn-primary mk-btn-sm"><span>Get Started<span className="mk-cta-extra"> Free</span></span></Link>
          <button type="button" className="mk-burger" aria-label={mobile ? 'Close menu' : 'Open menu'} aria-expanded={mobile} onClick={() => setMobile((v) => !v)}>
            {mobile ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {mobile && (
        <nav className="mk-mobile" aria-label="Menu">
          {NAV.map((m) => (
            <div key={m.id}>
              <p>{m.label}</p>
              {'href' in m
                ? <a href={to(m.href)} onClick={close}>See plans</a>
                : m.items.map((it) => <Link key={it.href} href={to(it.href)} prefetch={false} onClick={close}>{it.label}</Link>)}
            </div>
          ))}
          <Link href={SIGNUP} className="mk-btn mk-btn-primary">Get Started Free</Link>
          <Link href={SIGNIN} className="mk-btn mk-btn-ghost">Log in</Link>
        </nav>
      )}
    </header>
    {/* Phones get the sheet, wider screens the panel above; the stylesheet shows one of them. */}
    {mobile && <MenuSheet home={home} onClose={close} />}
    </>
  );
}
