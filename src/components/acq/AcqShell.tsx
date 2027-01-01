'use client';

import { useAppPathname } from '@/lib/useAppPathname';

import CelebrationHost from './CelebrationHost';
import Unveil from './unveil/Unveil';
import { celebrate, markSwitched, takeSwitchCelebration } from '@/lib/celebrate';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import {
  Activity, BarChart3, BookOpen, Bot, Code2, Building2, Calendar, CheckSquare, CircleDot, FileText, Filter, LayoutDashboard, LayoutTemplate, Mail, MessagesSquare, PanelsTopLeft, PlusCircle, SlidersHorizontal, UserPlus, Package, Receipt, ShoppingBag, UsersRound,
  Bell, CalendarClock, ChevronDown, ClipboardList, ChevronsLeft, ChevronsRight, Contact, Crown, Home, LifeBuoy, LogOut, MapPin, Menu, MessageCircle, Search, Send, Settings, Users, Wand2, Zap,
} from 'lucide-react';
import { DEFAULT_HOME, LANDING_HOME, SETTINGS_HOME } from '@/lib/home';
import { locate, sections, type Section } from '@/lib/appNav';
import SectionTabs from '@/components/SectionTabs';
import { useSiteStatus, useTrialOffer } from '@/context/SiteStatusContext';
import StartTrialButton from '@/components/StartTrialButton';
import Logo from './Logo';
import TrialBanner from './TrialBanner';
import { SiteBanner } from '../SiteNotice';
import { useUpgrade } from '@/context/UpgradeContext';
import { useAcq } from './AcqProvider';
import { CAREER_AGENT_ENABLED } from '@/lib/careerFlag';
import OrgSwitcher from '@/components/org/OrgSwitcher';
import { ORG_CHANGED_EVENT, useOrg } from '@/context/OrgContext';

const SECTION_ICON: Record<string, typeof Home> = { studio: Wand2, find: MapPin, lists: Users, crm: Contact, inbox: MessageCircle, visibility: Search, receptionist: MessagesSquare, workforce: LayoutDashboard, employees: Bot, hire: PlusCircle, schedule: CalendarClock, reports: ClipboardList, telegram: Send, whatsapp: MessageCircle, integrations: Zap, settings: Settings };

/** One icon per submenu page, by address. A page not listed here gets a plain dot. */
const AC = '/client-acquisition';
const PAGE_ICON: Record<string, typeof Home> = {
  [`${AC}/automation`]: PlusCircle, [`${AC}/campaigns`]: Send, [`${AC}/campaign-studio`]: PanelsTopLeft, [`${AC}/templates`]: LayoutTemplate,
  [`${AC}/activity`]: Activity, [`${AC}/results`]: BarChart3, [`${AC}/campaign-agents`]: Bot, [`${AC}/crm`]: Contact, [`${AC}/appointments`]: Calendar,
  [`${AC}/visibility`]: LayoutDashboard, [`${AC}/visibility/agents`]: Search, [`${AC}/visibility/knowledge`]: BookOpen, [`${AC}/visibility/content`]: FileText, [`${AC}/visibility/studio`]: FileText, [`${AC}/visibility/performance`]: BarChart3, [`${AC}/visibility/settings`]: SlidersHorizontal,
  [`${AC}/receptionist`]: LayoutDashboard, [`${AC}/receptionist/agents`]: Bot, [`${AC}/receptionist/knowledge`]: BookOpen, [`${AC}/receptionist/deployments`]: Code2, [`${AC}/receptionist/analytics`]: BarChart3, [`${AC}/receptionist/settings`]: SlidersHorizontal,
  '/crm': LayoutDashboard, '/crm/leads': UserPlus, '/crm/contacts': Users, '/crm/companies': Building2, '/crm/conversations': MessagesSquare,
  '/crm/appointments': Calendar, '/crm/tasks': CheckSquare, '/crm/pipeline': Filter, '/crm/sales': ShoppingBag, '/crm/products': Package, '/crm/invoices': Receipt, '/crm/team': UsersRound, '/crm/email': Mail, '/crm/reports': FileText, '/crm/settings': SlidersHorizontal,
};

