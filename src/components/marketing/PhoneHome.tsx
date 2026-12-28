'use client';

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, BarChart3, Bell, Bot, Building2, CalendarDays, Check, ChevronDown, ClipboardList, FileText, LayoutDashboard, Megaphone, MoreHorizontal, Target, Users } from 'lucide-react';

/* Phones only: the lower half of the opening screen. A small picture of the app, the agents to tap, and one card for each. */

const MENU = [['Overview', LayoutDashboard], ['AI Employees', Bot], ['Campaigns', Megaphone], ['Prospects', Users], ['CRM', ClipboardList], ['Appointments', CalendarDays], ['Reports', FileText]] as const;
const NUMBERS = [['New Leads', 58, 32], ['Appointments', 45, 41], ['Opportunities', 27, 29], ['Conversions', 12, 50]] as const;
const DOTS = [[2, 80], [38, 62], [76, 65], [118, 33], [158, 50], [202, 42], [242, 19], [282, 29], [322, 9]] as const;
const LINE = 'M2 80C14 72 24 62 38 62S62 70 76 65 100 33 118 33 142 50 158 50 186 44 202 42 226 19 242 19 266 31 282 29 308 9 322 9';

/** Every line must be something the agent does: see src/lib/productPages.ts and the note in content.ts. */
const AGENTS = [
  { id: 'receptionist', name: 'AI Receptionist', tab: ['AI', 'Receptionist'], icon: null, title: 'Never miss a customer enquiry again.', does: ['Answers questions 24/7', 'Qualifies potential buyers', 'Books appointments automatically'] },
  { id: 'prospecting', name: 'Prospecting Agent', tab: ['Prospecting', 'Agent'], icon: Target, title: 'Always know who to sell to next.', does: ['Finds businesses by industry', 'Searches any city or area', 'Saves them to your list'] },
  { id: 'visibility', name: 'Visibility Agent', tab: ['Visibility', 'Agent'], icon: BarChart3, title: 'Be found when people search.', does: ['Reviews your website', 'Writes posts in your tone', 'Publishes when you approve'] },
  { id: 'conversion', name: 'Conversion Agent', tab: ['Conversion', 'Agent'], icon: CalendarDays, title: 'Turn more enquiries into sales.', does: ['Follows up by email', 'Stops when they reply', 'Keeps every deal in view'] },
] as const;

