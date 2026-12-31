'use client';
import Link from 'next/link';
import { useState } from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import type { Guide, StepId } from '@/lib/crm/core/firstCustomer';
import { api, useApi } from './api';
import { Err } from './parts';
import { Card } from '@/components/acq/ui';

const URL = '/api/crm-core/first-customer';
const COPY: Record<StepId, { title: string; why: string; go: string; href: string; more?: [string, string][] }> = {
  email: { title: 'Connect your business email', why: 'Follow-ups go out from your own address, and replies come back to the customer’s record.', go: 'Connect email', href: '/client-acquisition/integrations' },
  door: { title: 'Give customers a way to reach you', why: 'The AI Receptionist answers questions and takes details day and night. Switch it on, then put it on your website.', go: 'Set up the receptionist', href: '/client-acquisition/receptionist', more: [['Use a form instead', '/client-acquisition/campaign-studio'], ['Use a booking page', '/crm/config/services']] },
  hours: { title: 'Say what customers can book, and when', why: 'Add one service, then working hours for whoever does it.', go: 'Add a service', href: '/crm/config/services', more: [['Set working hours', '/crm/availability']] },
  people: { title: 'Add the customers you already have', why: 'Bring in a spreadsheet, or add one by hand. Nobody is emailed.', go: 'Add customers', href: '/crm/contacts', more: [['Find new businesses', '/client-acquisition/find']] },
};

/** Shown to managers until the four things are really in place, or they hide it. */
export default function FirstCustomer({ initial }: { initial?: { data: Guide; stamp: string } }) {
  const { data: g, reload } = useApi<Guide>(URL, initial);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [gone, setGone] = useState(false);
  if (!g?.show || gone) return null;
  const next = g.steps.find((s) => !s.done && s.mine)?.id;
  const hide = async () => { setBusy(true); const r = await api(URL, { method: 'POST', body: { hidden: true } }); setBusy(false); if (!r.ok) return setErr(r.error); setGone(true); reload(); };
  return (
    <div style={{ marginBottom: 16 }}>
      <Card title="Get your first customer" right={<span className="acq-sub">{g.done} of {g.steps.length} done</span>}>
        <Err msg={err} />
        <div role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={g.steps.length} aria-valuenow={g.done} style={{ height: 6, borderRadius: 999, background: 'var(--brand-faint)', marginBottom: 6 }}><div style={{ height: 6, borderRadius: 999, background: 'var(--brand)', width: `${(g.done / g.steps.length) * 100}%` }} /></div>
        <ol className="crm-list">
          {g.steps.map((s) => { const c = COPY[s.id]; return (
            <li key={s.id} className="crm-row crm-guide">
              {s.done ? <CheckCircle2 size={20} color="#16a34a" aria-hidden style={{ flex: 'none' }} /> : <Circle size={20} aria-hidden className="acq-faint" style={{ flex: 'none' }} />}
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{c.title}{s.done && <span className="sr-only"> (done)</span>}</div>
                <div className="acq-sub" style={{ fontSize: 13 }}>{s.done ? s.found : s.mine ? <>{s.found ? `${s.found}. ` : ''}{c.why}</> : `${c.why} Ask an owner or admin to do this.`}</div>
                {!s.done && s.mine && c.more && <div className="crm-guide-more">{c.more.map(([l, h]) => <Link key={h} href={h}>{l}</Link>)}</div>}
              </div>
              {!s.done && s.mine && <Link className={`acq-btn acq-btn-sm${s.id === next ? ' acq-btn-primary' : ''}`} href={c.href}>{c.go}</Link>}
            </li>); })}
        </ol>
        <button type="button" className="acq-link" style={{ marginTop: 10, minHeight: 40 }} disabled={busy} onClick={() => void hide()}>Hide this guide</button>
      </Card>
    </div>
  );
}

/** In CRM settings, for a guide that was hidden before it was finished. */
export function GuideAgain() {
  const { data: g, reload } = useApi<Guide>(URL);
  const [err, setErr] = useState('');
  if (!g?.hidden || g.done === g.steps.length) return null;
  const show = async () => { const r = await api(URL, { method: 'POST', body: { hidden: false } }); if (r.ok) reload(); else setErr(r.error); };
  return <Card title="Get your first customer"><Err msg={err} /><p className="acq-sub" style={{ marginBottom: 10 }}>The setup guide is hidden. {g.done} of {g.steps.length} steps are done.</p><button type="button" className="acq-btn acq-btn-sm" onClick={() => void show()}>Show it on the CRM home page</button></Card>;
}
