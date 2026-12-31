'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { JobHealth } from '@/lib/jobWatch';
import JobsPanel from './JobsPanel';

type Counts = Record<string, number>;
interface Overview {
  jobs: JobHealth[] | null;
  windowDays: number; generatedAt: string;
  business: { users: { total: number; new: number; suspended: number; verified: number; free: number; paid: number; byPlan: Counts }; organizations: { total: number; new: number; byStatus: Counts }; signupsPerDay: { date: string; count: number }[] };
  ai: { agents: { total: number; byStatus: Counts; byKind: Counts }; chats: number; leads: number; appointments: number };
  channels: { telegram: Counts; whatsappConnections: Counts; whatsappNumbers: number; whatsappDeployments: Counts; messages: { whatsappByDirection: Counts; telegramUpdates: number } };
  finance: { revenueByCurrency: { currency: string; amountMinor: number; payments: number }[]; failedPayments: number; trialsStarted: number; refundsPendingReview: number };
  attention: { openTickets: number; refundsPendingReview: number; suspendedUsers: number; suspendedOrgs: number; webhooksUnhealthy: number; failedPayments: number };
  developer: { apiKeysActive: number; apiKeysRevoked: number };
  notTracked: string[];
}

const sum = (c: Counts) => Object.values(c).reduce((a, b) => a + b, 0);
const money = (minor: number, cur: string) => (cur === 'unrecorded' ? `${(minor / 100).toLocaleString()} (currency not recorded)` : new Intl.NumberFormat('en', { style: 'currency', currency: cur }).format(minor / 100));

