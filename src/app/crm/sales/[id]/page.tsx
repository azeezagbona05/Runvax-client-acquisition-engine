'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { api, day, useApi, when } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, Kebab, Skeleton } from '@/components/acq/ui';
import { showMoney, showQty } from '@/lib/crm/sales/money';
import { unitPrice } from '@/lib/crm/sales/unitPrice';
import Files from '@/components/crm/sales/Files';
import Activity from '@/components/crm/sales/Activity';
import type { CreditRow } from '@/components/crm/sales/Credit';
import SaleForm, { type Can, type Existing, type SaleItem } from '@/components/crm/sales/SaleForm';
import { RecordPayment, Refund, type Payment } from '@/components/crm/sales/PaymentDialogs';
import { Ask, Dialog, INVOICE_STATE, Money, PAYMENT_KIND, PAYMENT_STATE, RECEIPT_KIND, SALE_STATE, SendDoc, some, State, today } from '@/components/crm/sales/ui';

interface Sale extends Omit<Existing, 'items'> { number: string; state: string; customerEmail: string | null; companyId: string | null; companyName: string | null; currency: string; subtotal: string; discountTotal: string; taxTotal: string; taxIncluded: string; taxLabel: string; total: string; paid: string; credited: string; refunded: string; outstanding: string; opportunityId: string | null; createdAt: string; createdById: string | null; updatedAt: string; updatedById: string | null; confirmedAt: string | null; confirmedById: string | null; cancelledAt: string | null; cancelledById: string | null; cancelReason: string | null; items: SaleItem[] }
interface Invoice { id: string; number: string | null; state: string; total: string; dueAt: string | null; sentAt: string | null; sentTo: string | null }
interface Receipt { id: string; number: string; kind: string; amount: string; issuedAt: string; sentAt: string | null; paymentId: string }
interface Data { sale: Sale; payments: Payment[]; invoices: Invoice[]; receipts: Receipt[]; credits: CreditRow[]; people: Record<string, string>; can: Can & { edit: boolean; editLines: boolean }; fixedBecause: string | null; contactOpen: boolean }
type Box = null | { is: 'pay' | 'cancel' | 'confirm' | 'invoice' } | { is: 'refund' | 'reverse' | 'reject'; payment: Payment } | { is: 'send'; receipt: Receipt };

