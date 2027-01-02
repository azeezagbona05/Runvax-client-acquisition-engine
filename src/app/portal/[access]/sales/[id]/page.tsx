'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, Skeleton } from '@/components/acq/ui';
import { showQty } from '@/lib/crm/sales/money';
import { unitPrice } from '@/lib/crm/sales/unitPrice';
import { INVOICE_STATE, Money, RECEIPT_KIND, some, State } from '@/components/crm/sales/ui';
import { on, useAsk } from '@/components/portal/client';
import { PAY, Progress, SALE, usePortal, type InvoiceRow, type SaleRow } from '@/components/portal/parts';

interface Sale extends SaleRow { subtotal: string; discountTotal: string; taxTotal: string; taxIncluded: string; taxLabel: string; note: string | null; items: { name: string; description: string | null; sku: string | null; quantity: string; unit: string; unitPrice: string; discount: string; tax: string; total: string }[] }
interface Data { sale: Sale; invoices: InvoiceRow[]; payments: { id: string; number: string; kind: string; status: string; amount: string; currency: string; methodLabel: string; reference: string | null; paidAt: string; receipt: { id: string; number: string } | null }[]; credits: { id: string; number: string; status: string; amount: string; currency: string; reason: string; issuedAt: string }[] }
export default function PurchasePage() {
  const { id: account, home: h } = usePortal(), { id } = useParams<{ id: string }>(), { data, error } = useAsk<Data>(`/api/portal/${account}/sales/${encodeURIComponent(id)}`), s = data?.sale;
  const doc = (kind: string, x: string, l: string) => <a href={`/api/portal/${account}/${kind}/${x}`} target="_blank" rel="noopener" style={{ fontWeight: 600, textDecoration: 'underline' }}>{l}</a>, save = (kind: string, x: string, l: string) => <a className="acq-btn acq-btn-sm" href={`/api/portal/${account}/${kind}/${x}?download=1`} aria-label={`Download ${l}`}>Download</a>;
  const line = (l: string, v: string, minus = false) => <div><dt>{l}</dt><dd>{minus ? '−' : ''}<Money v={v} c={s!.currency} /></dd></div>;
  return (
    <>
      <p style={{ marginBottom: 10 }}><Link className="acq-link" href={`/portal/${account}/sales`}>← All purchases</Link></p>
      {error ? <p role="alert" className="crm-err">{error}</p> : !s ? <Skeleton h={240} /> : <>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}><h1 className="acq-page-title">Purchase {s.number}</h1><State of={SALE} is={s.state} /><span className="acq-sub">{on(s.date, h.timezone)}</span></div>
        <div style={{ maxWidth: 420, marginBottom: 16 }}><Progress s={s} /></div>
        <Card>
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Price each</th><th className="num">Total</th></tr></thead><tbody>{s.items.map((i, n) => <tr key={n}><td data-primary><b>{i.name}</b>{i.description && <div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'pre-line' }}>{i.description}</div>}</td><td data-label="Quantity" className="num">{showQty(i.quantity)} {i.unit.toLowerCase()}</td><td data-label="Price each" className="num"><span className="crm-money">{unitPrice(i.unitPrice, s.currency)}</span></td><td data-label="Total" className="num"><Money v={i.total} c={s.currency} strong /></td></tr>)}</tbody></table></div>
          <dl className="crm-sum" style={{ margin: '14px 0 0 auto', maxWidth: 320 }}>{some(s.discountTotal) && line('Discount', s.discountTotal, true)}{some(s.taxTotal) && line(`${s.taxLabel}${s.taxIncluded === s.taxTotal ? ' (in the prices)' : ''}`, s.taxTotal)}<div className="total"><dt>Total</dt><dd><Money v={s.total} c={s.currency} /></dd></div>{some(s.credited) && line('Credited to you', s.credited, true)}{line('Paid', s.paid)}{some(s.refunded) && line('Refunded to you', s.refunded)}{s.state !== 'cancelled' && line('Left to pay', s.outstanding)}</dl>
          {s.note && <p className="acq-sub" style={{ marginTop: 16, whiteSpace: 'pre-line' }}>{s.note}</p>}
        </Card>
        <div className="crm-cols" style={{ marginTop: 16 }}>
          <Card title="Payments and receipts">{data!.payments.length === 0 ? <p className="acq-sub">Nothing paid yet.</p> : <ul className="crm-list">{data!.payments.map((p) => <li key={p.id} className="crm-row" style={{ flexWrap: 'wrap' }}><div className="grow" style={{ minWidth: 170 }}><div><b>{p.kind === 'refund' ? 'Refund to you' : p.kind === 'reversal' ? 'Correction' : 'Payment'} {p.number}</b></div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{[p.methodLabel, on(p.paidAt, h.timezone), p.reference && `ref. ${p.reference}`].filter(Boolean).join(' · ')}</div>{p.receipt && <div style={{ fontSize: 13 }}>{doc('receipts', p.receipt.id, `${RECEIPT_KIND[p.kind === 'payment' ? 'receipt' : p.kind]} ${p.receipt.number}`)}</div>}</div><State of={PAY} is={p.status} /><Money v={p.amount} c={p.currency} strong />{p.receipt && save('receipts', p.receipt.id, p.receipt.number)}</li>)}</ul>}</Card>
          <Card title="Invoices">{data!.invoices.length + data!.credits.length === 0 ? <p className="acq-sub">No invoice yet.</p> : <ul className="crm-list">{data!.invoices.map((i) => <li key={i.id} className="crm-row" style={{ flexWrap: 'wrap' }}><div className="grow"><div>{doc('invoices', i.id, `Invoice ${i.number}`)}</div><div className="acq-sub" style={{ fontSize: 13 }}>{i.dueAt && i.state !== 'cancelled' ? `Due ${on(i.dueAt, h.timezone)}` : on(i.issuedAt, h.timezone)}</div></div><State of={INVOICE_STATE} is={i.state} />{save('invoices', i.id, i.number)}</li>)}{data!.credits.map((c) => <li key={c.id} className="crm-row" style={{ flexWrap: 'wrap' }}><div className="grow"><div>{doc('credits', c.id, `Credit note ${c.number}`)}</div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{c.status === 'cancelled' ? 'Cancelled' : c.reason}</div></div><Money v={c.amount} c={c.currency} />{save('credits', c.id, c.number)}</li>)}</ul>}</Card>
        </div>
        <p style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}><Link className="acq-btn acq-btn-sm" href={`/portal/${account}/messages?about=${encodeURIComponent(`purchase ${s.number}`)}`}>Ask about this purchase</Link></p></>}
    </>
  );
}
