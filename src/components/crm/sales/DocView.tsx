'use client';
import { decStr, minor, showMoney, showQty } from '@/lib/crm/sales/money';
import { unitPrice } from '@/lib/crm/sales/unitPrice';
import { paidBefore, type DocSnapshot } from '@/lib/crm/sales/docTypes';
import { some } from './ui';

const at = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
/** What the invoice or receipt says, on screen. The PDF is made from the same record. */
export default function DocView({ doc: d, type, money }: { doc: DocSnapshot; type: 'invoice' | 'receipt' | 'credit'; /** What has been paid since an invoice was issued, and when it is due by now. */ money?: { paid: string; credited: string; refunded: string; outstanding: string; dueAt: string | null } }) {
  const b = d.business, m = (v: string) => showMoney(v, d.currency), p = d.payment, cn = d.credit, before = p ? paidBefore(p, (x, y) => decStr(minor(x, 3) - minor(y, 3), 3)) : null, due = d.dueAt && at(d.dueAt, d.timezone), now = money?.dueAt && at(money.dueAt, d.timezone);
  return (
    <section className="acq-card acq-card-pad crm-doc">
      <div className="crm-doc-head">
        <div><h2 className="acq-title">{b.name}</h2>{[b.address, b.email, b.phone, b.website, b.taxId ? `${b.taxLabel} no. ${b.taxId}` : null].filter(Boolean).map((t) => <div key={t} className="acq-sub" style={{ fontSize: 13, whiteSpace: 'pre-line' }}>{t}</div>)}</div>
        <div style={{ textAlign: 'right' }}><b style={{ fontSize: 17 }}>{type === 'invoice' ? 'Invoice' : type === 'credit' ? 'Credit note' : p?.kind === 'refund' ? 'Refund receipt' : p?.kind === 'reversal' ? 'Reversal record' : 'Receipt'}</b><div className="acq-sub" style={{ fontSize: 13 }}>{d.number ?? 'Draft'}<br />Sale {d.saleNumber}{d.issuedAt && <><br />Issued {at(d.issuedAt, d.timezone)}</>}{due && <><br />Due {due}</>}{due && now && now !== due && <><br /><b>Now due {now}</b></>}{d.replaces && <><br />Replaces {d.replaces}</>}</div></div>
      </div>
      <p style={{ marginBottom: 16 }}><span className="acq-faint" style={{ fontSize: 12.5 }}>For</span><br /><b>{d.customer.name}</b>{[d.customer.company, d.customer.address, d.customer.email, d.customer.phone].filter(Boolean).map((t) => <span key={t} className="acq-sub" style={{ display: 'block', fontSize: 13 }}>{t}</span>)}</p>
      {p && <dl className="crm-sum" style={{ marginBottom: 18 }}>
        <div className="total" style={{ borderTop: 0 }}><dt>{p.kind === 'receipt' ? 'Amount received' : p.kind === 'refund' ? 'Amount refunded' : 'Amount reversed'}</dt><dd className="crm-money">{m(p.amount)}</dd></div>
        <div><dt>Date</dt><dd>{at(p.paidAt, d.timezone)}</dd></div><div><dt>Method</dt><dd>{p.method}</dd></div>
        {p.reference && <div><dt>Reference</dt><dd style={{ overflowWrap: 'anywhere' }}>{p.reference}</dd></div>}
        <div><dt>Payment number</dt><dd>{p.number}</dd></div>{p.of && <div><dt>For payment</dt><dd>{p.of}{p.ofReceipt ? ` (receipt ${p.ofReceipt})` : ''}</dd></div>}
        {p.invoice && <div><dt>Invoice</dt><dd>{p.invoice}</dd></div>}{p.reason && <div><dt>Reason</dt><dd style={{ textAlign: 'right' }}>{p.reason}</dd></div>}
      </dl>}
      {cn && <dl className="crm-sum" style={{ marginBottom: 18 }}>
        <div className="total" style={{ borderTop: 0 }}><dt>Taken off what is owed</dt><dd className="crm-money">{m(cn.amount)}</dd></div>
        {some(cn.tax) && <div><dt>Includes {b.taxLabel} of</dt><dd className="crm-money">{m(cn.tax)}</dd></div>}<div><dt>On invoice</dt><dd>{cn.invoice}</dd></div><div><dt>Reason</dt><dd style={{ textAlign: 'right' }}>{cn.reason}</dd></div>
      </dl>}
      <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt">
        <thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Price each</th><th className="num">Total</th></tr></thead>
        <tbody>{d.lines.map((l, i) => <tr key={i}><td data-primary><b>{l.name}</b>{l.description && <div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'pre-line' }}>{l.description}</div>}</td><td data-label="Quantity" className="num">{showQty(l.quantity)} {l.unit.toLowerCase()}</td><td data-label="Price each" className="num"><span className="crm-money">{unitPrice(l.unitPrice, d.currency)}</span></td><td data-label="Total" className="num"><span className="crm-money">{m(l.total)}</span></td></tr>)}</tbody>
      </table></div>
      <dl className="crm-sum" style={{ margin: '14px 0 0 auto', maxWidth: 320 }}>
        {some(d.discountTotal) && <div><dt>Discount</dt><dd className="crm-money">−{m(d.discountTotal)}</dd></div>}
        {some(d.taxTotal) && <div><dt>{b.taxLabel}{d.taxIncluded === d.taxTotal ? ' (in the prices)' : ''}</dt><dd className="crm-money">{m(d.taxTotal)}</dd></div>}
        <div className="total"><dt>{cn ? 'Invoice total' : 'Total'}</dt><dd className="crm-money">{m(d.total)}</dd></div>
        {cn && <><div><dt>Credited to date</dt><dd className="crm-money">−{m(cn.creditedToDate)}</dd></div>{some(cn.paidToDate) && <div><dt>Paid to date</dt><dd className="crm-money">{m(cn.paidToDate)}</dd></div>}<div><dt>Left to pay</dt><dd className="crm-money" style={{ fontWeight: 700 }}>{m(cn.balance)}</dd></div></>}
        {p && <>{some(p.credited) && <div><dt>Credited</dt><dd className="crm-money">−{m(p.credited!)}</dd></div>}{before !== null && <><div><dt>Paid before this</dt><dd className="crm-money">{m(before)}</dd></div><div><dt>This payment</dt><dd className="crm-money">{m(p.amount)}</dd></div></>}<div><dt>Paid to date</dt><dd className="crm-money">{m(p.paidToDate)}</dd></div>{some(p.refundedToDate) && <div><dt>Refunded to date</dt><dd className="crm-money">{m(p.refundedToDate)}</dd></div>}<div><dt>Left to pay</dt><dd className="crm-money">{m(p.balance)}</dd></div></>}
        {money && some(money.credited) && <div><dt>Credited</dt><dd className="crm-money">−{m(money.credited)}</dd></div>}{money && some(money.paid) && <div><dt>Paid so far</dt><dd className="crm-money">{m(money.paid)}</dd></div>}{money && some(money.refunded) && <div><dt>Refunded</dt><dd className="crm-money">−{m(money.refunded)}</dd></div>}
        {money && <div><dt>Left to pay</dt><dd className="crm-money" style={{ fontWeight: 700 }}>{m(money.outstanding)}</dd></div>}
      </dl>
      {[d.note, type === 'invoice' ? b.paymentInstructions : null, b.footer].filter(Boolean).map((t, i) => <p key={i} className="acq-sub" style={{ marginTop: 16, fontSize: 13.5, whiteSpace: 'pre-line' }}>{t}</p>)}
      {type === 'invoice' && b.terms && <div style={{ marginTop: 18 }}><b style={{ fontSize: 13.5 }}>Terms and conditions</b><p className="acq-sub" style={{ fontSize: 13, whiteSpace: 'pre-line' }}>{b.terms}</p></div>}
    </section>
  );
}
