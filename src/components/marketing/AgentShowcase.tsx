'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarCheck, Eye, Radar, Reply, ShoppingBag, UserCheck, type LucideIcon } from 'lucide-react';
import { SIGNUP } from './content';

/** `demo` is an illustrative exchange or activity log, labelled as an example on screen. */
interface Agent { id: string; name: string; icon: LucideIcon; problem: string; how: string[]; value: string; demo: Array<{ who: 'them' | 'agent' | 'event'; text: string }>; href?: string }

const AGENTS: Agent[] = [
  {
    id: 'receptionist', name: 'AI Receptionist', icon: CalendarCheck, href: '/ai-receptionist',
    problem: 'Enquiries arrive after hours and go cold before anyone replies.',
    how: ['You give it your website, documents and FAQs', 'It answers on your website or Telegram', 'It takes details, books a time or hands over to you'],
    value: 'Every visitor gets an answer, and you wake up to names and numbers instead of missed chances.',
    demo: [
      { who: 'them', text: 'Do you do teeth whitening? Can I come on Friday?' },
      { who: 'agent', text: 'Yes, a session takes about 60 minutes. I have 10:00 or 14:30 on Friday. Which suits you?' },
      { who: 'them', text: '10:00 please. I’m Ada.' },
      { who: 'event', text: 'Appointment booked · Lead saved to CRM · You are notified' },
    ],
  },
  {
    id: 'sales', name: 'AI Sales Agent', icon: ShoppingBag,
    problem: 'Visitors are interested but unsure which offer fits, so they leave.',
    how: ['It asks what they are trying to do', 'It recommends from the offers you described', 'It handles objections from your facts, never invented ones'],
    value: 'People get guided towards a decision while their interest is still fresh.',
    demo: [
      { who: 'them', text: 'We are a team of 12. Which plan do we need?' },
      { who: 'agent', text: 'What do you use today, and do you need payroll as well as HR records?' },
      { who: 'them', text: 'Spreadsheets. Yes, both.' },
      { who: 'agent', text: 'Then the Team package covers it. Shall I arrange a short demo?' },
    ],
  },
  {
    id: 'qualify', name: 'Lead Qualification Agent', icon: UserCheck,
    problem: 'Your team spends hours on enquiries that were never going to buy.',
    how: ['You write the questions that matter', 'It asks them one at a time, conversationally', 'The answers are saved on the lead, and sent to other tools if you connect one'],
    value: 'Your people start each call already knowing who they are talking to.',
    demo: [
      { who: 'agent', text: 'Which city is the property in, and when do you hope to move?' },
      { who: 'them', text: 'Abuja, within two months.' },
      { who: 'agent', text: 'And the budget range you have in mind?' },
      { who: 'event', text: 'Qualified · Timeline and budget saved on the lead' },
    ],
  },
  {
    id: 'followup', name: 'Follow-up & Reply Agents', icon: Reply, href: '/ai-lead-follow-up',
    problem: 'Most leads are lost because nobody sends the second message.',
    how: ['Follow-ups go out on the schedule you approve', 'They stop when someone replies, opts out or books', 'Replies are read, sorted by intent and answered with a suggestion'],
    value: 'Warm replies reach you quickly and quiet leads are not forgotten.',
    demo: [
      { who: 'event', text: 'Day 1 · Introduction sent' },
      { who: 'event', text: 'Day 3 · No reply, follow-up sent' },
      { who: 'them', text: 'This looks useful. Can we talk next week?' },
      { who: 'event', text: 'Meeting request · Follow-ups stopped · Free times suggested' },
    ],
  },
  {
    id: 'visibility', name: 'Visibility Agent', icon: Eye, href: '/visibility-agent',
    problem: 'Your website says little, so search engines and AI assistants overlook you.',
    how: ['It reviews your website and lists what to fix', 'It drafts articles about your business on a schedule', 'You approve, and it publishes where you choose'],
    value: 'A steady stream of accurate, useful pages without hiring a content team.',
    demo: [
      { who: 'event', text: 'Website review ready' },
      { who: 'agent', text: 'Your services page does not say which areas you cover. Add them, and answer the three questions customers ask most.' },
      { who: 'event', text: 'Draft waiting: “How often should you book a check-up?”' },
      { who: 'event', text: 'Approved · Published to WordPress' },
    ],
  },
  {
    id: 'prospecting', name: 'Prospecting Agent', icon: Radar, href: '/ai-lead-generation',
    problem: 'Hours disappear into maps, directories and guesswork.',
    how: ['Choose an industry and a location', 'It returns real businesses and flags visible gaps', 'It drafts a first message for each one you pick'],
    value: 'You spend your time talking to prospects, not looking for them.',
    demo: [
      { who: 'them', text: 'Dental clinics in Lekki' },
      { who: 'event', text: 'Businesses found with rating, website and phone' },
      { who: 'agent', text: 'Flagged the ones with no website. Want a first message drafted for them?' },
    ],
  },
];

export default function AgentShowcase() {
  const [id, setId] = useState(AGENTS[0].id);

  const onKey = (e: React.KeyboardEvent) => {
    const step = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = AGENTS[(AGENTS.findIndex((a) => a.id === id) + step + AGENTS.length) % AGENTS.length];
    setId(next.id);
    document.getElementById(`mk-tab-${next.id}`)?.focus();
  };

  return (
    <div className="mk-agents">
      <div className="mk-agent-tabs" role="tablist" aria-label="AI agents" onKeyDown={onKey}>
        {AGENTS.map((a) => (
          <button key={a.id} id={`mk-tab-${a.id}`} type="button" role="tab" aria-selected={a.id === id} aria-controls={`mk-panel-${a.id}`} tabIndex={a.id === id ? 0 : -1} onClick={() => setId(a.id)}>
            <a.icon size={17} aria-hidden /> {a.name}
          </button>
        ))}
      </div>

      {/* Every panel is in the HTML; only the chosen one is shown. */}
      {AGENTS.map((a) => (
        <div key={a.id} id={`mk-panel-${a.id}`} role="tabpanel" aria-labelledby={`mk-tab-${a.id}`} hidden={a.id !== id} className="mk-agent-panel" data-spot>
          <div>
            <h3>{a.name}</h3>
            <p className="mk-label">The problem</p>
            <p>{a.problem}</p>
            <p className="mk-label">How it works</p>
            <ol>{a.how.map((h) => <li key={h}>{h}</li>)}</ol>
            <p className="mk-label">What you get</p>
            <p>{a.value}</p>
            <div className="mk-row">
              <Link href={SIGNUP} className="mk-btn mk-btn-primary">Try it free <ArrowRight size={16} aria-hidden /></Link>
              {a.href && <Link href={a.href} prefetch={false} className="mk-link">Read more <ArrowRight size={14} aria-hidden /></Link>}
            </div>
          </div>
          <div className="mk-demo">
            <p className="mk-demo-tag">Example</p>
            {a.demo.map((m, i) => <p key={i} data-who={m.who} style={{ animationDelay: `${i * 0.35}s` }}>{m.text}</p>)}
          </div>
        </div>
      ))}
    </div>
  );
}
