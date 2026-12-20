'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useApi, day } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

interface Data { title: string; total: number; range: { from: string; to: string }; rows: { id: string; title: string; detail: string; at: string | null; href: string }[] }

export default function Records() {
  const [qs, setQs] = useState<string | null>(null);
  useEffect(() => setQs(window.location.search.slice(1)), []);
  const { data, error } = useApi<Data>(qs === null ? null : `/api/crm-core/reports/records?${qs}`);
  return (
    <>
      <Title title={data?.title ?? 'Records'} sub={data ? `${data.total} ${data.total === 1 ? 'record' : 'records'} · ${data.range.from} to ${data.range.to}` : 'The records behind a report figure.'} right={<Link className="acq-btn" href="/crm/reports">← Reports</Link>} />
      <Err msg={error} />
      {!data ? (!error && <Skeleton h={160} />) : <Card>
        {data.rows.length === 0 ? <EmptyState title="Nothing here" body="No records match this figure for these dates." /> : <ul className="crm-list">{data.rows.map((r) => (
          <li key={r.id} className="crm-row"><div className="grow" style={{ minWidth: 0 }}><Link href={r.href} style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{r.title}</Link><div className="acq-sub" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{r.detail}</div></div><span className="acq-faint" style={{ fontSize: 12.5 }}>{r.at ? day(r.at) : ''}</span></li>))}</ul>}
        {data.total > data.rows.length && <p className="acq-faint" style={{ fontSize: 12.5 }}>Showing the latest {data.rows.length}. Pick a shorter period to see the rest.</p>}
      </Card>}
    </>
  );
}
