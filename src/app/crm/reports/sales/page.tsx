'use client';
import Link from 'next/link';
import { useState } from 'react';
import { day, useApi } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import { showMoney, showQty } from '@/lib/crm/sales/money';
import { count, Money, SALE_STATE, some, State } from '@/components/crm/sales/ui';

interface Data {
  range: { from: string; to: string; days: number }; timezone: string; currency: string; seesAll: boolean; team: boolean; canExport: boolean;
  totals: Record<'sold' | 'tax' | 'discounts' | 'collected' | 'refunded' | 'net' | 'outstanding' | 'pendingValue' | 'overdueAmount' | 'average' | 'invoiced' | 'credited', string> & Record<'sales' | 'payments' | 'refunds' | 'owing' | 'pending' | 'drafts' | 'invoices' | 'overdue' | 'receipts' | 'credits' | 'waiting' | 'customers' | 'buyers' | 'newCustomers' | 'leads' | 'newLeads' | 'products', number>;
  previous: { sales: number; sold: string; collected: string; refunded: string };
  series: Point[]; products: { productId: string | null; name: string; quantity: string; lines: number; sold: string }[]; units: { unit: string; quantity: string; sold: string }[]; categories: { name: string; sold: string }[]; methods: { method: string; count: number; amount: string }[];
  people: { userId: string | null; name: string; sales: number; sold: string; outstanding: string; collected: string; refunded: string; commission: string }[] | null;
  recent: { id: string; number: string; customerName: string; total: string; state: string; at: string }[];
}
interface Point { date: string; sold: string; collected: string }
const PRESETS: [string, string][] = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['quarter', 'This quarter'], ['year', 'This year'], ['custom', 'Custom']];
/** For drawing only. Every figure shown is the server's own text. */
const n = (v: string) => Number(v) || 0;