export default function SalePage() {
  const { id } = useParams<{ id: string }>(), url = `/api/crm-core/sales/${id}`;
  const { data, error, reload } = useApi<Data>(url);
  const [editing, setEditing] = useState(false), [box, setBox] = useState<Box>(null), [err, setErr] = useState(''), [said, setSaid] = useState('');
  if (!data) return error ? <><Title title="Sale" right={<Link className="acq-btn" href="/crm/sales">← All sales</Link>} /><Err msg={error} /></> : <Skeleton h={240} />;
  const { sale: s, payments, invoices, receipts, credits, can, people } = data, c = s.currency;
  const act = async (to: string, body: object, ok: string, method = 'PATCH') => { const r = await api(to, { method, body }); if (!r.ok) { setErr(r.error); return r.error; } setErr(''); setSaid(ok); reload(); };
  const live = invoices.find((i) => i.state !== 'cancelled'), by = (who: string | null, at: string | null, did: string) => (at ? `${did} ${when(at)}${who ? ` by ${people[who] ?? 'somebody'}` : ''}` : '');
  const shut = () => setBox(null);
  if (editing) return <><Title title={`Change sale ${s.number}`} /><SaleForm sale={s} done={() => { setEditing(false); setSaid('Saved.'); reload(); }} cancel={() => { setEditing(false); reload(); }} /></>;
  const open = s.status === 'draft' || s.status === 'pending', waiting = payments.filter((p) => p.status === 'recorded');
  return (
    <>
      <Title title={`Sale ${s.number}`} sub={`${s.customerName} · ${day(s.saleDate)}`} right={<Link className="acq-btn" href="/crm/sales">← All sales</Link>} />
      <Err msg={err} />
      {said && <p role="status" className="crm-ok">{said}</p>}
      <div className="crm-actions" style={{ marginBottom: 16, alignItems: 'center' }}>
        <State of={SALE_STATE} is={s.state} />
        {open && can.create && <button type="button" className="acq-btn acq-btn-primary" disabled={!s.items.length} onClick={() => setBox({ is: 'confirm' })}>Confirm the sale</button>}
        {s.status === 'draft' && can.create && s.items.length > 0 && <button type="button" className="acq-btn" onClick={() => void act(url, { action: 'status', to: 'pending' }, 'Marked as pending.')}>Mark as pending</button>}
        {s.status === 'pending' && can.create && <button type="button" className="acq-btn" onClick={() => void act(url, { action: 'status', to: 'draft' }, 'Back to a draft.')}>Back to draft</button>}
        {s.status === 'confirmed' && can.record && some(s.outstanding) && <button type="button" className="acq-btn acq-btn-primary" onClick={() => setBox({ is: 'pay' })}>Record a payment</button>}
        {s.status === 'confirmed' && can.invoice && !live && <button type="button" className="acq-btn" onClick={() => setBox({ is: 'invoice' })}>Create invoice</button>}
        {can.edit && can.editLines && <button type="button" className="acq-btn" onClick={() => { setSaid(''); setEditing(true); }}>Change</button>}
        {can.cancel && s.status !== 'cancelled' && <button type="button" className="acq-btn acq-btn-danger" onClick={() => setBox({ is: 'cancel' })}>Cancel sale</button>}
      </div>
      {s.status === 'cancelled' && <p className="crm-note">{by(s.cancelledById, s.cancelledAt, 'Cancelled')}: {s.cancelReason}</p>}
      {waiting.length > 0 && <p className="crm-note">{waiting.length === 1 ? 'A payment is' : `${waiting.length} payments are`} waiting to be confirmed and {waiting.length === 1 ? 'does' : 'do'} not count yet.</p>}
      <div className="crm-cols">
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <Card title="What was sold">
            {s.items.length === 0 ? <p className="acq-sub">Nothing added yet.</p> : <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt">
              <thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Price each</th><th className="num">Discount</th><th className="num">Total</th></tr></thead>
              <tbody>{s.items.map((i) => (
                <tr key={i.id}>
                  <td data-primary><b>{i.name}</b>{i.sku && <span className="acq-faint" style={{ fontSize: 12.5 }}> {i.sku}</span>}{i.description && <div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'pre-line' }}>{i.description}</div>}{some(i.tax) && <div className="acq-faint" style={{ fontSize: 12.5 }}>{s.taxLabel} {showQty(i.taxRate)}%: {showMoney(i.tax, c)}{i.taxInclusive ? ', in the price' : ''}</div>}{i.unitCost && <div className="acq-faint" style={{ fontSize: 12.5 }}>Cost {unitPrice(i.unitCost, c)} each</div>}</td>
                  <td data-label="Quantity" className="num">{showQty(i.quantity)} {i.unitName.toLowerCase()}</td>
                  <td data-label="Price each" className="num"><span className="crm-money">{unitPrice(i.unitPrice, c)}</span></td>
                  <td data-label="Discount" className="num">{some(i.discount) ? <Money v={i.discount} c={c} /> : '—'}</td>
                  <td data-label="Total" className="num"><Money v={i.total} c={c} strong /></td>
                </tr>))}</tbody></table></div>}
            {data.fixedBecause && s.status !== 'cancelled' && can.edit && <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 10 }}>{data.fixedBecause}</p>}
          </Card>
          <Card title="Payments">
            {payments.length === 0 ? <p className="acq-sub">{s.status === 'confirmed' ? 'Nothing has been paid yet.' : 'Confirm the sale to record payments for it.'}</p> : <ul className="crm-list">{payments.map((p) => {
              const rc = receipts.find((r) => r.paymentId === p.id);
              const items = [
                ...(rc ? [{ label: `Open receipt ${rc.number}`, href: `/crm/receipts/${rc.id}` }] : p.status === 'confirmed' && can.receipt ? [{ label: 'Issue the receipt', onClick: () => void act(`/api/crm-core/payments/${p.id}`, { action: 'receipt' }, 'Receipt issued.') }] : []),
                ...(rc && can.receipt ? [{ label: 'Send the receipt', onClick: () => setBox({ is: 'send', receipt: rc }) }] : []),
                ...(can.refund && p.status === 'confirmed' && s.status !== 'cancelled' ? [...(p.kind === 'payment' ? [{ label: 'Refund', onClick: () => setBox({ is: 'refund', payment: p }) }] : []), ...(p.kind !== 'reversal' ? [{ label: 'Reverse: it was a mistake', danger: true, onClick: () => setBox({ is: 'reverse', payment: p }) }] : [])] : []),
              ];
              return (
                <li key={p.id} className="crm-row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <div className="grow" style={{ minWidth: 180 }}><div><b>{PAYMENT_KIND[p.kind]} {p.number}</b></div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{p.methodLabel} · {day(p.paidAt)}{p.reference ? ` · ref. ${p.reference}` : ''}{p.recordedById ? ` · recorded by ${people[p.recordedById]}` : ''}{p.confirmedById && p.confirmedById !== p.recordedById ? `, confirmed by ${people[p.confirmedById]}` : ''}</div>{(p.rejectReason || p.notes) && <div className="acq-faint" style={{ fontSize: 12.5, whiteSpace: 'normal' }}>{p.rejectReason || p.notes}</div>}</div>
                  <div style={{ textAlign: 'right' }}><div style={{ marginBottom: 4 }}>{p.kind === 'refund' ? '−' : ''}<Money v={p.amount} c={c} strong /></div><State of={PAYMENT_STATE} is={p.status} /></div>
                  {p.status === 'recorded' && can.confirm ? <div className="crm-actions"><button type="button" className="acq-btn acq-btn-sm acq-btn-primary" onClick={() => void act(`/api/crm-core/payments/${p.id}`, { action: 'confirm' }, 'Payment confirmed.')}>Confirm</button><button type="button" className="acq-btn acq-btn-sm" onClick={() => setBox({ is: 'reject', payment: p })}>Reject</button></div> : items.length > 0 && <Kebab label={`Options for ${p.number}`} items={items} />}
                </li>);
            })}</ul>}
          </Card>
          <Card title="Invoices and receipts">
            {invoices.length + receipts.length + credits.length === 0 ? <p className="acq-sub">None yet. A receipt is made when a payment is confirmed.</p> : <ul className="crm-list">
              {invoices.map((i) => <li key={i.id} className="crm-row"><div className="grow"><div><Link href={`/crm/invoices/${i.id}`} style={{ fontWeight: 600 }}>{i.number ? `Invoice ${i.number}` : 'Draft invoice'}</Link></div><div className="acq-sub" style={{ fontSize: 13 }}>{[i.dueAt && !['paid', 'cancelled', 'draft'].includes(i.state) && `Due ${day(i.dueAt)}`, i.sentAt && `sent ${day(i.sentAt)}`].filter(Boolean).join(' · ')}</div></div><State of={INVOICE_STATE} is={i.state} /></li>)}
              {credits.map((n) => <li key={n.id} className="crm-row"><div className="grow"><div><Link href={`/crm/credit-notes/${n.id}`} style={{ fontWeight: 600 }}>Credit note {n.number}</Link></div><div className="acq-sub" style={{ fontSize: 13 }}>{n.status === 'cancelled' ? 'Cancelled' : n.reason}</div></div><span className="crm-money">{n.status === 'issued' ? '−' : ''}<Money v={n.amount} c={c} /></span></li>)}
              {receipts.map((r) => <li key={r.id} className="crm-row"><div className="grow"><div><Link href={`/crm/receipts/${r.id}`} style={{ fontWeight: 600 }}>{RECEIPT_KIND[r.kind]} {r.number}</Link></div><div className="acq-sub" style={{ fontSize: 13 }}>{day(r.issuedAt)}{r.sentAt ? ` · sent ${day(r.sentAt)}` : ''}</div></div><Money v={r.amount} c={c} /></li>)}
            </ul>}
          </Card>
          <Files saleId={s.id} canShare={can.share && !!s.contactId} canAdd={can.create || can.invoice} />
          <Activity saleId={s.id} changed={`${s.updatedAt}:${payments.length}:${receipts.map((r) => r.sentAt).join()}:${invoices.map((i) => `${i.state}${i.sentAt}${i.dueAt}`).join()}:${credits.map((n) => n.status).join()}:${payments.map((p) => p.status).join()}`} />
        </div>
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <Card title="Money">
            <dl className="crm-sum">
              <div><dt>Subtotal</dt><dd><Money v={s.subtotal} c={c} /></dd></div>
              {some(s.discountTotal) && <div><dt>Discount</dt><dd>−<Money v={s.discountTotal} c={c} /></dd></div>}
              {some(s.taxTotal) && <div><dt>{s.taxLabel}{s.taxIncluded === s.taxTotal ? ' (in the prices)' : ''}</dt><dd><Money v={s.taxTotal} c={c} /></dd></div>}
              <div className="total"><dt>Total</dt><dd><Money v={s.total} c={c} /></dd></div>
              {s.confirmedAt && <>{some(s.credited) && <div><dt>Credited</dt><dd>−<Money v={s.credited} c={c} /></dd></div>}<div><dt>Received</dt><dd><Money v={s.paid} c={c} /></dd></div>{some(s.refunded) && <div><dt>Refunded</dt><dd>−<Money v={s.refunded} c={c} /></dd></div>}{s.status === 'confirmed' && <div><dt>Left to pay</dt><dd><Money v={s.outstanding} c={c} strong /></dd></div>}</>}
            </dl>
          </Card>
          <Card title="Details">
            <dl className="crm-sum" style={{ fontSize: 14 }}>
              <div><dt>Customer</dt><dd style={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{s.contactId && data.contactOpen ? <Link href={`/crm/contacts/${s.contactId}`} style={{ fontWeight: 600, textDecoration: 'underline' }}>{s.customerName}</Link> : s.customerName}</dd></div>
              {s.companyName && <div><dt>Company</dt><dd style={{ textAlign: 'right' }}>{s.companyId ? <Link href={`/crm/companies/${s.companyId}`} style={{ textDecoration: 'underline' }}>{s.companyName}</Link> : s.companyName}</dd></div>}
              <div><dt>Salesperson</dt><dd>{s.salespersonId ? people[s.salespersonId] : 'Nobody'}</dd></div>
              {s.opportunityId && <div><dt>From</dt><dd><Link href={`/crm/pipeline/${s.opportunityId}`} style={{ textDecoration: 'underline' }}>An opportunity</Link></dd></div>}
            </dl>
            {s.customerNote && <p style={{ marginTop: 12, fontSize: 13.5, whiteSpace: 'pre-line' }}><b>For the customer</b><br />{s.customerNote}</p>}
            {s.notes && <p style={{ marginTop: 12, fontSize: 13.5, whiteSpace: 'pre-line' }}><b>For your team only</b><br />{s.notes}</p>}
            <p className="acq-faint" style={{ marginTop: 12, fontSize: 12.5 }}>{[by(s.createdById, s.createdAt, 'Created'), by(s.confirmedById, s.confirmedAt, 'Confirmed'), s.updatedAt !== s.createdAt ? by(s.updatedById, s.updatedAt, 'Last changed') : ''].filter(Boolean).map((t) => <span key={t} style={{ display: 'block' }}>{t}</span>)}</p>
          </Card>
        </div>
      </div>

      {box?.is === 'confirm' && <Ask title={`Confirm sale ${s.number}?`} body={<>The customer agreed to <Money v={s.total} c={c} strong />. It counts as revenue from now on, and a confirmed sale can only be cancelled, not deleted.</>} label="Confirm" close={shut} run={async () => act(url, { action: 'status', to: 'confirmed' }, 'Sale confirmed.')} />}
      {box?.is === 'cancel' && <Ask title={`Cancel sale ${s.number}?`} body="The sale stays on record as cancelled, and its invoice is cancelled with it. This cannot be undone." reason="Why" label="Cancel the sale" danger close={shut} run={async (reason) => act(url, { action: 'cancel', reason }, 'Sale cancelled.')} />}
      {box?.is === 'pay' && <RecordPayment saleId={s.id} left={s.outstanding} currency={c} close={shut} done={(t) => { setSaid(t); setErr(''); reload(); }} />}
      {box?.is === 'refund' && <Refund payment={box.payment} close={shut} done={(t) => { setSaid(t); setErr(''); reload(); }} />}
      {box?.is === 'reverse' && <Ask title={`Reverse ${PAYMENT_KIND[box.payment.kind].toLowerCase()} ${box.payment.number}?`} body="Use this when it was entered by mistake. If money really went back to the customer, record a refund instead. The original entry and its receipt stay on record, marked as reversed." reason="Why" label="Reverse it" danger close={shut} run={async (reason) => act(`/api/crm-core/payments/${box.payment.id}`, { action: 'reverse', reason }, 'Reversed.')} />}
      {box?.is === 'reject' && <Ask title={`Reject payment ${box.payment.number}?`} body="It stays on record as rejected and never counts." reason="Why" label="Reject it" danger close={shut} run={async (reason) => act(`/api/crm-core/payments/${box.payment.id}`, { action: 'reject', reason }, 'Payment rejected.')} />}
      {box?.is === 'send' && <SendDoc url={`/api/crm-core/receipts/${box.receipt.id}`} action="send" title={`Send receipt ${box.receipt.number}`} email={s.customerEmail} close={shut} done={(to) => { setSaid(`Sent to ${to}.`); reload(); }} />}
      {box?.is === 'invoice' && <NewInvoice saleId={s.id} close={shut} done={(t) => { setSaid(t); reload(); }} />}
    </>
  );
}

