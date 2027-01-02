'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useApi } from '@/components/crm/api';
import { Ago, Err, Title } from '@/components/crm/parts';
import { FilterBar } from '@/components/crm/Responsive';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { dayEdge, Money, Pager, query, RECEIPT_KIND } from '@/components/crm/sales/ui';

interface Row { id: string; number: string; kind: string; amount: string; currency: string; method: string; invoice: string | null; issuedAt: string; sentAt: string | null; saleId: string; saleNumber: string; customerName: string }
const LIMIT = 50;
function Receipts() {
  const sp = useSearchParams(), [q, setQ] = useState(''), [kind, setKind] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [offset, setOffset] = useState(0), contactId = sp.get('contact') ?? '';
  const { data, error } = useApi<{ total: number; receipts: Row[] }>(`/api/crm-core/receipts?${query({ q, kind, contactId, from: dayEdge(from), to: dayEdge(to, true), limit: LIMIT, offset })}`);
  const filtered = !!(q || kind || from || to || contactId);
  return (
    <>
      <Title title="Receipts" sub="One for each confirmed payment, refund and reversal." />
      <Err msg={error} />
      <FilterBar active={[kind, from, to].filter(Boolean).length} search={<input className="acq-input" type="search" aria-label="Search receipts" placeholder="Receipt, invoice, payment, sale or customer" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} style={{ flex: 1, minWidth: 200 }} />}>
        <select className="acq-input" aria-label="Kind" value={kind} onChange={(e) => { setKind(e.target.value); setOffset(0); }} style={{ width: 'auto' }}><option value="">All kinds</option>{Object.entries(RECEIPT_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className="crm-date" style={{ fontSize: 13 }}>From <input className="acq-input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setOffset(0); }} style={{ width: 'auto' }} /></label>
        <label className="crm-date" style={{ fontSize: 13 }}>To <input className="acq-input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setOffset(0); }} style={{ width: 'auto' }} /></label>
      </FilterBar>
      <Card>{!data ? !error && <Skeleton h={200} /> : data.receipts.length === 0 ? <EmptyState title={filtered ? 'No receipts match' : 'No receipts yet'} body={filtered ? 'Try another search or fewer filters.' : 'A receipt is made when a payment is confirmed.'} /> : <>
        <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Receipt</th><th>Customer</th><th>Date</th><th>Paid by</th><th>Sent</th><th className="num">Amount</th></tr></thead>
          <tbody>{data.receipts.map((r) => <tr key={r.id}>
            <td data-primary><Link href={`/crm/receipts/${r.id}`} style={{ fontWeight: 600 }}>{r.number}</Link><div className="acq-sub" style={{ fontSize: 12.5 }}>{RECEIPT_KIND[r.kind]} · sale {r.saleNumber}{r.invoice ? ` · invoice ${r.invoice}` : ''}</div></td><td data-label="Customer">{r.customerName}</td><td data-label="Date"><Ago iso={r.issuedAt} date /></td><td data-label="Paid by">{r.method}</td><td data-label="Sent">{r.sentAt ? <Ago iso={r.sentAt} date /> : 'Not sent'}</td>
            <td data-label="Amount" className="num">{r.kind === 'receipt' ? '' : '−'}<Money v={r.amount} c={r.currency} strong /></td></tr>)}</tbody></table></div>
        <Pager total={data.total} limit={LIMIT} offset={offset} set={setOffset} /></>}</Card>
    </>
  );
}
export default function Page() { return <Suspense><Receipts /></Suspense>; }
