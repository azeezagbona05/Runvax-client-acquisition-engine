'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useApi } from '@/components/crm/api';
import { Ago, Err, Title } from '@/components/crm/parts';
import { FilterBar } from '@/components/crm/Responsive';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { dayEdge, INVOICE_STATE, Money, Pager, query, some, State } from '@/components/crm/sales/ui';

interface Row { id: string; number: string | null; saleId: string; saleNumber: string; customerName: string; state: string; total: string; outstanding: string; currency: string; issuedAt: string | null; dueAt: string | null }
const LIMIT = 50;
function Invoices() {
  const sp = useSearchParams(), [q, setQ] = useState(''), [state, setState] = useState(sp.get('state') ?? ''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [offset, setOffset] = useState(0), contactId = sp.get('contact') ?? '';
  const { data, error } = useApi<{ total: number; overdue: number; invoices: Row[] }>(`/api/crm-core/invoices?${query({ q, state, contactId, from: dayEdge(from), to: dayEdge(to, true), limit: LIMIT, offset })}`);
  const filtered = !!(q || state || from || to || contactId);
  return (
    <>
      <Title title="Invoices" sub="Each invoice comes from a sale. Open a confirmed sale to create one." />
      <Err msg={error} />
      {!!data?.overdue && state !== 'overdue' && <p className="crm-note">{data.overdue === 1 ? '1 invoice is' : `${data.overdue} invoices are`} overdue. <button type="button" className="acq-link" style={{ fontSize: 'inherit', textDecoration: 'underline' }} onClick={() => { setState('overdue'); setOffset(0); }}>Show {data.overdue === 1 ? 'it' : 'them'}</button></p>}
      <FilterBar active={[state, from, to].filter(Boolean).length} search={<input className="acq-input" type="search" aria-label="Search invoices" placeholder="Invoice, sale or customer" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} style={{ flex: 1, minWidth: 200 }} />}>
        <select className="acq-input" aria-label="Status" value={state} onChange={(e) => { setState(e.target.value); setOffset(0); }} style={{ width: 'auto' }}><option value="">Any status</option>{Object.entries(INVOICE_STATE).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className="crm-date" style={{ fontSize: 13 }}>Issued from <input className="acq-input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setOffset(0); }} style={{ width: 'auto' }} /></label>
        <label className="crm-date" style={{ fontSize: 13 }}>to <input className="acq-input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setOffset(0); }} style={{ width: 'auto' }} /></label>
      </FilterBar>
      <Card>{!data ? !error && <Skeleton h={200} /> : data.invoices.length === 0 ? <EmptyState title={filtered ? 'No invoices match' : 'No invoices yet'} body={filtered ? 'Try another search or fewer filters.' : 'Confirm a sale, then create its invoice from there.'} action={!filtered && <Link className="acq-btn" href="/crm/sales">Go to sales</Link>} /> : <>
        <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Invoice</th><th>Customer</th><th>Issued</th><th>Due</th><th>Status</th><th className="num">Total</th><th className="num">Left to pay</th></tr></thead>
          <tbody>{data.invoices.map((i) => <tr key={i.id}>
            <td data-primary><Link href={`/crm/invoices/${i.id}`} style={{ fontWeight: 600 }}>{i.number ?? 'Draft'}</Link><div className="acq-sub" style={{ fontSize: 12.5 }}>Sale {i.saleNumber}</div></td><td data-label="Customer">{i.customerName}</td><td data-label="Issued"><Ago iso={i.issuedAt} date /></td><td data-label="Due"><Ago iso={i.dueAt} date /></td>
            <td data-label="Status"><State of={INVOICE_STATE} is={i.state} /></td><td data-label="Total" className="num"><Money v={i.total} c={i.currency} strong /></td><td data-label="Left to pay" className="num">{some(i.outstanding) && i.state !== 'draft' ? <Money v={i.outstanding} c={i.currency} /> : '—'}</td></tr>)}</tbody></table></div>
        <Pager total={data.total} limit={LIMIT} offset={offset} set={setOffset} /></>}</Card>
    </>
  );
}
export default function Page() { return <Suspense><Invoices /></Suspense>; }
