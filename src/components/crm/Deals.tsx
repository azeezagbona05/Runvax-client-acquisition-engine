'use client';
import Link from 'next/link';
import { Card } from '@/components/acq/ui';
import { Pill } from '@/components/crm/parts';
import { money } from '@/components/crm/money';

export interface Deal { id: string; title: string; value: number | null; currency: string; stage: string; status: string; contactId: string; leadId?: string | null }

/** Opportunities on a customer's or company's record. */
export default function Deals({ rows, add }: { rows: Deal[]; add?: string }) {
  return (
    <Card title={`Opportunities (${rows.length})`}>
      {rows.length === 0 ? <p className="acq-sub">None yet.</p> : (
        <ul className="crm-list">{rows.map((d) => (
          <li key={d.id} className="crm-row"><div className="grow"><Link href={`/crm/pipeline/${d.id}`} style={{ fontWeight: 600 }}>{d.title}</Link><div className="acq-sub" style={{ fontSize: 13 }}>{money(d.value, d.currency)}</div></div><Pill tone={d.status === 'won' ? 'acq-pill-green' : d.status === 'lost' ? 'acq-pill-gray' : 'acq-pill-blue'}>{d.stage}</Pill></li>))}</ul>
      )}
      {add && <p style={{ marginTop: 10, fontSize: 13 }}><Link href={add} style={{ textDecoration: 'underline', fontWeight: 600 }}>Add an opportunity</Link></p>}
    </Card>
  );
}
