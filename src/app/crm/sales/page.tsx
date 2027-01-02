'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useApi, useMembers } from '@/components/crm/api';
import { Ago, Err, Title } from '@/components/crm/parts';
import { FilterBar } from '@/components/crm/Responsive';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { count, dayEdge, FilterBy, Money, Pager, query, SALE_STATE, some, State } from '@/components/crm/sales/ui';
import type { Can } from '@/components/crm/sales/SaleForm';

interface Row { id: string; number: string; customerName: string; companyName: string | null; salespersonId: string | null; saleDate: string; state: string; currency: string; total: string; outstanding: string; what: string }
interface Data { total: number; currency: string; value: string; owing: string; can: Can; people: Record<string, string>; sales: Row[] }
const VIEWS: [string, string][] = [['', 'All'], ['draft', 'Drafts'], ['pending', 'Pending'], ['confirmed', 'Confirmed, unpaid'], ['partially_paid', 'Partially paid'], ['paid', 'Paid'], ['owing', 'Still to pay'], ['refunded', 'Refunded'], ['cancelled', 'Cancelled']];
const LIMIT = 50;

function Sales() {
  const sp = useSearchParams(), { members, name } = useMembers();
  const [q, setQ] = useState(sp.get('q') ?? ''), [status, setStatus] = useState(sp.get('status') ?? ''), [seller, setSeller] = useState(sp.get('salesperson') ?? ''), [from, setFrom] = useState(sp.get('from') ?? ''), [to, setTo] = useState(sp.get('to') ?? ''), [sort, setSort] = useState('newest'), [offset, setOffset] = useState(0);
  const [contactId, setContact] = useState(sp.get('contact') ?? ''), [productId, setProduct] = useState(sp.get('product') ?? '');
  const filters = { q, status, salesperson: seller, from: dayEdge(from), to: dayEdge(to, true), contactId, productId };
  const { data, error } = useApi<Data>(`/api/crm-core/sales?${query({ ...filters, sort, limit: LIMIT, offset })}`);
  const set = <T,>(f: (v: T) => void) => (v: T) => { f(v); setOffset(0); }, active = [seller, from, to, contactId, productId, sort !== 'newest' ? sort : ''].filter(Boolean).length, filtered = !!(q || status || active || contactId || productId);
  return (
    <>
      <Title title="Sales" sub={data ? (data.total ? `${count(data.total, 'sale')}${filtered ? ' found' : ''}` : undefined) : 'Loading…'} right={data?.can.create && <Link className="acq-btn acq-btn-primary" href="/crm/sales/new">Record a sale</Link>} />
      <Err msg={error} />
      <div className="crm-views" role="group" aria-label="Show">{VIEWS.map(([k, l]) => <button key={k} type="button" className="app-subtab" aria-pressed={status === k} onClick={() => set(setStatus)(k)}>{l}</button>)}</div>
      <FilterBar active={active} search={<input className="acq-input" type="search" aria-label="Search sales" placeholder="Number, customer or product" value={q} onChange={(e) => set(setQ)(e.target.value)} style={{ flex: 1, minWidth: 200 }} />}>
        <FilterBy what="customer" id={contactId} set={set(setContact)} /><FilterBy what="product" id={productId} set={set(setProduct)} />
        {members.length > 1 && <select className="acq-input" aria-label="Salesperson" value={seller} onChange={(e) => set(setSeller)(e.target.value)} style={{ width: 'auto' }}><option value="">Any salesperson</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>}
        <label className="crm-date" style={{ fontSize: 13 }}>From <input className="acq-input" type="date" value={from} onChange={(e) => set(setFrom)(e.target.value)} style={{ width: 'auto' }} /></label>
        <label className="crm-date" style={{ fontSize: 13 }}>To <input className="acq-input" type="date" value={to} onChange={(e) => set(setTo)(e.target.value)} style={{ width: 'auto' }} /></label>
        <select className="acq-input" aria-label="Order" value={sort} onChange={(e) => set(setSort)(e.target.value)} style={{ width: 'auto' }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="largest">Largest first</option><option value="owing">Most to pay first</option></select>
      </FilterBar>
      <Card>
        {!data ? !error && <Skeleton h={200} /> : data.sales.length === 0 ? (
          filtered ? <EmptyState title="No sales match" body="Try another search or fewer filters." /> : <EmptyState title="No sales yet" body="Record what a customer bought, then send the invoice and record what they pay." action={data.can.create && <Link className="acq-btn acq-btn-primary" href="/crm/sales/new">Record a sale</Link>} />
        ) : <>
          <p className="acq-sub" style={{ fontSize: 13, marginBottom: 8 }}>Confirmed: <Money v={data.value} c={data.currency} strong />{some(data.owing) && <> · still to pay: <Money v={data.owing} c={data.currency} strong /></>}</p>
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt">
            <thead><tr><th>Sale</th><th>Customer</th><th>Salesperson</th><th>Date</th><th>Status</th><th className="num">Total</th><th className="num">To pay</th></tr></thead>
            <tbody>{data.sales.map((s) => (
              <tr key={s.id}>
                <td data-primary><Link href={`/crm/sales/${s.id}`} style={{ fontWeight: 600 }}>{s.number}</Link><div className="acq-sub" style={{ fontSize: 12.5, maxWidth: 320 }}>{s.what || 'Nothing added yet'}</div></td>
                <td data-label="Customer">{s.customerName}{s.companyName && <div className="acq-sub" style={{ fontSize: 12.5 }}>{s.companyName}</div>}</td>
                <td data-label="Salesperson">{s.salespersonId ? data.people[s.salespersonId] : '—'}</td>
                <td data-label="Date"><Ago iso={s.saleDate} date /></td>
                <td data-label="Status"><State of={SALE_STATE} is={s.state} /></td>
                <td data-label="Total" className="num"><Money v={s.total} c={s.currency} strong /></td>
                <td data-label="To pay" className="num">{['draft', 'pending', 'cancelled'].includes(s.state) || !some(s.outstanding) ? '—' : <Money v={s.outstanding} c={s.currency} />}</td>
              </tr>))}</tbody>
          </table></div>
          <Pager total={data.total} limit={LIMIT} offset={offset} set={setOffset} />
        </>}
      </Card>
    </>
  );
}
export default function Page() { return <Suspense><Sales /></Suspense>; }
