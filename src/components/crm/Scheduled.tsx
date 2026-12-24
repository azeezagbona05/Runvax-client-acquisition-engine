'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi, when, day } from '@/components/crm/api';
import { Err, Pill } from '@/components/crm/parts';
import { Skeleton } from '@/components/acq/ui';

interface Person { id?: string; name: string | null; email: string | null; phone?: string | null }
interface Data {
  runs: { id: string; status: string; contactId: string; nextAt: string | null; contact: Person | null; automation: { name: string; kind: string }; sends: { status: string }[] }[];
  leads: { id: string; nextAction: string | null; nextActionAt: string; assigneeId: string | null; contact: Person }[];
}
const label = (p: Person | null) => p?.name || p?.email || p?.phone || 'Customer';
const head = { fontSize: 13, margin: '14px 0 2px' };

/** What is due to happen by itself, kept apart from what a person has to do. */
export default function Scheduled({ name }: { name: (id: string | null | undefined) => string }) {
  const { data, error, reload } = useApi<Data>('/api/crm-core/follow-ups');
  const [err, setErr] = useState('');
  const act = async (id: string, action: string) => { const r = await api(`/api/crm-core/automations/runs/${id}`, { method: 'PATCH', body: { action } }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  if (!data) return error ? <Err msg={error} /> : <Skeleton h={100} />;
  return (
    <>
      <Err msg={err} />
      <h3 style={head}>Automated messages ({data.runs.length})</h3>
      {data.runs.length === 0 ? <p className="acq-sub">No follow-up sequence is running.</p> : (
        <ul className="crm-list">{data.runs.map((r) => {
          const waiting = r.sends.some((s) => s.status === 'pending_approval');
          const manage = r.automation.kind === 'followup' ? '/crm/follow-ups' : '/crm/automations';
          return (
            <li key={r.id} className="crm-row crm-due" style={{ flexWrap: 'wrap' }}>
              <div className="grow">
                <div style={{ fontWeight: 600 }}><Link href={`/crm/contacts/${r.contactId}`}>{label(r.contact)}</Link></div>
                <div className="acq-sub" style={{ fontSize: 13 }}>{r.automation.name}{r.status === 'active' && r.nextAt ? ` · next ${when(r.nextAt)}` : ''}</div>
              </div>
              <Pill tone="acq-pill-blue">Automated</Pill>
              {r.status === 'paused' ? <Pill tone="acq-pill-amber">Paused</Pill> : waiting ? <Pill tone="acq-pill-red">Needs your approval</Pill> : null}
              <Link className="acq-btn acq-btn-sm" href={manage}>Review</Link>
              <button type="button" className="acq-btn acq-btn-sm" onClick={() => void act(r.id, r.status === 'paused' ? 'resume' : 'pause')}>{r.status === 'paused' ? 'Resume' : 'Pause'}</button>
              <button type="button" className="acq-btn acq-btn-sm acq-btn-danger" onClick={() => { if (confirm('Stop this follow-up? No more messages are sent from it.')) void act(r.id, 'cancel'); }}>Stop</button>
            </li>);
        })}</ul>
      )}
      <h3 style={head}>Next steps your team noted ({data.leads.length})</h3>
      {data.leads.length === 0 ? <p className="acq-sub">No open enquiry has a next step with a date.</p> : (
        <ul className="crm-list">{data.leads.map((l) => (
          <li key={l.id} className="crm-row crm-due" style={{ flexWrap: 'wrap' }}>
            <div className="grow"><div style={{ fontWeight: 600 }}>{l.nextAction || 'Follow up'}</div><div className="acq-sub" style={{ fontSize: 13 }}><Link href={`/crm/contacts/${l.contact.id}`} style={{ textDecoration: 'underline' }}>{label(l.contact)}</Link> · {name(l.assigneeId)}</div></div>
            <Pill tone={new Date(l.nextActionAt).getTime() < new Date().setHours(0, 0, 0, 0) ? 'acq-pill-red' : 'acq-pill-gray'}>{day(l.nextActionAt)}</Pill>
          </li>))}</ul>
      )}
    </>
  );
}
