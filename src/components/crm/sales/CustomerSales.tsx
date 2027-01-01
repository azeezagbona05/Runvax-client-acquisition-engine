'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, day, useApi, when } from '@/components/crm/api';
import { Err, Pill } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import Files from './Files';
import type { Can } from './SaleForm';
import { Ask, Money, SALE_STATE, some, State } from './ui';

interface Sales { total: number; currency: string; value: string; owing: string; can: Can; sales: { id: string; number: string; saleDate: string; state: string; currency: string; total: string; what: string }[] }
/** What a customer bought, the documents kept about them, and their portal account. */
export default function CustomerSales({ contactId, email }: { contactId: string; email: string | null }) {
  const { data, error } = useApi<Sales>(`/api/crm-core/sales?limit=5&contactId=${contactId}`);
  return (
    <>
      <Card title={`Sales${data ? ` (${data.total})` : ''}`} right={data?.can.create && <Link className="acq-btn acq-btn-sm" href={`/crm/sales/new?contact=${contactId}`}>Record a sale</Link>}>
        <Err msg={error} />
        {!data ? !error && <Skeleton h={60} /> : data.sales.length === 0 ? <p className="acq-sub">Nothing bought yet.</p> : <>
          <p className="acq-sub" style={{ fontSize: 13 }}>Bought <Money v={data.value} c={data.currency} strong />{some(data.owing) && <>, still to pay <Money v={data.owing} c={data.currency} strong /></>}</p>
          <ul className="crm-list">{data.sales.map((s) => <li key={s.id} className="crm-row"><div className="grow"><div><Link href={`/crm/sales/${s.id}`} style={{ fontWeight: 600 }}>{s.number}</Link> <Money v={s.total} c={s.currency} /></div><div className="acq-sub" style={{ fontSize: 12.5 }}>{day(s.saleDate)} · {s.what}</div></div><State of={SALE_STATE} is={s.state} /></li>)}</ul>
          <p style={{ marginTop: 8, fontSize: 13, display: 'flex', gap: 14, flexWrap: 'wrap' }}>{data.total > 5 && <Link href={`/crm/sales?contact=${contactId}`} style={{ textDecoration: 'underline' }}>All sales</Link>}<Link href={`/crm/invoices?contact=${contactId}`} style={{ textDecoration: 'underline' }}>Invoices</Link><Link href={`/crm/payments?contact=${contactId}`} style={{ textDecoration: 'underline' }}>Payments</Link><Link href={`/crm/receipts?contact=${contactId}`} style={{ textDecoration: 'underline' }}>Receipts</Link></p></>}
      </Card>
      {data && <Files contactId={contactId} canShare={data.can.share} />}
      <Portal contactId={contactId} email={email} />
    </>
  );
}

