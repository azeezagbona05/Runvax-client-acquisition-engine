'use client';

import { useState } from 'react';
import TrendChart from '@/components/growth/TrendChart';
import { Change, Data, RangePicker, Stat, Table, num, pct, useAdminData } from '@/components/growth/ui';
import type { Section } from '@/lib/growth/metrics';
import type { ga4Organic, organicTraffic, organicVsGoogle } from '@/lib/growth/organic';

type Traffic = Awaited<ReturnType<typeof organicTraffic>>;
type Google = Awaited<ReturnType<typeof organicVsGoogle>>;
type Ga4 = Awaited<ReturnType<typeof ga4Organic>>;
const rate = (part: number, whole: number) => (whole ? pct(part / whole) : '–');

export default function OrganicTrafficPage() {
  const [days, setDays] = useState(28);
  const { data, error, loading, reload } = useAdminData<{ traffic: Section<Traffic>; google: Section<Google>; ga4: Section<Ga4> }>(`/api/growth/traffic?days=${days}`);

  return (
    <div className="gc-page">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'end' }}>
        <div>
          <h1 className="gc-h1">Organic Traffic</h1>
          <p className="gc-muted">Visitors who arrive from search engines and AI assistants, where they land, and how many become accounts and customers.</p>
        </div>
        <RangePicker days={days} set={setDays} loading={loading} reload={() => void reload()} />
      </div>
      {error && <div className="gc-notice" style={{ marginTop: 20 }}>{error}</div>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 20 }}>Loading…</p>}

      {data && <Data of={data.traffic} name="Visitor tracking">{(t) => !t.trackingSince ? (
        <div className="gc-notice" style={{ marginTop: 20 }}><b>No visits recorded yet.</b> Counting starts once tracking is live. Earlier traffic cannot be filled in.</div>
      ) : <>
        <div className="gc-grid" style={{ marginTop: 20 }}>
          <Stat label="Organic visitors" value={num(t.organic.current.visitors)} note={<Change now={t.organic.current.visitors} before={t.organic.previous?.visitors} />} />
          <Stat label="Organic page views" value={num(t.organic.current.views)} note={<Change now={t.organic.current.views} before={t.organic.previous?.views} />} />
          <Stat label="Share of all visitors" value={t.share === null ? '–' : pct(t.share)} note={t.previousShare === null ? 'No earlier period to compare' : `Previous period: ${pct(t.previousShare)}`} />
          <Stat label="From AI assistants" value={num(t.ai.current.visitors)} note={<Change now={t.ai.current.visitors} before={t.ai.previous?.visitors} />} />
        </div>
        <p className="gc-muted" style={{ marginTop: 8 }}>Our own count, since {t.trackingSince.slice(0, 10)}: signed-out visitors, once per day. Bots, admins and Do Not Track browsers are left out, so it is lower than Search Console. AI assistants are only counted when they identify themselves; many visits from them look like direct traffic.</p>

        <div className="gc-card" style={{ marginTop: 12 }}>
          <div className="gc-label" style={{ marginBottom: 8 }}>Visitors per day</div>
          <TrendChart label="Organic search and AI assistant visitors per day" days={t.daily.map((d) => d.day)} series={[{ name: 'Organic search', color: '#7c3aed', values: t.daily.map((d) => d.organic) }, { name: 'AI assistants', color: '#d97706', values: t.daily.map((d) => d.ai) }]} />
        </div>

        <h2 className="gc-h2">From visit to customer</h2>
        <div className="gc-grid">
          <Stat label="Organic visitors" value={num(t.funnel.visitors)} />
          <Stat label="New accounts" value={num(t.funnel.signups)} note={`${rate(t.funnel.signups, t.funnel.visitors)} of visitors · first visit was organic`} />
          <Stat label="Verified email" value={num(t.funnel.verified)} note={`${rate(t.funnel.verified, t.funnel.signups)} of new accounts`} />
          <Stat label="Have paid" value={num(t.funnel.paying)} note={`${rate(t.funnel.paying, t.funnel.signups)} of new accounts, to date`} />
          <Stat label="Accounts from AI assistants" value={num(t.funnel.aiSignups)} />
        </div>
        <p className="gc-muted" style={{ marginTop: 8 }}>Accounts are credited to the channel of the person’s first visit (90-day cookie). Someone who blocks the cookie, or signed up before tracking, has no source. Paid means a successful payment at any time since, so recent accounts will rise.</p>

        <h2 className="gc-h2">Search engines and assistants</h2>
        <div className="gc-two">
          <div className="gc-card"><div className="gc-label">Search engines (landing visits)</div><Table head={['Engine', 'Visitors']} empty="No organic visits in this period." rows={t.engines.map((e) => [e.name, num(e.visitors)])} /></div>
          <div className="gc-card"><div className="gc-label">AI assistants (landing visits)</div><Table head={['Assistant', 'Visitors']} empty="No visits from AI assistants in this period." rows={t.assistants.map((e) => [e.name, num(e.visitors)])} /></div>
        </div>

        <h2 className="gc-h2">Where organic visitors land</h2>
        <div className="gc-card"><div className="gc-label">By kind of page (organic search)</div><Table head={['Page kind', 'Visitors', 'Share']} empty="No landings yet." rows={t.pageTypes.map((p) => [p.type, num(p.visitors), rate(p.visitors, t.pageTypes.reduce((a, x) => a + x.visitors, 0))])} /></div>
        <div className="gc-card" style={{ marginTop: 12 }}>
          <div className="gc-label">Top landing pages</div>
          <Table head={['Page', 'Organic', 'AI assistants', 'Accounts (organic)', 'Rate']} empty="No landings yet." rows={t.landing.map((l) => [l.path, num(l.organic), num(l.ai), l.signups, rate(l.signups, l.organic)])} />
        </div>
      </>}</Data>}

      {data && <>
        <h2 className="gc-h2">Cross-checks with Google</h2>
        <div className="gc-two">
          <div className="gc-card">
            <div className="gc-label">Search Console clicks vs our own count</div>
            <Data of={data.google} name="Google Search Console">{(g) => <>
              <p style={{ marginTop: 6 }}><b>{num(g.googleClicks)}</b> clicks from Google search<br /><b>{num(g.ourVisitors)}</b> organic visitors counted by RUNVAX ({g.from} to {g.to})</p>
              <p className="gc-muted" style={{ marginTop: 6 }}>{g.googleClicks ? `We count ${rate(g.ourVisitors, g.googleClicks)} of what Google reports.` : 'Google reported no clicks.'} Some gap is normal: a visitor who clicks twice in a day is one visitor here, and bots, Do Not Track and signed-in visits are excluded. A very low ratio suggests tracking is being blocked or is not on every page.</p>
            </>}</Data>
          </div>
          <div className="gc-card">
            <div className="gc-label">Google Analytics 4, organic search</div>
            <Data of={data.ga4} name="Google Analytics 4">{(g) => (
              <p style={{ marginTop: 6 }}><b>{num(g.sessions)}</b> sessions from organic search ({rate(g.sessions, g.total)} of {num(g.total)}) by <b>{num(g.users)}</b> users.</p>
            )}</Data>
          </div>
        </div>
      </>}
    </div>
  );
}
