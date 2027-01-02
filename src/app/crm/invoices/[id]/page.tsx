'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api, day, useApi, when } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import type { DocSnapshot } from '@/lib/crm/sales/docTypes';
import Activity from '@/components/crm/sales/Activity';
import CreditDialog, { type CreditRow } from '@/components/crm/sales/Credit';
import DocView from '@/components/crm/sales/DocView';
import { RecordPayment } from '@/components/crm/sales/PaymentDialogs';
import { Ask, Buttons, Dialog, INVOICE_STATE, Money, SendDoc, State, today } from '@/components/crm/sales/ui';

interface Data { invoice: { id: string; saleId: string; number: string | null; state: string; paid: string; credited: string; refunded: string; createdById: string | null; issuedById: string | null; issuedAt: string | null; cancelledById: string | null; cancelledAt: string | null; customerEmail: string | null; outstanding: string; currency: string; dueAt: string | null; sentAt: string | null; sentTo: string | null; remindedAt: string | null; reminders: number; cancelReason: string | null; saleNumber: string }; doc: DocSnapshot; replaces: Link2 | null; replacedBy: Link2 | null; credits: CreditRow[]; people: Record<string, string>; can: { manage: boolean; record: boolean; credit: boolean } }
interface Link2 { id: string; number: string | null }

