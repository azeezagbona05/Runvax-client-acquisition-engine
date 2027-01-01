'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useApi, when } from '@/components/crm/api';
import { Err, Title, sourceLabel } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { money } from '@/components/crm/money';
import { useTerms } from '@/components/crm/Labels';
import { useOrg } from '@/context/OrgContext';
import { HomeSales } from '@/components/crm/sales/CustomerSales';
import { useSalesOn } from '@/components/crm/sales/Flag';
import FirstCustomer from '@/components/crm/FirstCustomer';
import type { Guide } from '@/lib/crm/core/firstCustomer';
import type { Terms } from '@/lib/crm/metrics/terms';

interface Metric { value: number; previous?: number }
export interface HomeData {
  range: { from: string; to: string }; scope: 'all' | 'mine';
  metrics: { enquiries: Metric; activeLeads: Metric; contacts: Metric; upcoming: Metric; appointments: Metric; converted: Metric };
  performance: { leadsPerDay: { date: string; count: number }[]; leadConversion: number | null; tasksDone: { done: number; due: number } };
  attention: { id: string; label: string; action: string; count: number; href: string; items: { id: string; title: string; detail: string; href: string }[] }[];
  activity: { id: string; kind: string; summary: string; at: string; contactId: string; contact: string }[];
  sources: { key: string; count: number }[];
  pipeline: { count: number; values: { currency: string; value: number }[] };
}
/** What the server already read for the first paint: the last 30 days, and the organization's own words. */
export interface HomeInitial { stamp: string; orgId: string; first: string; data: HomeData; terms: Terms; source: Record<string, string>; guide?: Guide }