interface SearchResults {
  campaigns: Array<{ id: string; name: string; status: string }>;
  leads: Array<{ id: string; campaignId: string; campaignName: string; email: string; business: string | null }>;
}


/** Bottom tab bar for phones: the places people use most, with the full menu behind "More". Hidden on desktop by CSS. */
/** How many notices this person has not read. Asked again on every page, once a minute while the page is in view, and when they are read. */
function useNotices(on: boolean, pathname: string) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const ask = () => { if (document.visibilityState === 'visible') void fetch('/api/crm-core/notifications?limit=1', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { unread: 0 })).then((j: { unread?: number }) => { if (live) setN(j.unread ?? 0); }).catch(() => {}); };
    ask();
    const t = setInterval(ask, 60_000);
    const events = ['crm-notices', ORG_CHANGED_EVENT, 'focus'];
    events.forEach((e) => window.addEventListener(e, ask));
    return () => { live = false; clearInterval(t); events.forEach((e) => window.removeEventListener(e, ask)); };
  }, [on, pathname]);
  return n;
}

function MobileTabBar({ all, current, inbox, onMore }: { all: Section[]; current?: string; inbox: number; onMore: () => void }) {
  const tabs = ['studio', 'find', 'crm', 'inbox'].map((id) => all.find((x) => x.id === id)!);
  const short: Record<string, string> = { studio: 'Campaigns', find: 'Find', crm: 'CRM', inbox: 'Inbox' };
  return (
    <nav className="acq-tabbar" data-mobile-tabs aria-label="Main">
      {tabs.map((t) => {
        const Icon = SECTION_ICON[t.id]; const on = current === t.id; const badge = t.id === 'inbox' ? inbox : 0;
        return (
          <Link key={t.id} href={t.href} className={`acq-tab-item${on ? ' active' : ''}`} aria-current={on ? 'page' : undefined}>
            <span style={{ position: 'relative', display: 'inline-flex' }}>
              <Icon size={22} />
              {badge ? <span className="acq-tab-badge">{badge > 99 ? '99+' : badge}</span> : null}
            </span>
            <span>{short[t.id]}</span>
          </Link>
        );
      })}
      <button type="button" className="acq-tab-item" onClick={onMore} aria-label="More: open the full menu"><Menu size={22} /><span>More</span></button>
    </nav>
  );
}

