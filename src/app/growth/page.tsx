'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import TrendChart from '@/components/growth/TrendChart';
import { CHANNEL_LABELS } from '@/lib/growth/sources';
import type { GrowthOverview, Section } from '@/lib/growth/metrics';

const num = (n: number) => n.toLocaleString('en-US');
const rate = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '–');

function Change({ now, before, lowerIsBetter }: { now: number; before: number | null | undefined; lowerIsBetter?: boolean }) {
  if (before === null || before === undefined) return <>No earlier period to compare</>;
  if (!before) return <>Previous period: 0</>;
  const pct = ((now - before) / before) * 100;
  if (Math.abs(pct) < 0.5) return <>No change on previous period</>;
  const good = lowerIsBetter ? pct < 0 : pct > 0;
  return <><span className={good ? 'gc-up' : 'gc-down'}>{pct > 0 ? '▲' : '▼'} {Math.abs(pct).toFixed(0)}%</span> vs previous period</>;
}

function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="gc-card">
      <div className="gc-label">{label}</div>
      <div className="gc-value">{value}</div>
      {note && <div className="gc-note">{note}</div>}
    </div>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: Array<Array<ReactNode>>; empty: string }) {
  if (!rows.length) return <p className="gc-muted">{empty}</p>;
  return (
    <div className="gc-scroll">
      <table className="gc-table">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Renders a section's data, or says plainly why there is none. */
function Data<T>({ of, name, children }: { of: Section<T>; name: string; children: (d: T) => ReactNode }) {
  if (of.status === 'ok') return <>{children(of.data)}</>;
  return (
    <div className="gc-notice">
      {of.status === 'error'
        ? <><b>{name} could not be loaded.</b> {of.message}</>
        : <><b>{name} is not connected.</b> Missing {of.missing.map((m) => <code key={m} style={{ marginRight: 4 }}>{m}</code>)}. <Link href="/growth/settings" className="gc-link">See how to connect it</Link>.</>}
    </div>
  );
}

export default function GrowthOverviewPage() {
  const [days, setDays] = useState(28);
  const [data, setData] = useState<GrowthOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (d: number) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/growth/overview?days=${d}`, { cache: 'no-store' });
      if (res.status === 401 || res.status === 403) { window.location.href = '/admin/login'; return; }
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      setData(await res.json() as GrowthOverview);
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(days); }, [days, load]);

  const t = data?.traffic.status === 'ok' ? data.traffic.data : null;
  const organicVisitors = t?.byChannel.find((c) => c.channel === 'organic')?.visitors ?? 0;

  return (
    <div className="gc-page">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'end' }}>
        <div>
          <h1 className="gc-h1">Growth Overview</h1>
          <p className="gc-muted">{data ? `${data.range.from} to ${data.range.to} (UTC), compared with the ${data.range.days} days before` : 'How RUNVAX is growing'}</p>
        </div>
        <div style={{ display: 'flex', gap: 6 }} role="group" aria-label="Date range">
          {[7, 28, 90].map((d) => <button key={d} type="button" className="gc-btn" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}
          <button type="button" className="gc-btn" onClick={() => void load(days)} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
        </div>
      </div>

      {error && <div className="gc-notice" style={{ marginTop: 20 }}>{error}</div>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 20 }}>Loading…</p>}

      {data && <>
        <h2 className="gc-h2">Search visibility</h2>
        <Data of={data.search} name="Google Search Console">{(s) => <>
          <div className="gc-grid">
            <Stat label="Impressions" value={num(s.current.impressions)} note={<Change now={s.current.impressions} before={s.previous.impressions} />} />
            <Stat label="Organic clicks" value={num(s.current.clicks)} note={<Change now={s.current.clicks} before={s.previous.clicks} />} />
            <Stat label="Average position" value={s.current.position === null ? '–' : s.current.position.toFixed(1)} note={s.current.position === null ? 'No impressions' : <Change now={s.current.position} before={s.previous.position} lowerIsBetter />} />
            <Stat label="Ranking keywords" value={num(s.rankingKeywords)} note={`Top 3: ${s.buckets.top3} · 4–10: ${s.buckets.top10} · 11–20: ${s.buckets.top20}`} />
            <Stat label="Non-branded clicks" value={num(s.nonBranded.clicks)} note={`Branded: ${num(s.branded.clicks)}`} />
          </div>
          <p className="gc-muted" style={{ marginTop: 8 }}>Search Console data for {s.from} to {s.to}; Google reports about two days late and hides very rare queries.</p>
          {s.daily.length > 1 && <>
            <div className="gc-card" style={{ marginTop: 12 }}><div className="gc-label" style={{ marginBottom: 8 }}>Impressions per day</div><TrendChart label="Search impressions per day" days={s.daily.map((d) => d.day)} series={[{ name: 'Impressions', color: '#7c3aed', values: s.daily.map((d) => d.impressions) }]} /></div>
            <div className="gc-card" style={{ marginTop: 12 }}><div className="gc-label" style={{ marginBottom: 8 }}>Clicks per day</div><TrendChart label="Search clicks per day" days={s.daily.map((d) => d.day)} series={[{ name: 'Clicks', color: '#7c3aed', values: s.daily.map((d) => d.clicks) }]} /></div>
          </>}
          <div className="gc-two" style={{ marginTop: 12 }}>
            <div className="gc-card"><div className="gc-label">Top queries</div><Table head={['Query', 'Impressions', 'Clicks', 'Position']} empty="No queries in this period." rows={s.topQueries.map((q) => [q.key, num(q.impressions), num(q.clicks), q.position.toFixed(1)])} /></div>
            <div className="gc-card"><div className="gc-label">Top pages in search</div><Table head={['Page', 'Impressions', 'Clicks', 'Position']} empty="No pages in this period." rows={s.topPages.map((p) => [p.key.replace(/^https?:\/\/[^/]+/, '') || '/', num(p.impressions), num(p.clicks), p.position.toFixed(1)])} /></div>
          </div>
        </>}</Data>

        <h2 className="gc-h2">Traffic to public pages</h2>
        <Data of={data.traffic} name="Visitor tracking">{(tr) => !tr.trackingSince ? (
          <div className="gc-notice"><b>No visits recorded yet.</b> Tracking starts counting once this version is live. Earlier traffic cannot be filled in.</div>
        ) : <>
          <div className="gc-grid">
            <Stat label="Visitors" value={num(tr.current.visitors)} note={<Change now={tr.current.visitors} before={tr.previous?.visitors} />} />
            <Stat label="Page views" value={num(tr.current.views)} note={<Change now={tr.current.views} before={tr.previous?.views} />} />
            {tr.byChannel.filter((c) => ['organic', 'direct', 'referral', 'social', 'ai'].includes(c.channel)).map((c) => <Stat key={c.channel} label={CHANNEL_LABELS[c.channel]} value={num(c.visitors)} />)}
          </div>
          <p className="gc-muted" style={{ marginTop: 8 }}>Signed-out visitors, counted once per day, since {tr.trackingSince.slice(0, 10)}. Bots, admins and Do Not Track browsers are left out. AI referrals are only the ones that identify themselves.</p>
          <div className="gc-card" style={{ marginTop: 12 }}><div className="gc-label" style={{ marginBottom: 8 }}>Visitors per day</div><TrendChart label="Visitors per day, all channels and organic search" days={tr.daily.map((d) => d.day)} series={[{ name: 'All visitors', color: '#7c3aed', values: tr.daily.map((d) => d.visitors) }, { name: 'Organic search', color: '#d97706', values: tr.daily.map((d) => d.organic) }]} /></div>
          <div className="gc-two" style={{ marginTop: 12 }}>
            <div className="gc-card"><div className="gc-label">Landing pages</div><Table head={['Page', 'Visitors', 'Signups', 'Rate']} empty="No landings yet." rows={tr.landingPages.map((p) => [p.path, num(p.visitors), p.signups, rate(p.signups, p.visitors)])} /></div>
            <div className="gc-card"><div className="gc-label">Most visited pages</div><Table head={['Page', 'Views', 'Visitors']} empty="No views yet." rows={tr.topPages.map((p) => [p.path, num(p.views), num(p.visitors)])} /></div>
          </div>
        </>}</Data>
        {data.analytics.status === 'ok' && (
          <div className="gc-card" style={{ marginTop: 12 }}><div className="gc-label">Google Analytics 4, by channel</div><Table head={['Channel', 'Sessions', 'Users']} empty="GA4 reported no sessions." rows={data.analytics.data.map((r) => [r.channel, num(r.sessions), num(r.users)])} /></div>
        )}

        <h2 className="gc-h2">Acquisition</h2>
        <Data of={data.acquisition} name="Account data">{(a) => (
          <div className="gc-grid">
            <Stat label="New registrations" value={num(a.signups)} note={<Change now={a.signups} before={a.previousSignups} />} />
            <Stat label="Verified" value={num(a.verified)} note={`${rate(a.verified, a.signups)} of new registrations`} />
            <Stat label="Activated" value={num(a.activated)} note="Ran a search or saved a prospect" />
            <Stat label="Trials started" value={num(a.trials)} />
            <Stat label="Trial to paid" value={rate(a.trialsNowPaying, a.trials)} note={`${a.trialsNowPaying} of these trials have paid`} />
            <Stat label="Organic conversion" value={rate(data.attribution.status === 'ok' ? data.attribution.data.byChannel.find((c) => c.channel === 'organic')?.firstTouch ?? 0 : 0, organicVisitors)} note="Organic signups ÷ organic visitors" />
          </div>
        )}</Data>

        <h2 className="gc-h2">Where signups come from</h2>
        <Data of={data.attribution} name="Attribution">{(at) => (
          <div className="gc-card">
            <Table head={['Channel', 'Signups (first visit)', 'Signups (last visit)', 'New paying customers']} empty="" rows={at.byChannel.map((c) => [CHANNEL_LABELS[c.channel], c.firstTouch, c.lastTouch, c.paying])} />
            {data.acquisition.status === 'ok' && <p className="gc-muted" style={{ marginTop: 10 }}>{Math.max(0, data.acquisition.data.signups - at.attributed)} of {data.acquisition.data.signups} new accounts have no recorded source (signed up before tracking, blocked it, or never loaded a page after signing up).</p>}
          </div>
        )}</Data>

        <h2 className="gc-h2">Revenue</h2>
        <Data of={data.acquisition} name="Payment data">{(a) => <>
          <div className="gc-grid">
            <Stat label="New paying customers" value={num(a.newPayingCustomers)} note="First successful payment in this period" />
            <Stat label="Successful payments" value={num(a.payments)} />
            <Stat label="Paying now" value={num(a.payingNow)} note="Paid account with time left" />
          </div>
          <p className="gc-muted" style={{ marginTop: 8 }}>Money received and revenue by channel are on <Link href="/growth/leads" className="gc-link">Leads &amp; Attribution</Link>. Cost per customer is on <Link href="/growth/campaigns" className="gc-link">Campaign Management</Link>, from the spend you enter.</p>
        </>}</Data>

        <h2 className="gc-h2">Growth activity</h2>
        <Data of={data.content} name="Blog content">{(c) => (
          <div className="gc-grid">
            <Stat label="Articles published" value={num(c.published)} />
            <Stat label="Articles updated" value={num(c.updated)} />
            <Stat label="Articles live" value={num(c.live)} />
          </div>
        )}</Data>
        <p className="gc-muted" style={{ marginTop: 8 }}>Not measured yet: indexed pages, indexing problems, keywords discovered, pages optimised and technical issues (Phase 2); backlinks, social posts and agent tasks (Phase 4). There is no demo request form on the site, so demo requests are not counted.</p>
      </>}
    </div>
  );
}
