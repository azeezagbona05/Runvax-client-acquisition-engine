'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown, Menu, X, Radar, Send, Workflow, Bot, Briefcase, Code2, Cpu, Rocket, BookOpen, HelpCircle, Scale, ArrowRight,
  Search,
} from 'lucide-react';
import { useSiteStatus } from '@/context/SiteStatusContext';
import { CAREER_AGENT_ENABLED } from '@/lib/careerFlag';
import './home.css';

type Item = { href: string; label: string; note: string; icon: typeof Radar };

/** Every link here goes to a page or section that exists today. */
const MENUS: Array<{ id: string; label: string; items: Item[] }> = [
  {
    id: 'product', label: 'Product', items: [
      { href: '/home-new#discover', label: 'Acquire: Prospect Discovery', note: 'Find businesses by category and place, in any country', icon: Radar },
      { href: '/find', label: 'Quick search', note: 'The one-screen finder: pick a place and a category, then search', icon: Search },
      { href: '/home-new#engage', label: 'Campaign Builder', note: 'Personalised email campaigns with follow-ups', icon: Send },
      { href: '/home-new#engage', label: 'Automation Builder', note: 'Describe the goal; the AI plans the sequence', icon: Workflow },
      { href: '/home-new#ai-team', label: 'Convert and visibility agents', note: 'Receptionist to answer enquiries, Visibility Agent to get found', icon: Bot },
      ...(CAREER_AGENT_ENABLED ? [{ href: '/home-new#career-agent', label: 'Career Agent', note: 'Matching jobs and tailored applications', icon: Briefcase }] : []),
    ],
  },
  {
    id: 'solutions', label: 'Solutions', items: [
      { href: '/ai-for-client-acquisition', label: 'Growing businesses', note: 'AI for finding and winning your next customers', icon: Rocket },
      { href: '/for-web-developers', label: 'Agencies & web developers', note: 'Businesses that need a better website', icon: Code2 },
      { href: '/for-ai-agent-builders', label: 'AI & automation builders', note: 'Businesses ready for AI systems', icon: Cpu },
      { href: '/vs-upwork', label: 'Freelancers', note: 'Find clients directly, without bidding', icon: Briefcase },
    ],
  },
  {
    id: 'resources', label: 'Resources', items: [
      { href: '/blog', label: 'Blog & guides', note: 'Playbooks for finding and winning clients', icon: BookOpen },
      { href: '/faq', label: 'Help & FAQ', note: 'Answers about search, outreach and plans', icon: HelpCircle },
      { href: '/vs-apollo', label: 'Compare RUNVAX', note: 'How it differs from Apollo, Clay and others', icon: Scale },
    ],
  },
];

export default function MarketingHeader() {
  const { pricingVisible } = useSiteStatus();
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const navRef = useRef<HTMLElement>(null);

  // Transparent over the hero, solid everywhere else.
  useEffect(() => {
    const onScroll = () => setSolid(!document.getElementById('rvx-hero') || window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    const mo = new MutationObserver(onScroll);
    mo.observe(document.body, { childList: true, subtree: false });
    return () => { window.removeEventListener('scroll', onScroll); mo.disconnect(); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (navRef.current && !navRef.current.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  useEffect(() => {
    document.body.style.overflow = mobile ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mobile]);

  return (
    <div className="rvx">
      <header className="rvx-header" data-solid={solid || mobile}>
        <div className="rvx-wrap rvx-header-in">
          <Link href="/home-new" className="rvx-logo" aria-label="RUNVAX home" onClick={() => setMobile(false)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-icon.png" alt="" width={30} height={30} />
            RUNVAX
          </Link>

          <nav className="rvx-nav" ref={navRef} aria-label="Main">
            {MENUS.map((m) => (
              <div key={m.id} className="rvx-nav-item" onMouseLeave={() => setOpen((o) => (o === m.id ? null : o))}>
                <button
                  type="button"
                  className="rvx-nav-trigger"
                  aria-expanded={open === m.id}
                  aria-controls={`rvx-menu-${m.id}`}
                  onClick={() => setOpen((o) => (o === m.id ? null : m.id))}
                  onMouseEnter={() => setOpen(m.id)}
                >
                  {m.label} <ChevronDown className="w-3.5 h-3.5" />
                </button>
                {open === m.id && (
                  <div className="rvx-menu" id={`rvx-menu-${m.id}`}>
                    {m.items.map((it) => (
                      <Link key={it.label} href={it.href} onClick={() => setOpen(null)}>
                        <span className="rvx-menu-ico"><it.icon className="w-4 h-4" /></span>
                        <span><b>{it.label}</b><span>{it.note}</span></span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {pricingVisible && <Link href="/pricing" className="rvx-nav-trigger">Pricing</Link>}
          </nav>

          <div className="rvx-header-cta">
            <Link href="/auth/signin" className="rvx-login">Log in</Link>
            <Link href="/auth/signup" className="rvx-btn rvx-btn-primary">Start free <ArrowRight className="w-4 h-4 rvx-arrow" /></Link>
            <button type="button" className="rvx-burger" aria-label={mobile ? 'Close menu' : 'Open menu'} aria-expanded={mobile} onClick={() => setMobile((v) => !v)}>
              {mobile ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      {mobile && (
        <div className="rvx-mnav" role="dialog" aria-label="Menu">
          {MENUS.map((m) => (
            <div key={m.id}>
              <h4>{m.label}</h4>
              {m.items.map((it) => <Link key={it.label} href={it.href} onClick={() => setMobile(false)}>{it.label}</Link>)}
            </div>
          ))}
          {pricingVisible && (<><h4>Plans</h4><Link href="/pricing" onClick={() => setMobile(false)}>Pricing</Link></>)}
          <Link href="/auth/signup" className="rvx-btn rvx-btn-primary rvx-btn-lg" style={{ marginTop: 28 }}>Start finding clients free</Link>
          <Link href="/auth/signin" className="rvx-btn rvx-btn-ghost rvx-btn-lg">Log in</Link>
        </div>
      )}
    </div>
  );
}
