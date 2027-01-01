'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, Skeleton } from '@/components/acq/ui';
import { showQty } from '@/lib/crm/sales/money';
import { unitPrice } from '@/lib/crm/sales/unitPrice';
import { Money, some, State } from '@/components/crm/sales/ui';
import { on, useAsk } from '@/components/portal/client';
import { SALE, usePortal, type SaleRow } from '@/components/portal/parts';

interface Sale extends SaleRow { subtotal: string; discountTotal: string; taxTotal: string; taxIncluded: string; taxLabel: string; note: string | null; items: { name: string; description: string | null; sku: string | null; quantity: string; unit: string; unitPrice: string; discount: string; tax: string; total: string }[] }
export default function PurchasePage() {
  const { id: account, home: h } = usePortal(), { id } = useParams<{ id: string }>(), { data, error } = useAsk<{ sale: Sale }>(`/api/portal/${account}/sales/${encodeURIComponent(id)}`), s = data?.sale;
  const line = (l: string, v: string, minus = false) => <div><dt>{l}</dt><dd>{minus ? '−' : ''}<Money v={v} c={s!.currency} /></dd></div>;
  return (
    <>
      <p style={{ marginBottom: 10 }}><Link className="acq-link" href={`/portal/${account}/sales`}>← All purchases</Link></p>
      {error ? <p role="alert" className="crm-err">{error}</p> : !s ? <Skeleton h={240} /> : <>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}><h1 className="acq-page-title">Purchase {s.number}</h1><State of={SALE} is={s.state} /><span className="acq-sub">{on(s.date, h.timezone)}</span></div>
        <Card>
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Price each</th><th className="num">Total</th></tr></thead><tbody>{s.items.map((i, n) => <tr key={n}><td data-primary><b>{i.name}</b>{i.description && <div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'pre-line' }}>{i.description}</div>}</td><td data-label="Quantity" className="num">{showQty(i.quantity)} {i.unit.toLowerCase()}</td><td data-label="Price each" className="num"><span className="crm-money">{unitPrice(i.unitPrice, s.currency)}</span></td><td data-label="Total" className="num"><Money v={i.total} c={s.currency} strong /></td></tr>)}</tbody></table></div>
          <dl className="crm-sum" style={{ margin: '14px 0 0 auto', maxWidth: 320 }}>{some(s.discountTotal) && line('Discount', s.discountTotal, true)}{some(s.taxTotal) && line(`${s.taxLabel}${s.taxIncluded === s.taxTotal ? ' (in the prices)' : ''}`, s.taxTotal)}<div className="total"><dt>Total</dt><dd><Money v={s.total} c={s.currency} /></dd></div>{line('Paid', s.paid)}{some(s.refunded) && line('Refunded to you', s.refunded)}{s.state !== 'cancelled' && line('Left to pay', s.outstanding)}</dl>
          {s.note && <p className="acq-sub" style={{ marginTop: 16, whiteSpace: 'pre-line' }}>{s.note}</p>}
        </Card>
        <p style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}><Link className="acq-btn acq-btn-sm" href={`/portal/${account}/invoices`}>Invoices</Link><Link className="acq-btn acq-btn-sm" href={`/portal/${account}/receipts`}>Receipts</Link><Link className="acq-btn acq-btn-sm" href={`/portal/${account}/messages`}>Ask about this purchase</Link></p></>}
    </>
  );
}
