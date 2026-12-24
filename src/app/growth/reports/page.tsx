'use client';

import { useState } from 'react';
import { Header, Notice, RangePicker, Table, TableMissing, num, pct, useAction, useAdminData } from '@/components/growth/ui';
import type { Report } from '@/lib/growth/report';
import { metricLabel, type Suggestion } from '@/lib/growth/actionShared';

interface Action { id: string; title: string; metric: string; baseline: number | null; status: string; current: number | null; verdict: string; createdAt: string }
interface Payload { report: Report; actions: Action[]; suggestions: Suggestion[]; tableMissing: boolean }
const p = (v: number | null) => (v === null ? '–' : pct(v));

export default function GrowthReportsPage() {
  const [days, setDays] = useState(28);
  const { data, error, loading, reload } = useAdminData<Payload>(`/api/growth/reports?days=${days}`);
  const { busy, msg, act } = useAction('/api/growth/reports', reload);
  const r = data?.report;

  return (
    <div className="gc-page">
      <Header title="Growth Reports" right={<RangePicker days={days} set={setDays} loading={loading} reload={() => void reload()} />}>
        {r ? `${r.from} to ${r.to}, compared with the period before` : 'What happened, what to fix, and whether fixes worked'}
      </Header>
      {error && <Notice>{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 16 }}>Loading…</p>}
      {r && data && <>
        <div style={{ display: 'flex', gap: 6, marginTop: 14 }}>
          <a className="gc-btn" href={`/api/growth/reports?days=${days}&format=md`}>Download report</a>
          <button type="button" className="gc-btn" onClick={() => window.print()}>Print or save as PDF</button>
        </div>
        {r.missing.length > 0 && <Notice><b>Not in this report:</b> {r.missing.join(' ')}</Notice>}
        <h2 className="gc-h2">Headline</h2>
        <div className="gc-card"><Table head={['Measure', 'This period', 'Before']} empty="" rows={r.headline.map((h) => [h.label, h.now, h.before ?? '–'])} /></div>
        {r.channels.length > 0 && <><h2 className="gc-h2">Channels</h2><div className="gc-card"><Table head={['Channel', 'Visitors', 'Accounts', 'Money']} empty="" rows={r.channels.map((c) => [c.channel, num(c.visitors), num(c.accounts), c.revenue])} /></div></>}
        <h2 className="gc-h2">Top landing pages</h2>
        <div className="gc-card"><Table head={['Page', 'Visitors', 'Accounts']} empty="No visits recorded." rows={r.landing.map((l) => [l.path, num(l.visitors), num(l.accounts)])} /></div>
        {(r.published.length > 0 || r.automation.length > 0) && <div className="gc-two" style={{ marginTop: 12 }}>
          <div className="gc-card"><div className="gc-label">Articles published</div><Table head={['Article']} empty="None in this period." rows={r.published.map((x) => [<a key={x.slug} className="gc-link" href={`/blog/${x.slug}`} target="_blank" rel="noreferrer">{x.title}</a>])} /></div>
          <div className="gc-card"><div className="gc-label">Automated checks</div><Table head={['Date', 'Result']} empty="None ran in this period." rows={r.automation.map((a) => [a.when, a.summary])} /></div>
        </div>}

        <h2 className="gc-h2">Recommendations</h2>
        {data.tableMissing && <TableMissing />}
        <div className="gc-card">
          <p className="gc-muted" style={{ marginBottom: 8 }}>From the last 28 days. Each names the number it should move, so the result can be checked 28 days after you mark it done. A change can have other causes; treat it as a signal, not proof.</p>
          <Table head={['Suggestion', 'Measures', 'Now', '']} empty="Nothing to suggest: either nothing stands out, or there is not enough traffic yet." rows={data.suggestions.map((s) => [
            s.title, metricLabel(s.metric), p(s.baseline),
            <span key="b" style={{ whiteSpace: 'nowrap' }}><button type="button" className="gc-btn" disabled={!!busy || data.tableMissing} onClick={() => void act('take', { action: 'take', metric: s.metric })}>Take on</button> <button type="button" className="gc-btn" disabled={!!busy || data.tableMissing} onClick={() => void act('dismiss', { action: 'dismiss', metric: s.metric })}>Dismiss</button></span>,
          ])} />
        </div>
        {data.actions.length > 0 && <div className="gc-card" style={{ marginTop: 12 }}>
          <div className="gc-label">Taken on</div>
          <Table head={['Action', 'Measures', 'Before', 'Now', 'Result', '']} empty="" rows={data.actions.map((a) => [
            a.title, metricLabel(a.metric), p(a.baseline), p(a.current), a.verdict,
            <span key="b" style={{ whiteSpace: 'nowrap' }}>{a.status === 'open' && <button type="button" className="gc-btn" disabled={!!busy} onClick={() => void act('done', { action: 'done', id: a.id })}>Mark done</button>} <button type="button" className="gc-btn" disabled={!!busy} onClick={() => { if (confirm(a.status === 'dismissed' ? 'Allow this suggestion again?' : 'Remove this action?')) void act('remove', { action: 'remove', id: a.id }); }}>Remove</button></span>,
          ])} />
        </div>}
      </>}
    </div>
  );
}
