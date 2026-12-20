'use client';
import { useState } from 'react';
import { api, useApi, day } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

interface C { id: string; name: string | null; email: string | null; phone: string | null; createdAt: string; _count: { leads: number; interactions: number } }
const REASON: Record<string, string> = { email_phone_conflict: 'The email matches one record and the phone matches another', same_name: 'Same name, different email or phone' };

export default function Duplicates() {
  const { data, error, reload } = useApi<{ duplicates: { id: string; reason: string; a: C; b: C }[] }>('/api/crm-core/duplicates');
  const [err, setErr] = useState('');
  const run = async (body: Record<string, unknown>) => { const r = await api('/api/crm-core/duplicates', { method: 'POST', body }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  const Side = ({ c }: { c: C }) => <div><b>{c.name || c.email || c.phone}</b><div className="acq-faint" style={{ fontSize: 12.5 }}>{[c.email, c.phone].filter(Boolean).join(' · ') || 'no email or phone'}</div><div className="acq-faint" style={{ fontSize: 12.5 }}>{c._count.leads} enquiries · {c._count.interactions} timeline entries · added {day(c.createdAt)}</div></div>;
  return (
    <>
      <Title title="Possible duplicates" sub="RUNVAX only merges automatically when an email or phone matches exactly. Everything else waits here for you. A merge keeps all history." />
      <Err msg={error || err} />
      {!data && !error ? <Skeleton h={100} /> : data && data.duplicates.length === 0 ? <Card><EmptyState title="No duplicates to review" body="When two records might be the same person, they appear here." /></Card> : (
        <div style={{ display: 'grid', gap: 12 }}>{data?.duplicates.map((d) => (
          <Card key={d.id} title={REASON[d.reason] ?? d.reason}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
              <div><Side c={d.a} /><button className="acq-btn" style={{ marginTop: 8 }} onClick={() => confirm('Keep this record and fold the other into it?') && void run({ action: 'merge', keepId: d.a.id, dropId: d.b.id })}>Keep this one</button></div>
              <div><Side c={d.b} /><button className="acq-btn" style={{ marginTop: 8 }} onClick={() => confirm('Keep this record and fold the other into it?') && void run({ action: 'merge', keepId: d.b.id, dropId: d.a.id })}>Keep this one</button></div>
            </div>
            <button className="acq-btn" style={{ marginTop: 12 }} onClick={() => void run({ action: 'dismiss', id: d.id })}>They are different people</button>
          </Card>))}</div>
      )}
    </>
  );
}