export default function InvoicePage() {
  const router = useRouter(), { id } = useParams<{ id: string }>(), url = `/api/crm-core/invoices/${id}`;
  const { data, error, reload } = useApi<Data>(url);
  const [box, setBox] = useState(''), [err, setErr] = useState(''), [said, setSaid] = useState('');
  if (!data) return error ? <><Title title="Invoice" right={<Link className="acq-btn" href="/crm/invoices">← All invoices</Link>} /><Err msg={error} /></> : <Skeleton h={320} />;
  const { invoice: i, doc, can, people, credits } = data, owed = ['issued', 'partially_paid', 'overdue'].includes(i.state), shut = () => setBox('');
  const act = async (body: object, ok: string) => { const r = await api(url, { method: 'PATCH', body }); if (!r.ok) { setErr(r.error); return r.error; } setErr(''); setSaid(ok); reload(); };
  return (
    <>
      <Title title={i.number ? `Invoice ${i.number}` : 'Draft invoice'} sub={doc.customer.name} right={<Link className="acq-btn" href="/crm/invoices">← All invoices</Link>} />
      <Err msg={err} />
      {said && <p role="status" className="crm-ok">{said}</p>}
      <div className="crm-actions" style={{ marginBottom: 14, alignItems: 'center' }}>
        <State of={INVOICE_STATE} is={i.state} />
        {can.manage && i.state === 'draft' && <button type="button" className="acq-btn acq-btn-primary" onClick={() => setBox('issue')}>Issue it</button>}
        {can.manage && i.number && i.state !== 'cancelled' && <button type="button" className={`acq-btn${i.sentAt ? '' : ' acq-btn-primary'}`} onClick={() => setBox('send')}>{i.sentAt ? 'Send again' : 'Send to the customer'}</button>}
        {can.manage && owed && <button type="button" className="acq-btn" onClick={() => setBox('remind')}>Send a reminder</button>}
        {can.record && owed && <button type="button" className="acq-btn" onClick={() => setBox('pay')}>Record a payment</button>}
        <a className="acq-btn" href={`${url}/pdf`} target="_blank" rel="noopener">Open PDF to print</a>
        <a className="acq-btn" href={`${url}/pdf?download=1`}>Download PDF</a>
        {can.manage && owed && <button type="button" className="acq-btn" onClick={() => setBox('due')}>Change due date</button>}
        {can.credit && owed && <button type="button" className="acq-btn" onClick={() => setBox('credit')}>Credit note</button>}
        {can.manage && i.number && i.state !== 'cancelled' && <button type="button" className="acq-btn" onClick={() => setBox('revise')}>Correct it</button>}
        {can.manage && i.state !== 'cancelled' && <button type="button" className="acq-btn acq-btn-danger" onClick={() => setBox('cancel')}>Cancel invoice</button>}
      </div>
      {i.cancelledAt && <p className="crm-note">Cancelled {when(i.cancelledAt)}{i.cancelledById ? ` by ${people[i.cancelledById]}` : ''}: {i.cancelReason}{data.replacedBy && <>. Replaced by <Link href={`/crm/invoices/${data.replacedBy.id}`} style={{ textDecoration: 'underline' }}>{data.replacedBy.number ? `invoice ${data.replacedBy.number}` : 'a draft'}</Link></>}</p>}
      {data.replaces && <p className="crm-note">Corrects <Link href={`/crm/invoices/${data.replaces.id}`} style={{ textDecoration: 'underline' }}>invoice {data.replaces.number}</Link>.{i.state === 'draft' ? ' The customer’s name and address were read again from their record. To change what was sold, open the sale.' : ''}</p>}
      <p className="acq-sub" style={{ fontSize: 13, marginBottom: 14 }}>For <Link href={`/crm/sales/${i.saleId}`} style={{ textDecoration: 'underline', fontWeight: 600 }}>sale {i.saleNumber}</Link>{i.issuedAt ? ` · issued ${day(i.issuedAt)}${i.issuedById ? ` by ${people[i.issuedById]}` : ''}` : i.createdById ? ` · drafted by ${people[i.createdById]}` : ''}{i.sentAt ? ` · sent ${when(i.sentAt)} to ${i.sentTo}` : ''}{i.reminders ? ` · ${i.reminders} ${i.reminders === 1 ? 'reminder' : 'reminders'}, last ${day(i.remindedAt)}` : ''}</p>
      <DocView doc={doc} type="invoice" money={i.state === 'draft' || i.state === 'cancelled' ? undefined : i} />
      {credits.length > 0 && <div className="crm-doc" style={{ marginTop: 16 }}><Card title="Credit notes"><ul className="crm-list">{credits.map((n) => <li key={n.id} className="crm-row"><div className="grow"><div><Link href={`/crm/credit-notes/${n.id}`} style={{ fontWeight: 600 }}>{n.number}</Link></div><div className="acq-sub" style={{ fontSize: 13 }}>{n.status === 'cancelled' ? 'Cancelled' : n.reason}</div></div><Money v={n.amount} c={n.currency} /></li>)}</ul></Card></div>}
      <div className="crm-doc" style={{ marginTop: 16 }}><Activity saleId={i.saleId} invoiceId={i.id} changed={`${i.state}:${i.sentAt}:${i.dueAt}:${i.reminders}:${credits.map((n) => n.status).join()}`} /></div>

      {box === 'issue' && <Ask title="Issue this invoice?" body="It gets its number, and what was sold is fixed. Nothing is sent to the customer until you send it." label="Issue it" close={shut} run={() => act({ action: 'issue' }, 'Invoice issued.')} />}
      {box === 'cancel' && <Ask title="Cancel this invoice?" body="It stays on record as cancelled, and its number is not used again. The sale itself is not cancelled." reason="Why" label="Cancel the invoice" danger close={shut} run={(reason) => act({ action: 'cancel', reason }, 'Invoice cancelled.')} />}
      {(box === 'send' || box === 'remind') && <SendDoc url={url} action={box} title={box === 'send' ? `Send invoice ${i.number}` : `Remind them about invoice ${i.number}`} email={i.customerEmail} close={shut} done={(to) => { setSaid(`Sent to ${to}.`); reload(); }} />}
      {box === 'credit' && <CreditDialog invoiceId={i.id} number={i.number!} left={i.outstanding} currency={i.currency} close={shut} done={(t) => { setSaid(t); setErr(''); reload(); }} />}
      {box === 'revise' && <Ask title={`Correct invoice ${i.number}?`} body="An issued invoice is never rewritten. This one is cancelled and keeps its number, and a new draft takes its place. Payments stay with the sale. Check the draft, then issue it." reason="What needs correcting" label="Make the corrected draft" close={shut} run={async (reason) => { const r = await api<{ id: string }>(url, { method: 'PATCH', body: { action: 'revise', reason } }); if (!r.ok) return r.error; router.push(`/crm/invoices/${r.j.id}`); }} />}
      {box === 'pay' && <RecordPayment saleId={i.saleId} left={i.outstanding} currency={i.currency} close={shut} done={(t) => { setSaid(t); reload(); }} />}
      {box === 'due' && <Due close={shut} save={(dueAt) => act({ action: 'due', dueAt }, 'Due date changed.')} />}
    </>
  );
}
function Due({ close, save }: { close: () => void; save: (v: string) => Promise<string | void> }) {
  const [v, setV] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  return (
    <Dialog title="Change the due date" close={close} busy={busy}>
      <form className="crm-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); const r = await save(v); setBusy(false); if (r) setErr(r); else close(); }}>
        <Err msg={err} />
        <label>Due by the end of<input className="acq-input" type="date" required min={today()} value={v} onChange={(e) => setV(e.target.value)} /></label>
        <Buttons busy={busy} label="Save" close={close} disabled={!v} />
      </form>
    </Dialog>
  );
}
