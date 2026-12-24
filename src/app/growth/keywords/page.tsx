'use client';

import { useState } from 'react';
import { Data, RangePicker, Stat, Table, num, pct, useAdminData } from '@/components/growth/ui';
import type { Section } from '@/lib/growth/metrics';
import type { keywordIntel } from '@/lib/growth/searchInsights';

type Intel = Awaited<ReturnType<typeof keywordIntel>>;
const STATUS = { ranking: 'Getting clicks', seen: 'Seen, no clicks', no_data: 'No searches seen' } as const;

export default function KeywordIntelligencePage() {
  const [days, setDays] = useState(90);
  const { data, error, loading, reload } = useAdminData<{ keywords: Section<Intel> }>(`/api/growth/keywords?days=${days}`);
  return (
    <div className="gc-page">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'end' }}>
        <div>
          <h1 className="gc-h1">Keyword Intelligence</h1>
          <p className="gc-muted">{data?.keywords.status === 'ok' ? `Real searches that showed RUNVAX, ${data.keywords.data.from} to ${data.keywords.data.to}` : 'Which searches RUNVAX shows up for, and where to gain most'}</p>
        </div>
        <RangePicker days={days} set={setDays} loading={loading} reload={() => void reload()} options={[28, 90]} />
      </div>
      {error && <div className="gc-notice" style={{ marginTop: 20 }}>{error}</div>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 20 }}>Loading…</p>}
      {data && <Data of={data.keywords} name="Google Search Console">{(k) => <>
        <div className="gc-notice" style={{ marginTop: 20 }}>This page uses only what Google Search Console reports. It shows no search volume or difficulty score: those come from a paid keyword provider, and none is connected. Impressions are the real measure of demand RUNVAX has been shown for.</div>
        <div className="gc-grid" style={{ marginTop: 12 }}>
          <Stat label="Queries seen" value={num(k.totalQueries)} note="Distinct searches that showed RUNVAX" />
          <Stat label="Planned keywords getting clicks" value={`${k.summary.ranking} / ${k.plannedCount}`} note="Each live post’s first tag is its keyword" />
          <Stat label="Seen, no clicks" value={num(k.summary.seen)} />
          <Stat label="Not seen at all" value={num(k.summary.noData)} />
        </div>

        <h2 className="gc-h2">Closest to page one</h2>
        <div className="gc-card">
          <p className="gc-muted" style={{ marginBottom: 8 }}>Positions 8–20 with real impressions. “Extra clicks” is a rough estimate of clicks gained if the page moved to about position 5. Improve the page that already ranks, add internal links to it, then recheck.</p>
          <Table head={['Query', 'Impressions', 'Clicks', 'Position', 'Extra clicks (est.)']} empty="No queries sit between positions 8 and 20 yet." rows={k.striking.map((q) => [q.key, num(q.impressions), num(q.clicks), q.position.toFixed(1), `~${num(Math.max(0, q.extraClicks))}`])} />
        </div>

        <h2 className="gc-h2">Seen on page one, rarely clicked</h2>
        <div className="gc-card">
          <p className="gc-muted" style={{ marginBottom: 8 }}>Click-through is under half of what that position usually earns. The title or description may not match what people want.</p>
          <Table head={['Query', 'Impressions', 'Clicks', 'CTR', 'Position']} empty="Nothing stands out." rows={k.lowCtr.map((q) => [q.key, num(q.impressions), num(q.clicks), pct(q.ctr), q.position.toFixed(1)])} />
        </div>

        <h2 className="gc-h2">Searches with no post written for them</h2>
        <div className="gc-card">
          <p className="gc-muted" style={{ marginBottom: 8 }}>Google showed RUNVAX for these, but no live post targets them. Candidates for new or expanded content.</p>
          <Table head={['Query', 'Impressions', 'Clicks', 'Position']} empty="Every query seen matches a planned keyword." rows={k.gaps.map((q) => [q.key, num(q.impressions), num(q.clicks), q.position.toFixed(1)])} />
        </div>

        <h2 className="gc-h2">Planned keywords</h2>
        <div className="gc-card">
          <Table head={['Keyword', 'Post', 'Status', 'Impressions', 'Clicks', 'Position']} empty="No posts have tags." rows={k.tracked.map((t) => [t.keyword, <a key={t.slug} className="gc-link" href={`/blog/${t.slug}`} target="_blank" rel="noreferrer">{t.title.length > 48 ? `${t.title.slice(0, 48)}…` : t.title}</a>, STATUS[t.status], num(t.impressions), num(t.clicks), t.position === null ? '–' : t.position.toFixed(1)])} />
          <p className="gc-muted" style={{ marginTop: 8 }}>A search counts for a keyword when it contains all of the keyword’s words. Showing the {k.tracked.length} with most impressions of {k.plannedCount}.</p>
        </div>
      </>}</Data>}
    </div>
  );
}
