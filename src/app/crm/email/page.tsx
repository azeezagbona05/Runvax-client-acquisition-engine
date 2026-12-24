'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useApi, day } from '@/components/crm/api';
import { Err, Pill, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { FilterBar } from '@/components/crm/Responsive';

interface Row { id: string; kind: 'campaign' | 'automation'; at: string; to: string; name: string | null; subject: string; from: string; href: string; status: string; opened: boolean | null; clicked: boolean | null; replied: boolean | null; followUps: number; detail: string | null; contactId: string | null }
interface Data { range: { from: string; to: string }; stats: Record<string, number>; total: number; page: number; pageSize: number; truncated: boolean; rows: Row[] }
const WORD: Record<string, string> = { waiting: 'Waiting for approval', queued: 'Queued', sent: 'Sent', failed: 'Failed', bounced: 'Bounced', skipped: 'Not sent', opened: 'Opened', clicked: 'Clicked', replied: 'Replied' };
const TONE: Record<string, string> = { sent: 'acq-pill-green', failed: 'acq-pill-gray', bounced: 'acq-pill-gray', skipped: 'acq-pill-gray' };

export default function EmailActivityPage() {
  const [ready, setReady] = useState(false), [preset, setPreset] = useState('30d'), [dates, setDates] = useState<{ from: string; to: string } | null>(null);
  const [status, setStatus] = useState(''), [kind, setKind] = useState(''), [q, setQ] = useState(''), [page, setPage] = useState(1);
  // Reports link here with their own dates and status.
  useEffect(() => { const p = new URLSearchParams(window.location.search); setStatus(p.get('status') ?? ''); const from = p.get('from'), to = p.get('to'); if (from && to) { setDates({ from, to }); setPreset('custom'); } setReady(true); }, []);
  const period = preset === 'custom' && dates ? `from=${dates.from}&to=${dates.to}` : `preset=${preset}`;
  const { data, error } = useApi<Data>(ready ? `/api/crm-core/emails?${period}&status=${status}&kind=${kind}&q=${encodeURIComponent(q)}&page=${page}` : null);
  const pick = (s: string) => { setStatus(status === s ? '' : s); setPage(1); };
  return (
    <>
      <Title title="Email activity" sub="Campaign and automated emails, and what happened to them. Only what was recorded is shown." />
      <Err msg={error} />
      {data && <div className="crm-grid" style={{ marginBottom: 14 }}>
        {Object.entries(WORD).map(([k, label]) => <button key={k} type="button" className="crm-stat" aria-pressed={status === k} onClick={() => pick(k)} style={{ textAlign: 'left', cursor: 'pointer', borderColor: status === k ? 'var(--brand, #9333ea)' : undefined }}><b>{data.stats[k]}</b><span>{label}</span></button>)}
      </div>}
      <p className="acq-faint" style={{ fontSize: 12.5, marginBottom: 10 }}>Delivery is not shown: no delivery receipts are recorded. Opens and clicks are tracked for campaigns only, and some mail apps hide or fake opens. A campaign line is one person; follow-ups are counted on it. Replies written by hand are on the customer’s record.</p>
      <Card>
        <FilterBar active={[preset !== '30d', kind, status].filter(Boolean).length} search={<input className="acq-input" aria-label="Search email" placeholder="Search recipient, subject or campaign" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ flex: 1, minWidth: 180 }} />}>
          <select className="acq-input" aria-label="Period" value={preset} onChange={(e) => { setPreset(e.target.value); setPage(1); }} style={{ width: 'auto' }}>
            {dates && <option value="custom">{dates.from} to {dates.to}</option>}<option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="month">This month</option><option value="last_month">Last month</option>
          </select>
          <select className="acq-input" aria-label="Type" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} style={{ width: 'auto' }}><option value="">All email</option><option value="campaign">Campaigns</option><option value="automation">Automated follow-ups</option></select>
          <select className="acq-input" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} style={{ width: 'auto' }}><option value="">Any status</option>{Object.entries(WORD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </FilterBar>
        {!data ? (!error && <Skeleton h={160} />) : data.rows.length === 0 ? <EmptyState title="No email" body="Nothing matches these filters in this period." /> : (
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt" style={{ minWidth: 720 }}><thead><tr><th>To</th><th>Subject</th><th>Sent by</th><th>Status</th><th>What happened</th><th>Date</th></tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={r.id}>
                <td data-primary style={{ overflowWrap: 'anywhere' }}>{r.contactId ? <Link href={`/crm/contacts/${r.contactId}`} style={{ fontWeight: 600 }}>{r.name || r.to}</Link> : r.name || r.to}{r.name && <div className="acq-faint" style={{ fontSize: 12.5 }}>{r.to}</div>}</td>
                <td data-wide>{r.subject}</td>
                <td data-label="Sent by"><Link href={r.href}>{r.from}</Link><div className="acq-faint" style={{ fontSize: 12.5 }}>{r.kind === 'campaign' ? 'Campaign' : 'Automated'}</div></td>
                <td data-label="Status"><Pill tone={TONE[r.status] ?? 'acq-pill-blue'}>{WORD[r.status]}</Pill>{r.detail && <div className="acq-faint" style={{ fontSize: 12 }}>{r.detail.replace(/_/g, ' ')}</div>}</td>
                <td data-label="What happened" style={{ fontSize: 13 }}>{r.kind === 'automation' ? <span className="acq-faint">Not tracked</span> : [r.replied && 'Replied', r.clicked && 'Clicked', r.opened && 'Opened', r.followUps > 0 && `${r.followUps} follow-up${r.followUps === 1 ? '' : 's'}`].filter(Boolean).join(', ') || '—'}</td>
                <td data-label="Date">{day(r.at)}</td>
              </tr>))}</tbody></table></div>
        )}
        {data && data.total > data.pageSize && <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
          <button type="button" className="acq-btn acq-btn-sm" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
          <span className="acq-faint" style={{ fontSize: 13 }}>Page {data.page} of {Math.ceil(data.total / data.pageSize)} · {data.total} emails</span>
          <button type="button" className="acq-btn acq-btn-sm" disabled={data.page * data.pageSize >= data.total} onClick={() => setPage(data.page + 1)}>Next</button>
        </div>}
        {data?.truncated && <p role="alert" className="crm-err">This period has more email than can be listed at once. Pick a shorter one.</p>}
      </Card>
    </>
  );
}
