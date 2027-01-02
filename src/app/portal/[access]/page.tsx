'use client';
import Link from 'next/link';
import { Card, EmptyState } from '@/components/acq/ui';
import { INVOICE_STATE, Money, some, State } from '@/components/crm/sales/ui';
import { ask, at, on } from '@/components/portal/client';
import { APPT, Progress, SALE, usePortal } from '@/components/portal/parts';

export default function PortalOverview() {
  const { id, home: h, reload } = usePortal(), base = `/portal/${id}`, c = h.currency, b = h.business, fresh = h.notices.filter((n) => !n.readAt);
  const read = async () => { const r = await ask(`/api/portal/${id}`, { method: 'PATCH' }); if (r.ok) reload(); };
  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <h1 className="acq-page-title">Hello{h.me.name ? `, ${h.me.name.split(' ')[0]}` : ''}</h1>
      {fresh.length > 0 && <Card title="New" right={<button type="button" className="acq-btn acq-btn-sm" onClick={() => void read()}>Mark as read</button>}><ul className="crm-list">{fresh.map((n) => <li key={n.id} className="crm-row"><div className="grow"><div style={{ whiteSpace: 'normal' }}>{n.href ? <Link href={`${base}/${n.href}`} style={{ textDecoration: 'underline' }}>{n.body}</Link> : n.body}</div><div className="acq-faint" style={{ fontSize: 12.5 }}>{on(n.createdAt, h.timezone)}</div></div></li>)}</ul></Card>}
      <div className="crm-kpis">
        <div className="crm-kpi-plain"><span>Left to pay</span><b><Money v={h.totals.outstanding} c={c} /></b></div>
        <div className="crm-kpi-plain"><span>Paid so far</span><b><Money v={h.totals.paid} c={c} /></b>{some(h.totals.refunded) && <small><Money v={h.totals.refunded} c={c} /> refunded</small>}</div>
        <div className="crm-kpi-plain"><span>Purchases</span><b>{h.totals.purchases}</b><small><Money v={h.totals.total} c={c} /> in all{some(h.totals.credited) && <>, <Money v={h.totals.credited} c={c} /> credited</>}</small></div>
      </div>
      <div className="crm-cols">
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          {h.due.length > 0 && <Card title="To pay"><ul className="crm-list">{h.due.map((i) => <li key={i.id} className="crm-row"><div className="grow"><div><a href={`/api/portal/${id}/invoices/${i.id}`} target="_blank" rel="noopener" style={{ fontWeight: 600, textDecoration: 'underline' }}>Invoice {i.number}</a></div><div className="acq-sub" style={{ fontSize: 13 }}>{i.dueAt ? `Due ${on(i.dueAt, h.timezone)}` : ''}</div></div><State of={INVOICE_STATE} is={i.state} /><Money v={i.outstanding} c={i.currency} strong /></li>)}</ul>
            {b.paymentInstructions && <p style={{ marginTop: 12, whiteSpace: 'pre-line', fontSize: 14 }}><b>How to pay</b><br />{b.paymentInstructions}</p>}</Card>}
          <Card title="Latest purchases" right={h.recent.length > 0 && <Link className="acq-link" href={`${base}/sales`}>See all</Link>}>{h.recent.length === 0 ? <EmptyState title="No purchases yet" body="What you buy appears here, with its invoices and receipts." /> : <ul className="crm-list">{h.recent.map((s) => <li key={s.id} className="crm-row"><div className="grow"><div><Link href={`${base}/sales/${s.id}`} style={{ fontWeight: 600 }}>{s.what || s.number}</Link></div><div className="acq-sub" style={{ fontSize: 13 }}>{s.number} · {on(s.date, h.timezone)}</div>{s.state === 'partially_paid' && <div style={{ maxWidth: 260, marginTop: 6 }}><Progress s={s} /></div>}</div><State of={SALE} is={s.state} /><Money v={s.total} c={s.currency} strong /></li>)}</ul>}</Card>
          {h.activity.length > 0 && <Card title="Recent activity"><ul className="crm-list">{h.activity.map((a) => <li key={a.id} className="crm-row"><div className="grow"><div style={{ whiteSpace: 'normal' }}><Link href={`${base}/sales/${a.saleId}`}>{a.what}</Link></div><div className="acq-faint" style={{ fontSize: 12.5 }}>{at(a.at, h.timezone)}</div></div><Money v={a.amount} c={a.currency} /></li>)}</ul></Card>}
        </div>
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <Card title="Next appointments">{h.appointments.length === 0 ? <p className="acq-sub">None booked.</p> : <ul className="crm-list">{h.appointments.map((a) => <li key={a.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{a.serviceName ?? 'Appointment'}</div><div className="acq-sub" style={{ fontSize: 13 }}>{at(a.startsAt, h.timezone)}</div></div><State of={APPT} is={a.status} /></li>)}</ul>}{h.bookingUrl && <p style={{ marginTop: 10 }}><a className="acq-btn acq-btn-sm" href={h.bookingUrl} target="_blank" rel="noopener">Book an appointment</a></p>}</Card>
          <Card title={`Contact ${b.name}`}><div style={{ display: 'grid', gap: 6, fontSize: 14 }}>{b.email && <a href={`mailto:${b.email}`} style={{ textDecoration: 'underline', overflowWrap: 'anywhere' }}>{b.email}</a>}{b.phone && <a href={`tel:${b.phone.replace(/[^+\d]/g, '')}`} style={{ textDecoration: 'underline' }}>{b.phone}</a>}{b.address && <span className="acq-sub" style={{ whiteSpace: 'pre-line' }}>{b.address}</span>}<Link className="acq-btn acq-btn-sm" href={`${base}/messages`} style={{ justifySelf: 'start' }}>Write a message</Link></div></Card>
          <Card title="Your details"><div className="acq-sub" style={{ fontSize: 14, display: 'grid', gap: 3, overflowWrap: 'anywhere' }}>{[h.me.name, h.me.email, h.me.phone, h.me.address].filter(Boolean).map((x) => <span key={x}>{x}</span>)}</div><p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>Something wrong? Write to {b.name} and they will correct it.</p></Card>
        </div>
      </div>
    </div>
  );
}