function Stat({ label, value, sub, tone = 'text-white', href }: { label: string; value: string | number; sub?: string; tone?: string; href?: string }) {
  const inner = (<>
    <p className={`text-2xl font-black ${tone}`}>{value}</p>
    <p className="text-[11px] text-gray-500 uppercase tracking-wide mt-1">{label}</p>
    {sub && <p className="text-[11px] text-gray-500 mt-0.5">{sub}</p>}
  </>);
  const cls = 'bg-gray-900 border border-white/10 rounded-xl p-4 block';
  return href ? <a href={href} className={`${cls} hover:border-purple-500/40 transition-colors`}>{inner}</a> : <div className={cls}>{inner}</div>;
}
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (<section><h2 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-2">{title}</h2>{children}</section>);
const breakdown = (c: Counts) => Object.entries(c).map(([k, v]) => `${v} ${k}`).join(' · ') || undefined;

/** Platform-wide Overview section. Every figure comes from a real table; anything not tracked is listed at the bottom. */
export default function PlatformOverview() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true; setD(null); setErr('');
    fetch(`/api/admin/overview?days=${days}`).then(async (r) => { if (!r.ok) throw new Error('Could not load platform overview'); return r.json(); }).then((j) => { if (live) setD(j); }).catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [days]);

  const max = Math.max(1, ...(d?.business.signupsPerDay.map((s) => s.count) ?? [1]));
  return (
    <div className="space-y-6" aria-label="Platform overview">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-black text-white">Platform overview</h2>
        <div className="flex gap-1" role="group" aria-label="Date range">
          {[7, 30, 90].map((n) => (<button key={n} type="button" onClick={() => setDays(n)} aria-pressed={days === n} className={`px-3 py-1 rounded-lg text-xs font-bold ${days === n ? 'bg-purple-600 text-white' : 'bg-gray-800 text-gray-400 hover:text-white'}`}>{n}d</button>))}
        </div>
      </div>
      {err && <p className="text-sm text-red-400">{err}</p>}
      {!d && !err && <div className="py-8 flex justify-center"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>}
      {d && (<>
        <Section title="Background jobs"><JobsPanel jobs={d.jobs} now={d.generatedAt} /></Section>
        <Section title="Needs attention">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Stat label="Open tickets" value={d.attention.openTickets} tone={d.attention.openTickets ? 'text-yellow-400' : 'text-white'} href="#support" />
            <Stat label="Refunds to review" value={d.attention.refundsPendingReview} tone={d.attention.refundsPendingReview ? 'text-yellow-400' : 'text-white'} href="#payments" />
            <Stat label={`Failed payments (${d.windowDays}d)`} value={d.attention.failedPayments} tone={d.attention.failedPayments ? 'text-red-400' : 'text-white'} href="#payments" />
            <Stat label="Suspended orgs" value={d.attention.suspendedOrgs} href="#organizations" />
            <Stat label="Unhealthy webhooks" value={d.attention.webhooksUnhealthy} tone={d.attention.webhooksUnhealthy ? 'text-red-400' : 'text-white'} />
          </div>
        </Section>
        <Section title="Customers">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Users" value={d.business.users.total} sub={`+${d.business.users.new} in ${d.windowDays}d`} href="#users" />
            <Stat label="Paid / free" value={`${d.business.users.paid} / ${d.business.users.free}`} sub={breakdown(d.business.users.byPlan)} href="#users" />
            <Stat label="Organizations" value={d.business.organizations.total} sub={`+${d.business.organizations.new} in ${d.windowDays}d · ${breakdown(d.business.organizations.byStatus) ?? ''}`} href="#organizations" />
            <Stat label="Suspended users" value={d.business.users.suspended} href="#users" />
          </div>
          <div className="bg-gray-900 border border-white/10 rounded-xl p-4 mt-3">
            <p className="text-[11px] text-gray-500 uppercase tracking-wide mb-2">New sign-ups per day</p>
            <div className="flex items-end gap-px h-16" role="img" aria-label={`Sign-ups per day for the last ${d.windowDays} days`}>
              {d.business.signupsPerDay.map((s) => (<div key={s.date} title={`${s.date}: ${s.count}`} className="flex-1 bg-purple-500/70 rounded-t-sm min-h-[2px]" style={{ height: `${Math.max(3, (s.count / max) * 100)}%`, opacity: s.count ? 1 : 0.25 }} />))}
            </div>
          </div>
        </Section>
        <Section title="AI agents and activity">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Stat label="AI agents" value={d.ai.agents.total} sub={breakdown(d.ai.agents.byStatus)} />
            <Stat label="By type" value={Object.keys(d.ai.agents.byKind).length} sub={breakdown(d.ai.agents.byKind)} />
            <Stat label={`Chats started (${d.windowDays}d)`} value={d.ai.chats} />
            <Stat label={`Leads created (${d.windowDays}d)`} value={d.ai.leads} />
            <Stat label={`Appointments (${d.windowDays}d)`} value={d.ai.appointments} />
          </div>
        </Section>
        <Section title="Agent Connect">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Telegram bots" value={sum(d.channels.telegram)} sub={breakdown(d.channels.telegram)} />
            <Stat label="WhatsApp accounts" value={sum(d.channels.whatsappConnections)} sub={breakdown(d.channels.whatsappConnections)} />
            <Stat label="WhatsApp numbers" value={d.channels.whatsappNumbers} sub={breakdown(d.channels.whatsappDeployments)} />
            <Stat label={`Messages (${d.windowDays}d)`} value={sum(d.channels.messages.whatsappByDirection) + d.channels.messages.telegramUpdates} sub={`WhatsApp ${sum(d.channels.messages.whatsappByDirection)} · Telegram updates ${d.channels.messages.telegramUpdates}`} />
          </div>
        </Section>
        <Section title="Revenue (successful, paid payments)">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {d.finance.revenueByCurrency.length === 0 && <Stat label={`Revenue (${d.windowDays}d)`} value="None" />}
            {d.finance.revenueByCurrency.map((r) => (<Stat key={r.currency} label={`Revenue ${r.currency.toUpperCase()}`} value={money(r.amountMinor, r.currency)} sub={`${r.payments} payments`} href="#revenue" />))}
            <Stat label="Trials started" value={d.finance.trialsStarted} />
          </div>
          <p className="text-[11px] text-gray-500 mt-2">Currencies are shown separately and are never added together.</p>
        </Section>
        <Section title="Not tracked yet">
          <ul className="text-xs text-gray-500 list-disc pl-5 space-y-0.5">{d.notTracked.map((t) => <li key={t}>{t}</li>)}</ul>
        </Section>
      </>)}
    </div>
  );
}