export default function SalesReport() {
  const [preset, setPreset] = useState('month'), [from, setFrom] = useState(''), [to, setTo] = useState('');
  const qs = preset === 'custom' ? (from && to ? `from=${from}&to=${to}` : null) : `preset=${preset}`;
  const { data: d, error } = useApi<Data>(qs ? `/api/crm-core/sales-reports?${qs}` : null);
  const c = d?.currency ?? 'USD', t = d?.totals, m = (v: string) => showMoney(v, c), was = (v: string) => `${m(v)} the period before`, period = d ? `from=${d.range.from}&to=${d.range.to}` : '';
  return (
    <>
      <Title title="Sales report" sub="Sold is what customers agreed to. Received is the money that arrived. They are never added together." right={<Link className="acq-btn" href="/crm/reports">← All reports</Link>} />
      <div role="group" aria-label="Date range" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '4px 0 14px' }}>
        <div className="crm-presets">{PRESETS.map(([id, l]) => <button key={id} type="button" className={`acq-btn${preset === id ? ' acq-btn-primary' : ''}`} aria-pressed={preset === id} onClick={() => setPreset(id)}>{l}</button>)}</div>
        {preset === 'custom' && <><label className="crm-date" style={{ fontSize: 13 }}>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="crm-date" style={{ fontSize: 13 }}>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></>}
        {d && <span className="acq-faint" style={{ fontSize: 12.5 }}>{d.range.from} to {d.range.to} · {d.timezone}</span>}
      </div>
      <Err msg={error} />
      {preset === 'custom' && !qs && <p className="acq-sub">Choose a start and end date.</p>}
      {!d && !error && qs && <Skeleton h={240} />}
      {d && t && <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        {!d.seesAll && <p className="acq-faint" style={{ fontSize: 12.5 }}>{d.team ? 'These figures cover you and the people who report to you.' : 'These figures cover your own sales.'}</p>}
        <div className="crm-kpis four">
          <Tile label="Sold" v={m(t.sold)} hint={`${count(t.sales, 'sale')} · ${was(d.previous.sold)}`} href={`/crm/sales?${period}`} />
          <Tile label="Received" v={m(t.collected)} hint={`${count(t.payments, 'payment')} · ${was(d.previous.collected)}`} />
          <Tile label="Refunded" v={m(t.refunded)} hint={some(t.refunded) ? `${m(t.net)} kept after refunds` : 'Nothing given back'} />
          <Tile label="Still to be paid, today" v={m(t.outstanding)} hint={`On ${count(t.owing, 'sale')}, whenever they were made`} href="/crm/sales?status=owing" />
        </div>
        <Card title="Sold and received"><Chart rows={d.series} money={m} /></Card>
        <div className="crm-grid">
          <Small label="Average sale" v={m(t.average)} /><Small label="Discounts given" v={m(t.discounts)} /><Small label="Tax in sales" v={m(t.tax)} />
          <Small label="Customers who bought" v={t.buyers} /><Small label="Customers in all" v={t.customers} /><Small label="New customers" v={t.newCustomers} /><Small label="New leads" v={t.newLeads} />
          <Small label={`Invoiced, on ${count(t.invoices, 'invoice')}`} v={m(t.invoiced)} href="/crm/invoices" />{t.credits > 0 && <Small label={`Credited, on ${count(t.credits, 'credit note')}`} v={m(t.credited)} />}<Small label={`Overdue now${t.overdue ? `: ${m(t.overdueAmount)}` : ''}`} v={t.overdue} href="/crm/invoices?state=overdue" /><Small label="Receipts" v={t.receipts} href="/crm/receipts" />
          <Small label="Payments to confirm now" v={t.waiting} href="/crm/payments?status=recorded" /><Small label={`Pending now${t.pending ? `: ${m(t.pendingValue)}` : ''}`} v={t.pending} href="/crm/sales?status=pending" /><Small label="Products on sale now" v={t.products} href="/crm/products" />
        </div>
        <div className="crm-cols">
          <Card title="What sold best"><Bars rows={d.products.map((p) => ({ key: `${p.productId}${p.name}`, label: p.name, hint: `${showQty(p.quantity)} in ${count(p.lines, 'sale')}`, v: p.sold, href: p.productId ? `/crm/sales?product=${p.productId}&${period}` : undefined }))} money={m} /></Card>
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
            <Card title="By category"><Bars rows={d.categories.map((x) => ({ key: x.name, label: x.name, v: x.sold }))} money={m} /></Card>
            <Card title="By unit"><Bars rows={d.units.map((x) => ({ key: x.unit, label: x.unit, hint: `${showQty(x.quantity)} sold`, v: x.sold }))} money={m} /></Card>
            <Card title="How customers paid"><Bars rows={d.methods.map((x) => ({ key: x.method, label: x.method, hint: count(x.count, 'payment'), v: x.amount }))} money={m} /></Card>
          </div>
        </div>
        {d.people && <Card title="Sales team">{d.people.length === 0 ? <p className="acq-sub">Nothing in this period.</p> : <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Person</th><th className="num">Sales</th><th className="num">Sold</th><th className="num">Received</th><th className="num">Refunded</th><th className="num">Left to pay</th><th className="num">Commission</th></tr></thead>
          <tbody>{d.people.map((p) => <tr key={p.userId ?? 'none'}><td data-primary><b>{p.name}</b></td><td data-label="Sales" className="num">{p.sales}</td><td data-label="Sold" className="num"><Money v={p.sold} c={c} strong /></td><td data-label="Received" className="num"><Money v={p.collected} c={c} /></td><td data-label="Refunded" className="num"><Money v={p.refunded} c={c} /></td><td data-label="Left to pay" className="num"><Money v={p.outstanding} c={c} /></td><td data-label="Commission" className="num"><Money v={p.commission} c={c} /></td></tr>)}</tbody></table></div>}</Card>}
        <Card title="Latest sales" right={<Link href="/crm/sales" className="acq-link">See all</Link>}>{d.recent.length === 0 ? <p className="acq-sub">No sales yet.</p> : <ul className="crm-list">{d.recent.map((s) => <li key={s.id} className="crm-row"><div className="grow"><div><Link href={`/crm/sales/${s.id}`} style={{ fontWeight: 600 }}>{s.number}</Link> {s.customerName}</div><div className="acq-sub" style={{ fontSize: 12.5 }}>{day(s.at)}</div></div><State of={SALE_STATE} is={s.state} /><Money v={s.total} c={c} strong /></li>)}</ul>}</Card>
        {d.canExport && <Card title="Download as a spreadsheet"><p className="acq-sub" style={{ marginBottom: 10 }}>For the dates chosen above.</p><div className="crm-actions">{[['sales', 'Sales'], ['lines', 'Products sold'], ['invoices', 'Invoices'], ['payments', 'Payments'], ['receipts', 'Receipts'], ...(d.people ? [['commission', 'Commission']] : [])].map(([k, l]) => <a key={k} className="acq-btn acq-btn-sm" href={`/api/crm-core/sales-reports/export?report=${k}&${period}`}>{l}</a>)}</div></Card>}
      </div>}
    </>
  );
}

