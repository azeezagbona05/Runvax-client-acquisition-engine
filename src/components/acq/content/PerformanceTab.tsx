'use client';

import { useState } from 'react';
import { Card, EmptyState, Pill, Skeleton, fmtNum } from '../ui';
import { dayOf, useApi } from './shared';

interface Data {
  days: number; honesty: string;
  api: { requests: number; ok: number; failed: number; rateLimited: number; errorRate: number; avgMs: number | null };
  series: Array<{ day: string; requests: number; failed: number }>;
  publishing: { published: number; publishedInWindow: number; passedQualityInWindow: number; failed: number; byStatus: Record<string, number>; upcoming: Array<{ id: string; title: string; scheduledFor: string }>; perWeek: Array<{ week: string; published: number }> };
  reads: { total: number; unread: number; top: Array<{ slug: string; title: string; reads: number; lastReadAt: string | null }>; unreadList: Array<{ id: string; slug: string; title: string; publishedAt: string | null }> };
  keys: { active: number; list: Array<{ id: string; label: string; prefix: string; lastUsedAt: string | null; active: boolean; requests: number }> };
  webhooks: { delivered: number; pending: number; dead: number; active: number; paused: number; disabled: number };
  seo: { score: number | null; delta: number | null; history: Array<{ id: string; score: number; at: string }>; openIssues: Record<string, number> };
  keywords: { total: number; covered: number; gaps: number; unchecked: number };
  insights: Array<{ level: 'good' | 'info' | 'warn'; text: string }>;
}

const TONE = { good: 'acq-notice', info: 'acq-notice', warn: 'acq-warn' } as const;
const ICON = { good: '✓', info: 'ℹ', warn: '!' } as const;

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="acq-card acq-card-pad" style={{ minWidth: 150, flex: '1 1 150px' }}><div className="acq-faint" style={{ fontSize: 12.5 }}>{label}</div><div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.2 }}>{value}</div>{sub && <div className="acq-faint" style={{ fontSize: 12 }}>{sub}</div>}</div>;
}

/** Bars for requests per day; the failed part is drawn in red. Plain SVG, with a text table for screen readers. */
function Bars({ series }: { series: Data['series'] }) {
  const max = Math.max(1, ...series.map((s) => s.requests)); const W = 640, H = 120, gap = series.length > 40 ? 1 : 3; const bw = (W - gap * (series.length - 1)) / series.length;
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={`Requests per day, highest ${max}`} style={{ width: '100%', height: 'auto', maxHeight: 190 }}>
        {series.map((s, i) => { const h = Math.round((s.requests / max) * H); const hf = Math.round((s.failed / max) * H); const x = i * (bw + gap);
          return <g key={s.day}><title>{`${s.day}: ${s.requests} requests, ${s.failed} failed`}</title><rect x={x} y={H - h} width={bw} height={Math.max(h, s.requests ? 1 : 0)} rx={2} fill="#4f7cff" opacity={0.85} />{hf > 0 && <rect x={x} y={H - hf} width={bw} height={hf} rx={2} fill="#dc3d3d" />}</g>; })}
        <line x1={0} x2={W} y1={H + 0.5} y2={H + 0.5} stroke="currentColor" opacity={0.2} />
        <text x={0} y={H + 14} fontSize={10} fill="currentColor" opacity={0.6}>{series[0]?.day}</text><text x={W} y={H + 14} fontSize={10} fill="currentColor" opacity={0.6} textAnchor="end">{series[series.length - 1]?.day}</text>
      </svg>
      <table style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}><caption>Requests per day</caption><thead><tr><th>Day</th><th>Requests</th><th>Failed</th></tr></thead><tbody>{series.map((s) => <tr key={s.day}><td>{s.day}</td><td>{s.requests}</td><td>{s.failed}</td></tr>)}</tbody></table>
    </figure>
  );
}

