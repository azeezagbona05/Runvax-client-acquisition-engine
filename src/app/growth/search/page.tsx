'use client';

import { useState } from 'react';
import TrendChart from '@/components/growth/TrendChart';
import { Change, Data, RangePicker, Stat, Table, num, pct, useAdminData } from '@/components/growth/ui';
import type { Section } from '@/lib/growth/metrics';
import type { searchPerformance } from '@/lib/growth/searchInsights';

type Perf = Awaited<ReturnType<typeof searchPerformance>>;
const DEVICE: Record<string, string> = { MOBILE: 'Mobile', DESKTOP: 'Desktop', TABLET: 'Tablet' };

export default function SearchPerformancePage() {
  const [days, setDays] = useState(28);
  const { data, error, loading, reload } = useAdminData<{ search: Section<Perf> }>(`/api/growth/search?days=${days}`);
  const gain = (m: { key: string; clicks: number; previousClicks: number; change: number }) => [m.key, num(m.previousClicks), num(m.clicks), `${m.change > 0 ? '+' : ''}${m.change}`];

  return (
    <div className="gc-page">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'end' }}>
        <div>
          <h1 className="gc-h1">Search Performance</h1>
          <p className="gc-muted">{data?.search.status === 'ok' ? `${data.search.data.from} to ${data.search.data.to}, compared with ${data.search.data.prevFrom} to ${data.search.data.prevTo}` : 'How RUNVAX appears in Google Search'}</p>
        </div>
        <RangePicker days={days} set={setDays} loading={loading} reload={() => void reload()} />
      </div>
      {error && <div className="gc-notice" style={{ marginTop: 20 }}>{error}</div>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 20 }}>Loading…</p>}
      {data && <Data of={data.search} name="Google Search Console">{(s) => <>
        <div className="gc-grid" style={{ marginTop: 20 }}>
          <Stat label="Clicks" value={num(s.current.clicks)} note={<Change now={s.current.clicks} before={s.previous.clicks} />} />
          <Stat label="Impressions" value={num(s.current.impressions)} note={<Change now={s.current.impressions} before={s.previous.impressions} />} />
          <Stat label="Click-through rate" value={pct(s.current.ctr)} note={<Change now={s.current.ctr} before={s.previous.ctr} />} />
          <Stat label="Average position" value={s.current.position === null ? '–' : s.current.position.toFixed(1)} note={s.current.position === null || s.previous.position === null ? 'No impressions' : <Change now={s.current.position} before={s.previous.position} lowerIsBetter />} />
        </div>
        <p className="gc-muted" style={{ marginTop: 8 }}>Google reports about two days late, hides very rare queries and rounds position. Averages are weighted by impressions.</p>

        {s.daily.length > 1 && <div className="gc-two" style={{ marginTop: 12 }}>
          <div className="gc-card"><div className="gc-label" style={{ marginBottom: 8 }}>Clicks per day</div><TrendChart label="Search clicks per day" days={s.daily.map((d) => d.day)} series={[{ name: 'Clicks', color: '#7c3aed', values: s.daily.map((d) => d.clicks) }]} /></div>
          <div className="gc-card"><div className="gc-label" style={{ marginBottom: 8 }}>Impressions per day</div><TrendChart label="Search impressions per day" days={s.daily.map((d) => d.day)} series={[{ name: 'Impressions', color: '#d97706', values: s.daily.map((d) => d.impressions) }]} /></div>
        </div>}

        <h2 className="gc-h2">What changed</h2>
        <div className="gc-two">
          <div className="gc-card"><div className="gc-label">Queries gaining clicks</div><Table head={['Query', 'Before', 'Now', 'Change']} empty="No query gained clicks." rows={s.queryMovers.gained.map(gain)} /></div>
          <div className="gc-card"><div className="gc-label">Queries losing clicks</div><Table head={['Query', 'Before', 'Now', 'Change']} empty="No query lost clicks." rows={s.queryMovers.lost.map(gain)} /></div>
          <div className="gc-card"><div className="gc-label">Pages gaining clicks</div><Table head={['Page', 'Before', 'Now', 'Change']} empty="No page gained clicks." rows={s.pageMovers.gained.map(gain)} /></div>
          <div className="gc-card"><div className="gc-label">Pages losing clicks</div><Table head={['Page', 'Before', 'Now', 'Change']} empty="No page lost clicks." rows={s.pageMovers.lost.map(gain)} /></div>
        </div>

        <h2 className="gc-h2">Where queries rank</h2>
        <div className="gc-grid">
          <Stat label="Positions 1–3" value={num(s.positionSpread.top3)} note="queries" />
          <Stat label="Positions 4–10" value={num(s.positionSpread.top10)} note="queries" />
          <Stat label="Positions 11–20" value={num(s.positionSpread.top20)} note="queries" />
          <Stat label="Beyond 20" value={num(s.positionSpread.beyond)} note="queries" />
        </div>

        <h2 className="gc-h2">Pages, devices and countries</h2>
        <div className="gc-card"><div className="gc-label">Top pages by clicks</div><Table head={['Page', 'Clicks', 'Impressions', 'Position']} empty="No pages in this period." rows={s.topPages.map((p) => [p.key, num(p.clicks), num(p.impressions), p.position.toFixed(1)])} /></div>
        <div className="gc-two" style={{ marginTop: 12 }}>
          <div className="gc-card"><div className="gc-label">Devices</div><Table head={['Device', 'Clicks', 'Impressions', 'CTR']} empty="No data." rows={s.devices.map((d) => [DEVICE[d.key] ?? d.key, num(d.clicks), num(d.impressions), pct(d.ctr)])} /></div>
          <div className="gc-card"><div className="gc-label">Countries (top 10 by impressions)</div><Table head={['Country', 'Clicks', 'Impressions', 'CTR']} empty="No data." rows={s.countries.map((c) => [c.key.toUpperCase(), num(c.clicks), num(c.impressions), pct(c.ctr)])} /></div>
        </div>
      </>}</Data>}
    </div>
  );
}