/** The RUNVAX robot, drawn so it stays sharp at any size. `id` keeps its colour definitions apart from another copy's. */
function Robot({ id, bubble }: { id: string; bubble?: ReactNode }) {
  const g = (n: string) => `url(#${id}-${n})`;
  return (
    <svg viewBox={bubble ? '0 0 210 220' : '14 34 152 152'} className="ph-robot" aria-hidden>
      <defs>
        <radialGradient id={`${id}-w`} cx=".36" cy=".22" r=".95"><stop offset="0" stopColor="#fff" /><stop offset=".55" stopColor="#f1ebff" /><stop offset="1" stopColor="#b9a3f5" /></radialGradient>
        <radialGradient id={`${id}-f`} cx=".4" cy=".25" r=".95"><stop offset="0" stopColor="#2b2f6b" /><stop offset=".6" stopColor="#0d0f33" /><stop offset="1" stopColor="#060718" /></radialGradient>
        <linearGradient id={`${id}-p`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#b388ff" /><stop offset="1" stopColor="#5b21b6" /></linearGradient>
        <linearGradient id={`${id}-b`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c084fc" /><stop offset="1" stopColor="#8b5cf6" /></linearGradient>
      </defs>
      <path d="M36 220c0-34 22-54 54-54s54 20 54 54z" fill={g('w')} />
      <path d="M70 160h40v10c0 7-40 7-40 0z" fill={g('p')} />
      <circle cx="116" cy="198" r="13" fill="#3b1a78" /><path d="M111 204v-12h7a3.500 3.500 0 0 1 0 7h-4l6 5" fill="none" stroke="#e9d5ff" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M30 104C28 24 152 24 150 104" fill="none" stroke={g('p')} strokeWidth="11" />
      <rect x="28" y="46" width="124" height="118" rx="56" fill={g('w')} />
      <rect x="16" y="84" width="26" height="50" rx="13" fill={g('p')} /><rect x="138" y="84" width="26" height="50" rx="13" fill={g('p')} />
      <rect x="44" y="72" width="92" height="74" rx="32" fill={g('f')} />
      <path d="M56 90c5-9 14-12 26-12" fill="none" stroke="#fff" strokeOpacity=".28" strokeWidth="4" strokeLinecap="round" />
      <g fill="none" stroke="#5cc8ff" strokeWidth="5.500" strokeLinecap="round"><g className="ph-eyes"><path d="M61 108q8-11 16 0" /><path d="M103 108q8-11 16 0" /></g><path d="M81 122q9 8 18 0" strokeWidth="4.500" /></g>
      {bubble && <g className="ph-bubble"><path d="M152 4h34a20 20 0 0 1 0 42h-18l-16 13 3-14a20 20 0 0 1-3-41z" fill={g('b')} /><g transform="translate(156 12)" color="#fff">{bubble}</g></g>}
    </svg>
  );
}

const Typing = <g fill="#fff" className="ph-typing"><circle cx="2" cy="13" r="3.500" /><circle cx="13" cy="13" r="3.500" /><circle cx="24" cy="13" r="3.500" /></g>;

export default function PhoneHome() {
  const [at, setAt] = useState(0);
  const rail = useRef<HTMLDivElement>(null);
  const show = (i: number) => rail.current?.scrollTo({ left: i * rail.current.clientWidth, behavior: 'smooth' });

  return (
    <div className="ph">
      <div className="ph-stage" role="img" aria-label="The RUNVAX overview with sample numbers: new leads, appointments, opportunities and conversions going up">
        <div className="ph-app" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <aside><p><img src="/logo-icon.webp" alt="" width={15} height={15} />RUNVAX</p>{MENU.map(([label, Icon], i) => <span key={label} data-on={i === 0 || undefined}><Icon size={9} />{label}</span>)}</aside>
          <div>
            <div className="ph-top"><i><Building2 size={10} /></i><b>Havenstone Properties</b><ChevronDown size={9} /><Bell size={11} /><em>H</em></div>
            <h3>AI Workforce Overview <small>Sample data</small></h3>
            <div className="ph-nums">{NUMBERS.map(([label, n, up]) => <p key={label}><small>{label}</small><b>{n}</b><u>↑{up}%</u></p>)}</div>
            <svg viewBox="0 0 326 96" className="ph-chart">
              <defs><linearGradient id="ph-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a855f7" stopOpacity=".5" /><stop offset="1" stopColor="#a855f7" stopOpacity="0" /></linearGradient></defs>
              <path d={`${LINE}V96H2z`} fill="url(#ph-fill)" className="ph-area" /><path d={LINE} pathLength={1} fill="none" stroke="#7e22ce" strokeWidth="2.200" className="ph-line" />
              {DOTS.map(([x, y]) => <circle key={x} cx={x} cy={y} r="2.800" fill="#fff" stroke="#7e22ce" strokeWidth="1.600" />)}
            </svg>
          </div>
        </div>
      </div>

      <div className="ph-tabs">
        {AGENTS.map((a, i) => (
          <button key={a.id} type="button" aria-current={i === at || undefined} aria-label={`Show the ${a.name}`} onClick={() => show(i)}>
            <i>{a.icon ? <a.icon size={24} aria-hidden /> : <Robot id="ph-tab" />}</i><span>{a.tab[0]}<br />{a.tab[1]}</span>
          </button>
        ))}
        <Link href="/ai-agents" prefetch={false}><i><MoreHorizontal size={24} aria-hidden /></i><span>More<br />Agents</span></Link>
      </div>

      <div className="ph-rail" ref={rail} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {AGENTS.map((a) => (
          <article key={a.id}>
            <div><Robot id={`ph-${a.id}`} bubble={a.icon ? <a.icon size={26} /> : Typing} />
              <section><p>{a.name}</p><h3>{a.title}</h3><ul>{a.does.map((d) => <li key={d}><i><Check size={10} strokeWidth={4} aria-hidden /></i>{d}</li>)}</ul></section></div>
          </article>
        ))}
      </div>
      <div className="ph-dots" aria-hidden>{AGENTS.map((a, i) => <i key={a.id} data-on={i === at || undefined} />)}</div>
      <Link href="/ai-agents" prefetch={false} className="mk-btn mk-btn-primary ph-all">Explore All AI Employees <ArrowRight size={18} aria-hidden /></Link>
    </div>
  );
}