function NewInvoice({ saleId, close, done }: { saleId: string; close: () => void; done: (said: string) => void }) {
  const [dueAt, setDue] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async (issue: boolean) => { setBusy(true); const r = await api<{ number: string | null }>('/api/crm-core/invoices', { method: 'POST', body: { saleId, issue, ...(dueAt ? { dueAt } : {}) } }); setBusy(false); if (r.ok) { done(issue ? `Invoice ${r.j.number} issued. Open it to send it.` : 'Draft invoice made.'); close(); } else setErr(r.error); };
  return (
    <Dialog title="Create an invoice" close={close} busy={busy}>
      <div className="crm-form">
        <Err msg={err} />
        <label>Due date (optional)<input className="acq-input" type="date" min={today()} value={dueAt} onChange={(e) => setDue(e.target.value)} /></label>
        <p className="acq-sub" style={{ fontSize: 13 }}>Left empty, it is due after the number of days in your document settings. Issuing gives it its number; what was sold is then fixed.</p>
        <div className="crm-actions"><button type="button" className="acq-btn acq-btn-primary" disabled={busy} onClick={() => void go(true)}>Issue it now</button><button type="button" className="acq-btn" disabled={busy} onClick={() => void go(false)}>Save as a draft</button><button type="button" className="acq-btn" disabled={busy} onClick={close}>Cancel</button></div>
      </div>
    </Dialog>
  );
}