export default function PerformanceTab() {
  const [days, setDays] = useState(30);
  const { data, error, reload } = useApi<Data>(`/api/client-acquisition/content/analytics?days=${days}`);
  if (error) return <Card><EmptyState title="Couldn’t load performance" body={error} action={<button type="button" className="acq-btn" onClick={() => void reload()}>Try again</button>} /></Card>;
  if (!data) return <Skeleton h={260} />;
  const s = data.seo; const nothing = data.api.requests === 0 && data.publishing.published === 0;
  return (
    <div className="acq-stack">
      <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
        <div className="acq-faint" style={{ fontSize: 13 }}>Last {data.days} days, from RUNVAX’s own records.</div>
        <div style={{ display: 'flex', gap: 6 }} role="group" aria-label="Period">{[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} className={`acq-tab ${days === d ? 'active' : ''}`} onClick={() => setDays(d)}>{d} days</button>)}</div>
      </div>

      {data.insights.length > 0 && <div className="acq-stack" style={{ gap: 8 }}>{data.insights.map((i, n) => <div key={n} className={TONE[i.level]} role={i.level === 'warn' ? 'alert' : 'status'}><b aria-hidden>{ICON[i.level]}</b> {i.text}</div>)}</div>}

      {nothing ? <Card><EmptyState title="Nothing to measure yet" body="Once an article is published and your website starts reading it with an API key, you will see how it is doing here." /></Card> : <>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Stat label="Published in this period" value={fmtNum(data.publishing.publishedInWindow)} sub={`${fmtNum(data.publishing.published)} live in total`} />
          <Stat label="Article reads by your website" value={fmtNum(data.reads.total)} sub={`${fmtNum(data.api.requests)} requests in all`} />
          <Stat label="Requests that failed" value={data.api.requests ? `${Math.round(data.api.errorRate * 100)}%` : '–'} sub={data.api.avgMs === null ? undefined : `${data.api.avgMs} ms average answer`} />
          <Stat label="Website check score" value={s.score === null ? '–' : String(s.score)} sub={s.delta === null ? undefined : `${s.delta > 0 ? '+' : ''}${s.delta} since last check`} />
        </div>

        <Card title="Requests from your website" right={<span className="acq-faint" style={{ fontSize: 12.5 }}><span style={{ color: '#4f7cff' }}>■</span> ok <span style={{ color: '#dc3d3d' }}>■</span> failed</span>}>
          {data.api.requests ? <Bars series={data.series} /> : <p className="acq-faint">No requests in this period.</p>}
        </Card>

        <div className="acq-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
          <Card title="Most-read articles">
            {!data.reads.top.length ? <p className="acq-faint">No article has been requested by your website in this period.</p> : (
              <table className="acq-table"><thead><tr><th>Article</th><th style={{ textAlign: 'right' }}>Reads</th><th>Last read</th></tr></thead><tbody>{data.reads.top.map((t) => <tr key={t.slug}><td>{t.title}</td><td style={{ textAlign: 'right' }}>{fmtNum(t.reads)}</td><td className="acq-faint">{dayOf(t.lastReadAt)}</td></tr>)}</tbody></table>)}
            {data.reads.unread > 0 && <details style={{ marginTop: 12 }}><summary style={{ cursor: 'pointer' }}>{data.reads.unread} published article{data.reads.unread === 1 ? '' : 's'} not requested in this period</summary><ul style={{ margin: '8px 0 0 18px' }}>{data.reads.unreadList.map((u) => <li key={u.id}>{u.title} <span className="acq-faint">· live since {dayOf(u.publishedAt)}</span></li>)}</ul></details>}
          </Card>

          <Card title="Publishing">
            <table className="acq-table"><tbody>
              <tr><td>Published in this period</td><td style={{ textAlign: 'right' }}>{data.publishing.publishedInWindow}</td></tr>
              <tr><td>…that passed the quality check</td><td style={{ textAlign: 'right' }}>{data.publishing.passedQualityInWindow}</td></tr>
              <tr><td>Waiting for review or approval</td><td style={{ textAlign: 'right' }}>{(data.publishing.byStatus.in_review ?? 0) + (data.publishing.byStatus.approved ?? 0)}</td></tr>
              <tr><td>Scheduled</td><td style={{ textAlign: 'right' }}>{data.publishing.byStatus.scheduled ?? 0}</td></tr>
              <tr><td>Failed to write</td><td style={{ textAlign: 'right' }}>{data.publishing.failed}</td></tr>
            </tbody></table>
            {data.publishing.upcoming[0] && <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>Next up: {data.publishing.upcoming[0].title}, {new Date(data.publishing.upcoming[0].scheduledFor).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
            {data.publishing.perWeek.length > 0 && <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 4 }}>Per week: {data.publishing.perWeek.map((w) => `${w.published} (week of ${dayOf(w.week)})`).join(' · ')}</p>}
          </Card>

          <Card title="Website check">
            {!s.history.length ? <p className="acq-faint">No website check has finished yet. Run one on the Website check tab.</p> : <>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }} role="img" aria-label={`Scores, oldest first: ${s.history.map((h) => h.score).join(', ')}`}>{s.history.map((h) => <div key={h.id} title={dayOf(h.at)} style={{ flex: 1, maxWidth: 52, textAlign: 'center', fontSize: 12 }}><div style={{ height: `${Math.max(4, h.score * 0.7)}px`, background: '#4f7cff', borderRadius: 3, opacity: 0.85, marginBottom: 3 }} />{h.score}</div>)}</div>
              <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>Open problems: {s.openIssues.high} high · {s.openIssues.medium} medium · {s.openIssues.low} low</p></>}
          </Card>

          <Card title="Connection health">
            <table className="acq-table"><tbody>
              <tr><td>Active API keys</td><td style={{ textAlign: 'right' }}>{data.keys.active}</td></tr>
              <tr><td>Webhook notices delivered</td><td style={{ textAlign: 'right' }}>{data.webhooks.delivered}</td></tr>
              <tr><td>Waiting to be retried</td><td style={{ textAlign: 'right' }}>{data.webhooks.pending}</td></tr>
              <tr><td>Gave up after retries</td><td style={{ textAlign: 'right' }}>{data.webhooks.dead}</td></tr>
              <tr><td>Keyword coverage</td><td style={{ textAlign: 'right' }}>{data.keywords.total ? `${data.keywords.covered} of ${data.keywords.total} covered` : '–'}</td></tr>
            </tbody></table>
            {data.keys.list.filter((k) => k.active).slice(0, 4).map((k) => <p key={k.id} className="acq-faint" style={{ fontSize: 12.5, marginTop: 6 }}><Pill label={k.label} tone="acq-pill-gray" /> {fmtNum(k.requests)} requests · last used {dayOf(k.lastUsedAt)}</p>)}
          </Card>
        </div>
      </>}
      <p className="acq-faint" style={{ fontSize: 12.5, maxWidth: 820 }}>{data.honesty}</p>
    </div>
  );
}