function GlobalSearch() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<SearchResults | null>(null);
  const [isMac, setIsMac] = useState(true);

  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); inputRef.current?.focus(); setOpen(true); }
      if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur(); }
    };
    const onClick = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onClick); };
  }, []);

  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/client-acquisition/search?q=${encodeURIComponent(q.trim())}`);
        if (r.ok) setRes(await r.json() as SearchResults);
      } catch { /* the box just stays empty */ }
    }, 220);
    return () => clearTimeout(t);
  }, [q]);

  const go = (href: string) => { setOpen(false); setQ(''); router.push(href); };
  const empty = res && res.campaigns.length === 0 && res.leads.length === 0;

  return (
    <div className="acq-search" ref={boxRef}>
      <Search size={17} style={{ position: 'absolute', left: 13, top: 12, color: '#64748b' }} />
      <input
        ref={inputRef} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        placeholder="Search leads, campaigns, or emails…" aria-label="Search"
        onKeyDown={(e) => { if (e.key === 'Enter' && q.trim()) go(`/client-acquisition/leads?q=${encodeURIComponent(q.trim())}`); }}
      />
      <span className="acq-kbd">{isMac ? '⌘' : 'Ctrl'} K</span>
      {open && q.trim().length >= 2 && (
        <div className="acq-dropdown" style={{ top: 46, left: 0, right: 0, padding: 8, maxHeight: 420, overflowY: 'auto' }}>
          {!res && <p className="acq-sub" style={{ padding: 10, fontSize: 13 }}>Searching…</p>}
          {empty && <p className="acq-sub" style={{ padding: 10, fontSize: 13 }}>Nothing found for &ldquo;{q}&rdquo;.</p>}
          {res && res.campaigns.length > 0 && (
            <>
              <p className="acq-faint" style={{ padding: '6px 10px', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' }}>Campaigns</p>
              {res.campaigns.map((c) => (
                <button key={c.id} onClick={() => go(`/client-acquisition/campaigns/${c.id}`)} className="acq-nav-item" style={{ width: '100%', height: 38, border: 0, background: 'transparent', textAlign: 'left' }}>
                  <Send size={15} /> <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                </button>
              ))}
            </>
          )}
          {res && res.leads.length > 0 && (
            <>
              <p className="acq-faint" style={{ padding: '6px 10px', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' }}>Leads</p>
              {res.leads.map((l) => (
                <button key={l.id} onClick={() => go(`/client-acquisition/leads?q=${encodeURIComponent(l.email)}`)} className="acq-nav-item" style={{ width: '100%', height: 'auto', padding: '8px 14px', border: 0, background: 'transparent', textAlign: 'left', alignItems: 'flex-start', flexDirection: 'column', gap: 0 }}>
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>{l.email}</span>
                  <span className="acq-sub" style={{ fontSize: 12 }}>{[l.business, l.campaignName].filter(Boolean).join(' · ')}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, []);
  const name = session?.user?.name ?? session?.user?.email?.split('@')[0] ?? 'Account';
  const plan = (session?.user as { plan?: string } | undefined)?.plan ?? 'free';
  const planLabel = `${plan.charAt(0).toUpperCase()}${plan.slice(1)} Plan`;

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button onClick={() => setOpen((v) => !v)} style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'transparent', border: 0, padding: 4 }} aria-haspopup="menu" aria-expanded={open}>
        <span style={{ width: 38, height: 38, borderRadius: 999, background: '#9333ea', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 16 }}>
          {name[0]?.toUpperCase() ?? '?'}
        </span>
        <span className="acq-only-desktop" style={{ textAlign: 'left', lineHeight: 1.2 }}>
          <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: '#0f172a' }}>{name}</span>
          <span style={{ display: 'block', fontSize: 12, color: '#64748b' }}>{planLabel}</span>
        </span>
        <ChevronDown size={16} className="acq-only-desktop" style={{ color: '#64748b' }} />
      </button>
      {open && (
        <div className="acq-dropdown" role="menu" style={{ top: 50, right: 0, width: 220, padding: 6 }}>
          <Link href={DEFAULT_HOME} className="acq-nav-item" style={{ height: 38 }}>Find Prospects</Link>
          <Link href={SETTINGS_HOME} className="acq-nav-item" style={{ height: 38 }}>Settings</Link>
          <button onClick={() => void signOut({ callbackUrl: '/' })} className="acq-nav-item" style={{ height: 38, width: '100%', border: 0, background: 'transparent', color: '#b91c1c', textAlign: 'left' }}>Sign out</button>
        </div>
      )}
    </div>
  );
}

function GateCard({ gate }: { gate: 'signin' | 'locked' | 'unverified' | 'setup' }) {
  const trial = useTrialOffer();
  const copy = {
    signin: { title: 'Sign in to start winning clients', body: 'Client Acquisition is where your campaigns, leads and replies live.', action: <Link href="/auth/signin" className="acq-btn acq-btn-primary">Sign in</Link> },
    locked: { title: 'Sending campaigns needs a paid plan', body: 'You can build campaigns and import leads now. Sending opens with any paid plan.', action: trial.open ? <StartTrialButton /> : <span className="acq-btn" aria-disabled="true" style={{ cursor: 'default' }}>Paid plans are available soon</span> },
    setup: { title: 'Client Acquisition needs one database update', body: 'The tables for campaigns and contacts have not been created yet. An administrator needs to apply migration 5_outreach_campaigns once. Nothing else is affected.', action: null },
    unverified: { title: 'Verify your email first', body: 'We sent you a verification link. Campaigns are only for verified accounts, so your emails reach inboxes and not spam folders.', action: null },
  }[gate];
  return (
    <div className="acq-card" style={{ padding: '56px 24px', textAlign: 'center', maxWidth: 560, margin: '48px auto' }}>
      <h2 className="acq-title" style={{ fontSize: 20, marginBottom: 8 }}>{copy.title}</h2>
      <p className="acq-sub" style={{ marginBottom: copy.action ? 20 : 0 }}>{copy.body}</p>
      {copy.action}
    </div>
  );
}

export default function AcqShell({ children, crm = false, sales = false, whatsapp = false }: { children: ReactNode; crm?: boolean; sales?: boolean; whatsapp?: boolean }) {
  const { pricingVisible } = useSiteStatus();
  const pathname = useAppPathname();
  const { data, gate, guest, reload } = useAcq();
  const { version: orgVersion } = useOrg();
  const { triggerUpgrade } = useUpgrade();
  const [railPref, setRail] = useState(false);
  // The collapsed (icons only) sidebar is a desktop choice. On a phone the menu is a drawer and must always show labels.
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setWide(mq.matches); on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const rail = railPref && wide;
  const [mobileOpen, setMobileOpen] = useState(false);
  // A submenu is open while you are inside its area; the arrow can open it from elsewhere or close it.
  const [menuPref, setMenuPref] = useState<Record<string, boolean>>({});

  useEffect(() => { try { setRail(localStorage.getItem('acq_rail') === '1'); } catch { /* default open */ } }, []);
  useEffect(() => { setMobileOpen(false); }, [pathname]);
  // Arriving from the classic app through the switch button: congratulate them (flowers and a chime), at most once a week.
  useEffect(() => {
    if (guest) return;
    // Arriving from the invitation email is switching too: remember it, and celebrate.
    try { if (new URLSearchParams(window.location.search).get('ref') === 'v2-invite') markSwitched(); } catch { /* ignore */ }
    const t = setTimeout(() => {
      if (takeSwitchCelebration()) celebrate({ kind: 'welcome', title: 'Congratulations! Welcome to the new Experience Centre', body: 'You are now on RUNVAX 2.0. Find businesses, reach the decision-maker and let your AI team win clients.' });
    }, 700);
    return () => clearTimeout(t);
  }, [guest]);
  // Lets other fixed elements (the install banner) sit above the phone tab bar.
  useEffect(() => { if (guest) return; document.documentElement.classList.add('has-tabbar'); return () => document.documentElement.classList.remove('has-tabbar'); }, [guest]);
  const toggleRail = () => setRail((v) => { try { localStorage.setItem('acq_rail', v ? '0' : '1'); } catch { /* not saved */ } return !v; });

  useEffect(() => { const on = () => { void reload(); }; window.addEventListener(ORG_CHANGED_EVENT, on); return () => window.removeEventListener(ORG_CHANGED_EVENT, on); }, [reload]);

  const all = useMemo(() => sections(crm, { career: CAREER_AGENT_ENABLED, whatsapp, sales }), [crm, whatsapp, sales]);
  const at = locate(all, pathname);
  const current = at?.section.id;
  const groups = Array.from(new Set(all.map((x) => x.group)));
  // The CRM has its own access rules (organization role), so the campaign gates (plan, email, campaign tables) do not apply to its pages.
  const isCrm = pathname === '/crm' || pathname.startsWith('/crm/');
  const inbox = data?.inboxCount ?? 0;
  const notices = useNotices(crm && !guest, pathname);
  const bell = crm ? notices : inbox;
  const running = (data?.runningCampaigns ?? 0) > 0;
  const sending = data?.sending ?? { today: 0, limit: 200 };
  const pctUsed = sending.limit ? Math.min(100, Math.round((sending.today / sending.limit) * 100)) : 0;

  // Signed-out visitors: no sidebar, no account menu. A plain top bar and the Find Prospects preview.
  if (guest) {
    return (
      <div className="acq-root">
        <header className="acq-topbar" style={{ justifyContent: 'space-between' }}>
          <Link href={DEFAULT_HOME} aria-label="RUNVAX Find Prospects"><Logo /></Link>
          <div style={{ display: 'flex', gap: 8 }}>
            <Link href="/auth/signin" className="acq-btn">Sign in</Link>
            <Link href="/auth/signup" className="acq-btn acq-btn-primary">Sign up free</Link>
          </div>
        </header>
        <main className="acq-content" style={{ maxWidth: 1200, margin: '0 auto' }}>
          {pathname === DEFAULT_HOME ? children : <GateCard gate="signin" />}
        </main>
      </div>
    );
  }

  return (
    <div className="acq-root">
      {mobileOpen && <div className="acq-scrim" onClick={() => setMobileOpen(false)} />}

      <aside className={`acq-sidebar${rail ? ' rail' : ''}${mobileOpen ? ' open' : ''}`} aria-label="Main navigation">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: rail ? 'center' : 'space-between', height: 64, padding: rail ? 0 : '0 16px 0 20px' }}>
          <Link href={LANDING_HOME} aria-label="RUNVAX home"><Logo compact={rail} /></Link>
          {!rail && (
            <button className="acq-icon-btn acq-only-desktop" onClick={toggleRail} aria-label="Collapse sidebar"><ChevronsLeft size={18} /></button>
          )}
        </div>
        {rail && <button className="acq-icon-btn acq-only-desktop" onClick={toggleRail} aria-label="Expand sidebar" style={{ alignSelf: 'center', marginBottom: 6 }}><ChevronsRight size={18} /></button>}
        <nav className="acq-nav-compact" style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: rail ? '8px 10px' : '8px 12px', flex: 1, overflowY: 'auto' }}>
          {groups.map((heading, gi) => (
            <div key={heading} style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: gi === 0 ? 0 : 14 }}>
              {!rail && <p className="acq-faint" style={{ padding: '4px 14px 2px', fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase' }}>{heading}</p>}
              {rail && gi > 0 && <span style={{ height: 1, background: 'var(--line)', margin: '2px 8px' }} />}
              {all.filter((x) => x.group === heading).map((item) => {
                const Icon = SECTION_ICON[item.id];
                const on = current === item.id;
                const badge = item.id === 'inbox' && inbox > 0;
                const open = !!item.menu && !rail && (menuPref[item.id] ?? on);
                const link = (
                  <Link key={item.id} href={item.href} className={`acq-nav-item${on ? ' active' : ''}`} title={rail ? item.label : undefined} style={rail ? { justifyContent: 'center', padding: 0, position: 'relative' } : undefined} aria-current={on && !open ? 'page' : undefined}>
                    <Icon size={19} />
                    {!rail && <span>{item.label}</span>}
                    {badge && (
                      rail
                        ? <span style={{ position: 'absolute', top: 6, right: 8, width: 9, height: 9, borderRadius: 999, background: '#ef4444' }} />
                        : <span className="acq-badge">{inbox > 99 ? '99+' : inbox}</span>
                    )}
                  </Link>
                );
                const inset = item.child && !rail ? { marginLeft: 16 } : undefined;
                if (!item.menu || rail) return inset ? <div key={item.id} style={{ display: 'grid', ...inset }}>{link}</div> : link;
                // Clicking the name opens or closes its pages. Nothing is navigated to until a page is chosen.
                return (
                  <div key={item.id} style={inset}>
                    <button type="button" className={`acq-nav-item${on ? ' active' : ''}`} aria-expanded={open} onClick={() => setMenuPref((m) => ({ ...m, [item.id]: !open }))} style={{ width: '100%', border: 0, textAlign: 'left' }}>
                      <Icon size={19} />
                      <span>{item.label}</span>
                      <ChevronDown size={16} style={{ marginLeft: 'auto', transform: open ? 'rotate(180deg)' : undefined }} />
                    </button>
                    {open && (
                      <div className="acq-subnav">
                        {item.tabs.map((t) => {
                          const PageIcon = PAGE_ICON[t.href] ?? CircleDot;
                          return <Link key={t.href} href={t.href} className="acq-subnav-item" aria-current={at?.tab?.href === t.href && on ? 'page' : undefined}><PageIcon size={16} aria-hidden="true" />{t.label}</Link>;
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </nav>

        <div style={{ padding: rail ? '10px' : '12px', borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {!rail && !isCrm && (
            <div style={{ padding: '4px 14px 10px' }}>
              <p className="acq-sub" style={{ fontSize: 12.5, marginBottom: 6 }}>Sending today · {sending.today.toLocaleString('en-US')} / {sending.limit.toLocaleString('en-US')}</p>
              <div className="acq-progress"><i style={{ width: `${pctUsed}%` }} /></div>
            </div>
          )}
          {pricingVisible ? (
            <Link href="/pricing" className="acq-nav-item" title={rail ? 'Upgrade plan' : undefined} style={rail ? { justifyContent: 'center', padding: 0 } : undefined}>
              <Crown size={19} />{!rail && <span>Upgrade plan</span>}
            </Link>
          ) : (
            <button type="button" onClick={() => triggerUpgrade('feature')} className="acq-nav-item" title={rail ? 'Upgrade plan: available soon' : undefined} style={{ width: '100%', border: 0, background: 'transparent', textAlign: 'left', ...(rail ? { justifyContent: 'center', padding: 0 } : {}) }}>
              <Crown size={19} />{!rail && <><span>Upgrade plan</span><span className="acq-badge" style={{ background: '#f3e8ff', color: '#7e22ce' }}>Soon</span></>}
            </button>
          )}
          <Link href="/client-acquisition/help" className="acq-nav-item" title={rail ? 'Help & support' : undefined} style={rail ? { justifyContent: 'center', padding: 0 } : undefined}>
            <LifeBuoy size={19} />{!rail && <span>Help &amp; support</span>}
          </Link>
          <button onClick={() => void signOut({ callbackUrl: '/' })} className="acq-nav-item" title={rail ? 'Sign out' : undefined} style={{ width: '100%', border: 0, background: 'transparent', color: '#b91c1c', textAlign: 'left', ...(rail ? { justifyContent: 'center', padding: 0 } : {}) }}>
            <LogOut size={19} />{!rail && <span>Sign out</span>}
          </button>
        </div>
      </aside>

      <div className="acq-main" style={{ paddingLeft: undefined }}>
        <style>{`@media (min-width:1024px){.acq-main{padding-left:${rail ? 76 : 250}px}}`}</style>
        <header className="acq-topbar">
          <Link href={LANDING_HOME} className="acq-only-mobile" aria-label="RUNVAX home" style={{ display: 'inline-flex' }}><Logo compact /></Link>
          <OrgSwitcher variant="header" />
          <GlobalSearch key={orgVersion} />
          <div className="acq-spacer" style={{ flex: 1 }} />
          <span className={`acq-status acq-only-desktop${running ? '' : ' idle'}`}><span className="acq-dot" />{running ? 'Campaigns Running' : 'Nothing Running'}</span>
          <Link href={crm ? '/crm/notifications' : '/client-acquisition/inbox'} className="acq-icon-btn" aria-label={crm ? (bell > 0 ? `${bell} new notification${bell === 1 ? '' : 's'}` : 'Notifications') : inbox > 0 ? `${inbox} replies waiting` : 'Inbox'} style={{ position: 'relative', width: 40, height: 40 }}>
            <Bell size={20} />
            {bell > 0 && <span style={{ position: 'absolute', top: 7, right: 8, width: 9, height: 9, borderRadius: 999, background: '#ef4444', border: '2px solid #f6f8fc' }} />}
          </Link>
          <UserMenu />
        </header>

        <main className="acq-content">
          <SiteBanner light />
          <TrialBanner />
          {gate && !(gate !== 'signin' && (isCrm || pathname === DEFAULT_HOME || pathname === SETTINGS_HOME)) ? <GateCard gate={gate} /> : <><SectionTabs all={all} /><Fragment key={orgVersion}>{children}</Fragment></>}
        </main>
      </div>
      <Unveil />
      <CelebrationHost />
      <MobileTabBar all={all} current={current} inbox={inbox} onMore={() => setMobileOpen(true)} />
    </div>
  );
}