function Tile({ label, v, hint, href }: { label: string; v: string; hint: string; href?: string }) {
  return <div className="crm-kpi-plain"><span>{href ? <Link href={href} style={{ textDecoration: 'underline' }}>{label}</Link> : label}</span><b>{v}</b><small>{hint}</small></div>;
}
const Small = ({ label, v, href }: { label: string; v: string | number; href?: string }) => <div className="crm-stat crm-stat-small"><b>{typeof v === 'number' ? v.toLocaleString() : v}</b><span>{href ? <Link href={href} style={{ textDecoration: 'underline' }}>{label}</Link> : label}</span></div>;

const nameOf = (key: string) => (key.length === 7 ? new Date(`${key}-15T12:00:00`).toLocaleDateString([], { month: 'long', year: 'numeric' }) : day(`${key}T12:00:00`));
/** Two bars a day (or month): what was sold and what was received, on one scale. The same figures are in the table under it. */
function Chart({ rows, money }: { rows: Point[]; money: (v: string) => string }) {
  const [at, setAt] = useState<number | null>(null), max = Math.max(0, ...rows.flatMap((r) => [n(r.sold), n(r.collected)]));
  if (!max) return <p className="acq-sub">Nothing was sold or received in this period.</p>;
  const p = at === null ? null : rows[at], h = (v: string) => (n(v) > 0 ? `max(2px, ${(n(v) / max) * 100}%)` : '0');
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="crm-chart-key"><span><i style={{ background: '#9333ea' }} />Sold</span><span><i style={{ background: '#0d9488' }} />Received</span><span role="status" className="acq-sub" style={{ marginLeft: 'auto' }}>{p ? `${nameOf(p.date)}: sold ${money(p.sold)}, received ${money(p.collected)}` : `Highest: ${money(String(max))}`}</span></figcaption>
      <div style={{ overflowX: 'auto' }}><div className="crm-chart" role="group" aria-label="Sold and received over time. Use the arrow keys to read each one." tabIndex={0} onMouseLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setAt((i) => Math.max(0, Math.min(rows.length - 1, (i ?? (e.key === 'ArrowRight' ? -1 : rows.length)) + (e.key === 'ArrowRight' ? 1 : -1)))); } }}>
        {rows.map((r, i) => <div key={r.date} className={at === i ? 'on' : undefined} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)}><i style={{ height: h(r.sold), background: '#9333ea' }} /><i style={{ height: h(r.collected), background: '#0d9488' }} /></div>)}
      </div></div>
      <div className="acq-faint" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginTop: 4 }}><span>{nameOf(rows[0].date)}</span>{rows.length > 1 && <span>{nameOf(rows[rows.length - 1].date)}</span>}</div>
      <details style={{ marginTop: 8, fontSize: 13 }}><summary className="acq-sub" style={{ cursor: 'pointer' }}>Show as a table</summary><table className="crm-table"><thead><tr><th>Date</th><th className="num">Sold</th><th className="num">Received</th></tr></thead><tbody>{rows.filter((r) => some(r.sold) || some(r.collected)).map((r) => <tr key={r.date}><td>{nameOf(r.date)}</td><td className="num">{money(r.sold)}</td><td className="num">{money(r.collected)}</td></tr>)}</tbody></table></details>
    </figure>
  );
}
function Bars({ rows, money }: { rows: { key: string; label: string; hint?: string; v: string; href?: string }[]; money: (v: string) => string }) {
  const max = Math.max(0, ...rows.map((r) => n(r.v)));
  if (!rows.length) return <p className="acq-sub">Nothing in this period.</p>;
  return <ul className="crm-list">{rows.map((r) => <li key={r.key} style={{ padding: '7px 0' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13.5 }}><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{r.href ? <Link href={r.href} style={{ textDecoration: 'underline' }}>{r.label}</Link> : r.label}{r.hint && <span className="acq-faint" style={{ fontSize: 12.5 }}> · {r.hint}</span>}</span><b className="crm-money">{money(r.v)}</b></div>
    <div aria-hidden style={{ height: 6, borderRadius: 4, background: 'var(--brand-faint)', marginTop: 5 }}><div style={{ height: 6, borderRadius: 4, background: 'var(--brand)', width: max ? `${(Math.max(0, n(r.v)) / max) * 100}%` : 0 }} /></div></li>)}</ul>;
}
