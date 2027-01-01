'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, useApi } from '@/components/crm/api';
import { Ago, Err, Title } from '@/components/crm/parts';
import { FilterBar } from '@/components/crm/Responsive';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import type { Payment } from '@/components/crm/sales/PaymentDialogs';
import { Ask, dayEdge, Money, Pager, PAYMENT_KIND, PAYMENT_STATE, query, State } from '@/components/crm/sales/ui';

type Row = Payment & { sale: { id: string; number: string; customerName: string }; receipt: { id: string; number: string } | null };
interface Data { total: number; waiting: number; methods: { key: string; label: string }[]; can: { confirm: boolean }; people: Record<string, string>; payments: Row[] }
const LIMIT = 50;
function Payments() {
  const sp = useSearchParams(), [q, setQ] = useState(''), [status, setStatus] = useState(sp.get('status') ?? ''), [kind, setKind] = useState(''), [method, setMethod] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [offset, setOffset] = useState(0), [err, setErr] = useState(''), [no, setNo] = useState<Row | null>(null), contactId = sp.get('contact') ?? '';
  const { data, error, reload } = useApi<Data>(`/api/crm-core/payments?${query({ q, status, kind, method, contactId, from: dayEdge(from), to: dayEdge(to, true), limit: LIMIT, offset })}`);
  const filtered = !!(q || status || kind || method || from || to || contactId), on = (f: (v: string) => void) => (e: { target: { value: string } }) => { f(e.target.value); setOffset(0); };
  const confirm = async (p: Row) => { const r = await api(`/api/crm-core/payments/${p.id}`, { method: 'PATCH', body: { action: 'confirm' } }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  return (
    <>
      <Title title="Payments" sub="Record a payment from its sale or invoice. Only confirmed payments count as received." />
      <Err msg={err || error} />
      {!!data?.waiting && status !== 'recorded' && <p className="crm-note">{data.waiting === 1 ? '1 payment is' : `${data.waiting} payments are`} waiting to be confirmed. <button type="button" className="acq-link" style={{ fontSize: 'inherit', textDecoration: 'underline' }} onClick={() => { setStatus('recorded'); setOffset(0); }}>Show {data.waiting === 1 ? 'it' : 'them'}</button></p>}
      <FilterBar active={[status, kind, method, from, to].filter(Boolean).length} search={<input className="acq-input" type="search" aria-label="Search payments" placeholder="Payment, reference, sale or customer" value={q} onChange={on(setQ)} style={{ flex: 1, minWidth: 200 }} />}>
        <select className="acq-input" aria-label="Status" value={status} onChange={on(setStatus)} style={{ width: 'auto' }}><option value="">Any status</option>{Object.entries(PAYMENT_STATE).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="acq-input" aria-label="Kind" value={kind} onChange={on(setKind)} style={{ width: 'auto' }}><option value="">All kinds</option>{Object.entries(PAYMENT_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="acq-input" aria-label="Paid by" value={method} onChange={on(setMethod)} style={{ width: 'auto' }}><option value="">Any way to pay</option>{data?.methods.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select>
        <label className="crm-date" style={{ fontSize: 13 }}>From <input className="acq-input" type="date" value={from} onChange={on(setFrom)} style={{ width: 'auto' }} /></label>
        <label className="crm-date" style={{ fontSize: 13 }}>To <input className="acq-input" type="date" value={to} onChange={on(setTo)} style={{ width: 'auto' }} /></label>
      </FilterBar>
      <Card>{!data ? !error && <Skeleton h={200} /> : data.payments.length === 0 ? <EmptyState title={filtered ? 'No payments match' : 'No payments yet'} body={filtered ? 'Try another search or fewer filters.' : 'Open a confirmed sale and record what the customer paid.'} action={!filtered && <Link className="acq-btn" href="/crm/sales">Go to sales</Link>} /> : <>
        <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Payment</th><th>Customer</th><th>Date</th><th>Paid by</th><th>Status</th><th>Receipt</th><th className="num">Amount</th><th /></tr></thead>
          <tbody>{data.payments.map((p) => <tr key={p.id}>
            <td data-primary><Link href={`/crm/sales/${p.sale.id}`} style={{ fontWeight: 600 }}>{p.number}</Link><div className="acq-sub" style={{ fontSize: 12.5 }}>{PAYMENT_KIND[p.kind]} · sale {p.sale.number}{p.recordedById ? ` · by ${data.people[p.recordedById]}` : ''}</div></td><td data-label="Customer">{p.sale.customerName}</td><td data-label="Date"><Ago iso={p.paidAt} date /></td><td data-label="Paid by">{p.methodLabel}{p.reference && <div className="acq-sub" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{p.reference}</div>}</td>
            <td data-label="Status"><State of={PAYMENT_STATE} is={p.status} /></td><td data-label="Receipt">{p.receipt ? <Link href={`/crm/receipts/${p.receipt.id}`} style={{ textDecoration: 'underline' }}>{p.receipt.number}</Link> : '—'}</td><td data-label="Amount" className="num">{p.kind === 'refund' ? '−' : ''}<Money v={p.amount} c={p.currency} strong /></td>
            <td data-actions>{p.status === 'recorded' && data.can.confirm && <div className="crm-actions"><button type="button" className="acq-btn acq-btn-sm acq-btn-primary" onClick={() => void confirm(p)}>Confirm</button><button type="button" className="acq-btn acq-btn-sm" onClick={() => setNo(p)}>Reject</button></div>}</td></tr>)}</tbody></table></div>
        <Pager total={data.total} limit={LIMIT} offset={offset} set={setOffset} /></>}</Card>
      {no && <Ask title={`Reject payment ${no.number}?`} body="It stays on record as rejected and never counts." reason="Why" label="Reject it" danger close={() => setNo(null)} run={async (reason) => { const r = await api(`/api/crm-core/payments/${no.id}`, { method: 'PATCH', body: { action: 'reject', reason } }); if (!r.ok) return r.error; reload(); }} />}
    </>
  );
}
export default function Page() { return <Suspense><Payments /></Suspense>; }