interface Status { state: 'not_invited' | 'invited' | 'accepted' | 'expired' | 'revoked'; invitedTo: string | null; invitedAt: string | null; expiresAt: string | null; lastSeenAt: string | null; since: string | null; unread: number; canManage: boolean }
const STATE: Record<Status['state'], [string, string]> = { not_invited: ['Not invited', 'acq-pill-gray'], invited: ['Invitation sent', 'acq-pill-amber'], accepted: ['Accepted', 'acq-pill-green'], expired: ['Expired', 'acq-pill-gray'], revoked: ['Revoked', 'acq-pill-gray'] };
function Portal({ contactId, email }: { contactId: string; email: string | null }) {
  const url = `/api/crm-core/contacts/${contactId}/portal`, { data: p, error, reload } = useApi<Status>(url), [err, setErr] = useState(''), [said, setSaid] = useState(''), [busy, setBusy] = useState(false), [ask, setAsk] = useState(false), [talk, setTalk] = useState(false);
  const invite = async () => { setBusy(true); const r = await api(url, { method: 'POST' }); setBusy(false); if (r.ok) { setErr(''); setSaid(`Invitation sent to ${email}.`); reload(); } else setErr(r.error); };
  return (
    <Card title="Customer portal" right={p && <Pill tone={STATE[p.state][1]}>{STATE[p.state][0]}</Pill>}>
      <Err msg={err || error} />{said && <p role="status" className="crm-ok">{said}</p>}
      {!p ? !error && <Skeleton h={50} /> : <>
        <p className="acq-sub" style={{ fontSize: 13.5, marginBottom: 10 }}>{p.state === 'accepted' ? `They can see their purchases, invoices, receipts and shared documents.${p.lastSeenAt ? ` Last opened ${when(p.lastSeenAt)}.` : ''}` : p.state === 'invited' ? `Sent to ${p.invitedTo} ${when(p.invitedAt)}. The link works until ${day(p.expiresAt)}.` : p.state === 'revoked' ? 'They can no longer open their account with you.' : 'A private page where they see their own purchases, invoices, receipts and documents. They never see your notes, costs or other customers.'}</p>
        {p.canManage && <div className="crm-actions">
          {p.state !== 'accepted' && <button type="button" className="acq-btn acq-btn-sm acq-btn-primary" disabled={busy || !email} onClick={() => void invite()}>{busy ? 'Sending…' : p.state === 'not_invited' ? 'Invite to Customer Portal' : p.state === 'invited' ? 'Send it again' : 'Invite again'}</button>}
          {(p.state === 'accepted' || p.state === 'invited') && <button type="button" className="acq-btn acq-btn-sm acq-btn-danger" onClick={() => setAsk(true)}>{p.state === 'accepted' ? 'Remove access' : 'Cancel the invitation'}</button>}
        </div>}
        {p.canManage && !email && p.state !== 'accepted' && <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>Add their email address first.</p>}
        {(p.state === 'accepted' || p.unread > 0 || p.since) && <p style={{ marginTop: 10 }}><button type="button" className="acq-link" style={{ fontSize: 13.5 }} aria-expanded={talk} onClick={() => setTalk(!talk)}>{talk ? 'Hide messages' : `Messages${p.unread ? ` (${p.unread} new)` : ''}`}</button></p>}
        {talk && <Talk contactId={contactId} open={p.state === 'accepted'} />}
      </>}
      {ask && p && <Ask title={p.state === 'accepted' ? 'Remove their access?' : 'Cancel the invitation?'} body={p.state === 'accepted' ? 'They can no longer open your portal. Their records with you are not changed, and you can invite them again.' : 'The link in their email stops working.'} label={p.state === 'accepted' ? 'Remove access' : 'Cancel the invitation'} danger close={() => setAsk(false)} run={async () => { const r = await api(url, { method: 'DELETE' }); if (!r.ok) return r.error; setSaid(''); reload(); }} />}
    </Card>
  );
}
function Talk({ contactId, open }: { contactId: string; open: boolean }) {
  const url = `/api/crm-core/contacts/${contactId}/messages`, { data, error, reload } = useApi<{ canWrite: boolean; people: Record<string, string>; messages: { id: string; fromStaff: boolean; by: string | null; body: string; at: string; read: boolean }[] }>(url), [text, setText] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const send = async () => { setBusy(true); const r = await api(url, { method: 'POST', body: { text } }); setBusy(false); if (r.ok) { setText(''); setErr(''); reload(); } else setErr(r.error); };
  return (
    <div style={{ marginTop: 10 }}><Err msg={err || error} />
      {!data ? !error && <Skeleton h={60} /> : <>
        {data.messages.length === 0 ? <p className="acq-sub">No messages yet.</p> : <ul className="crm-list" style={{ maxHeight: 300, overflowY: 'auto' }}>{data.messages.map((m) => <li key={m.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line-soft)' }}><div className="acq-faint" style={{ fontSize: 12 }}>{m.fromStaff ? (m.by && data.people[m.by]) || 'Your team' : 'Customer'} · {when(m.at)}{m.fromStaff && m.read ? ' · seen' : ''}</div><div style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere', fontSize: 14 }}>{m.body}</div></li>)}</ul>}
        {data.canWrite && open && <form className="crm-form" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); void send(); }}><textarea className="acq-input" aria-label="Message to the customer" rows={2} maxLength={4000} placeholder="Write to them in the portal" value={text} onChange={(e) => setText(e.target.value)} /><div><button type="submit" className="acq-btn acq-btn-sm acq-btn-primary" disabled={busy || !text.trim()}>Send</button></div></form>}
      </>}
    </div>
  );
}

/** On the CRM home page. Left out for people whose role has no sales report. */
export function HomeSales() {
  const { data: d } = useApi<{ currency: string; totals: { sales: number; sold: string; collected: string; outstanding: string; overdue: number; waiting: number } }>('/api/crm-core/sales-reports?preset=month');
  if (!d) return null;
  const t = d.totals, row = (l: string, v: string) => <div><dt>{l}</dt><dd><Money v={v} c={d.currency} strong /></dd></div>;
  return (
    <Card title="Sales this month" right={<Link href="/crm/reports/sales" className="acq-link">See the report</Link>}>
      <dl className="crm-sum">{row('Sold', t.sold)}{row('Received', t.collected)}{row('Still to be paid, in all', t.outstanding)}</dl>
      {(t.overdue > 0 || t.waiting > 0) && <p style={{ marginTop: 10, fontSize: 13, display: 'flex', gap: 14, flexWrap: 'wrap' }}>{t.overdue > 0 && <Link href="/crm/invoices?state=overdue" style={{ textDecoration: 'underline' }}>{t.overdue} overdue {t.overdue === 1 ? 'invoice' : 'invoices'}</Link>}{t.waiting > 0 && <Link href="/crm/payments?status=recorded" style={{ textDecoration: 'underline' }}>{t.waiting} {t.waiting === 1 ? 'payment' : 'payments'} to confirm</Link>}</p>}
    </Card>
  );
}
/** On an opportunity: the sales that came from it, and a way to record one. */
export function DealSales({ id, won }: { id: string; won: boolean }) {
  const { data } = useApi<Sales>(`/api/crm-core/sales?limit=5&opportunityId=${id}`);
  if (!data) return null;
  return (
    <Card title="Sales" right={data.can.create && <Link className={`acq-btn acq-btn-sm${won && !data.total ? ' acq-btn-primary' : ''}`} href={`/crm/sales/new?opportunity=${id}`}>Record a sale</Link>}>
      {data.sales.length === 0 ? <p className="acq-sub">{won ? 'Won. Record what they bought, to invoice it.' : 'None recorded yet.'}</p> : <ul className="crm-list">{data.sales.map((s) => <li key={s.id} className="crm-row"><div className="grow"><Link href={`/crm/sales/${s.id}`} style={{ fontWeight: 600 }}>{s.number}</Link> <Money v={s.total} c={s.currency} /></div><State of={SALE_STATE} is={s.state} /></li>)}</ul>}
    </Card>
  );
}