const RANGES: [string, string][] = [['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['month', 'This month'], ['last_month', 'Last month']];
const ACTIVITY: Record<string, string> = { note: 'Note', call: 'Call', email: 'Email', chat: 'Conversation', appointment: 'Appointment', follow_up: 'Follow-up', automation: 'Email sent', reply: 'Reply', message: 'Message', optout: 'Message preference', task: 'Task', status_change: 'Status', merge: 'Records merged', system: 'Activity', enquiry: 'Enquiry' };
const greeting = (h: number) => (h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');

function Kpi({ label, m, href, hint, local }: { label: string; m: Metric; href: string; hint: string; local: boolean }) {
  const d = m.previous === undefined ? null : m.value - m.previous;
  return (
    <Link href={href} className="crm-kpi">
      <b>{local ? m.value.toLocaleString() : m.value}</b><span>{label}</span>
      <small>{d === null ? hint : d === 0 ? 'Same as the period before' : `${d > 0 ? '+' : ''}${d} on the period before`}</small>
    </Link>
  );
}

function Trend({ days }: { days: { date: string; count: number }[] }) {
  const total = days.reduce((n, x) => n + x.count, 0), max = Math.max(1, ...days.map((x) => x.count)), w = 100 / Math.max(1, days.length);
  if (total === 0) return <p className="acq-sub">No new enquiries in this period.</p>;
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="acq-sub" style={{ fontSize: 13 }}>New enquiries per day</figcaption>
      <svg role="img" aria-label={`${total} new enquiries, busiest day ${max}`} viewBox="0 0 100 30" preserveAspectRatio="none" style={{ width: '100%', height: 64 }}>
        {days.map((x, i) => <rect key={x.date} x={i * w + w * 0.15} width={w * 0.7} y={30 - (x.count / max) * 28} height={(x.count / max) * 28} fill="var(--brand)"><title>{`${x.date}: ${x.count}`}</title></rect>)}
      </svg>
    </figure>
  );
}

export default function HomeView({ initial }: { initial?: HomeInitial }) {
  const [range, setRange] = useState('30d');
  const salesOn = useSalesOn();
  const { data: session } = useSession();
  const { active } = useOrg();
  const loadedTerms = useTerms();
  // After an organization switch the server's copy belongs to the previous one, so it is ignored.
  const server = initial && (!active || active.id === initial.orgId) ? initial : undefined;
  const { data: d, error } = useApi<HomeData>(`/api/crm-core/overview?preset=${range}`, server && range === '30d' ? { data: server.data, stamp: server.stamp } : undefined);
  const T = server?.terms ?? loadedTerms;
  const names = server?.source;
  const first = server?.first || session?.user?.name?.split(' ')[0];
  // Clock, date and number formats differ between server and browser, so they are filled in once the browser has the page.
  const [local, setLocal] = useState(false);
  useEffect(() => setLocal(true), []);
  const waiting = d?.attention.reduce((n, a) => n + a.count, 0) ?? 0;
  const top = Math.max(1, ...(d?.sources.map((s) => s.count) ?? []));
  const sub = !d ? 'Loading your customers…'
    : `${d.metrics.enquiries.value} new ${d.metrics.enquiries.value === 1 ? 'enquiry' : 'enquiries'} in this period. ${waiting ? `${waiting} ${waiting === 1 ? 'thing needs' : 'things need'} your attention.` : 'Nothing is waiting on you.'}`;
  return (
    <>
      <Title title={`${local ? greeting(new Date().getHours()) : 'Welcome'}${first ? `, ${first}` : ''}`} sub={sub} right={
        <select className="acq-input" aria-label="Date range" value={range} onChange={(e) => setRange(e.target.value)} style={{ width: 'auto' }}>{RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>} />
      <Err msg={error} />
      <FirstCustomer initial={server?.guide ? { data: server.guide, stamp: `${server.stamp}:guide` } : undefined} />
      {!d && !error && <Skeleton h={160} />}
      {d && (
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="crm-kpis">
            <Kpi label="New enquiries" m={d.metrics.enquiries} href="/crm/leads" hint="" local={local} />
            <Kpi label="Active leads" m={d.metrics.activeLeads} href="/crm/leads?status=open" hint="Open right now" local={local} />
            <Kpi label="Contacts" m={d.metrics.contacts} href="/crm/contacts" hint="Everyone you know" local={local} />
            <Kpi label={`Upcoming ${T.appointments.toLowerCase()}`} m={d.metrics.upcoming} href="/crm/appointments" hint="From now on" local={local} />
            <Kpi label={`${T.appointments} booked`} m={d.metrics.appointments} href="/crm/appointments" hint="" local={local} />
            <Kpi label={`New ${T.customers.toLowerCase()}`} m={d.metrics.converted} href="/crm/contacts?view=customers" hint="" local={local} />
          </div>
          <div className="crm-cols">
            <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
              <Card title="Needs your attention">
                {d.attention.length === 0 ? <EmptyState title="You are all caught up" body="New enquiries, appointment requests and overdue tasks appear here." /> : d.attention.map((a) => (
                  <section key={a.id}>
                    <div className="crm-head"><span>{a.label} ({a.count})</span>{a.count > a.items.length && <Link href={a.href} style={{ textDecoration: 'underline', fontWeight: 600 }}>See all</Link>}</div>
                    <ul className="crm-list">{a.items.map((i) => (
                      <li key={i.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{i.title}</div><div className="acq-sub" style={{ fontSize: 13 }}>{i.detail}</div></div><Link className="acq-btn acq-btn-sm" href={i.href}>{a.action}</Link></li>))}</ul>
                  </section>))}
              </Card>
              <Card title="Recent activity">
                {d.activity.length === 0 ? <EmptyState title="Nothing has happened yet" body="Enquiries, conversations, appointments and emails show up here as they happen." /> : (
                  <ul className="crm-list crm-feed">{d.activity.map((x) => (
                    <li key={x.id} className="crm-row"><div className="grow"><div><Link href={`/crm/contacts/${x.contactId}`} style={{ fontWeight: 600 }}>{x.contact}</Link> <span className="acq-sub">{x.summary}</span></div><div className="acq-faint" style={{ fontSize: 12.5 }}>{ACTIVITY[x.kind] ?? x.kind}{local ? ` · ${when(x.at)}` : ''}</div></div></li>))}</ul>
                )}
              </Card>
            </div>
            <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
            {salesOn && <HomeSales />}
            <Card title="How you are doing">
              <Trend days={d.performance.leadsPerDay} />
              <ul className="crm-list" style={{ marginTop: 10 }}>
                <li className="crm-row"><div className="grow">Enquiries that became customers</div><b>{d.performance.leadConversion === null ? 'No data' : `${d.performance.leadConversion}%`}</b></li>
                <li className="crm-row"><div className="grow">Tasks done, of those due</div><b>{d.performance.tasksDone.due === 0 ? 'None due' : `${d.performance.tasksDone.done} of ${d.performance.tasksDone.due}`}</b></li>
              </ul>
              <p style={{ marginTop: 10, fontSize: 13 }}><Link href="/crm/pipeline" style={{ textDecoration: 'underline', fontWeight: 600 }}>{d.pipeline.count === 0 ? 'No open opportunities yet' : `${d.pipeline.count} open ${d.pipeline.count === 1 ? 'opportunity' : 'opportunities'}: ${d.pipeline.values.map((v) => (local ? money(v.value, v.currency) : `${v.currency} ${v.value}`)).join(' and ')}`}</Link></p>
              <p style={{ marginTop: 10, fontSize: 13 }}><Link href="/crm/reports" style={{ textDecoration: 'underline' }}>Appointments, follow-ups and more in Reports</Link></p>
            </Card>
            <Card title="Where enquiries come from">
              {d.sources.length === 0 ? <p className="acq-sub">No enquiries in this period.</p> : (
                <ul className="crm-list">{d.sources.map((s) => (
                  <li key={s.key} style={{ padding: '7px 0' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}><span>{names?.[s.key] ?? sourceLabel(s.key)}</span><b>{s.count}</b></div>
                    <div aria-hidden style={{ height: 6, borderRadius: 999, background: 'var(--brand-faint)', marginTop: 4 }}><div style={{ height: 6, borderRadius: 999, background: 'var(--brand)', width: `${(s.count / top) * 100}%` }} /></div>
                  </li>))}</ul>
              )}
            </Card>
            </div>
          </div>
          {d.scope === 'mine' && <p className="acq-faint" style={{ fontSize: 12.5 }}>You see the customers assigned to you or to nobody. Appointments cover the whole organization.</p>}
        </div>
      )}
    </>
  );
}
