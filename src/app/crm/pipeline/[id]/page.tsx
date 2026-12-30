'use client';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import OutreachLink from '@/components/OutreachLink';
import Link from 'next/link';
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api, useApi, useMembers, when } from '@/components/crm/api';
import { Err, Pill, Title, sourceLabel } from '@/components/crm/parts';
import { Timeline, type Event } from '@/components/crm/History';
import { AddTask, TaskRows, type Task } from '@/components/crm/TaskList';
import { money } from '@/components/crm/money';
import LostReason from '@/components/crm/LostReason';
import { Card, Skeleton } from '@/components/acq/ui';

interface Detail {
  opportunity: { id: string; title: string; value: number | null; stageId: string; status: string; assigneeId: string | null; expectedCloseAt: string | null; source: string; companyId: string | null; lostReason: string | null; contactId: string; contact: { name: string | null; email: string | null; phone: string | null }; pipeline: { name: string; currency: string; stages: { id: string; name: string; kind: string }[] } };
  stageTimes: { stage: string; at: string; days: number }[];
  history: Event[]; tasks: Task[]; companies: { id: string; name: string }[];
}

export default function OpportunityPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error, reload } = useApi<Detail>(`/api/crm-core/opportunities/${id}`);
  const { members, name } = useMembers();
  const [err, setErr] = useState(''), [losing, setLosing] = useState('');
  const [view, setView] = useState<'details' | 'history'>('details');
  if (!data) return error ? <Err msg={error} /> : <Skeleton h={160} />;
  const o = data.opportunity, who = o.contact.name || o.contact.email || o.contact.phone || 'Unnamed';
  const save = async (patch: Record<string, unknown>) => { const r = await api(`/api/crm-core/opportunities/${id}`, { method: 'PATCH', body: patch }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  const remove = async () => { if (!confirm('Remove this opportunity? Its history stays on the customer.')) return; const r = await api(`/api/crm-core/opportunities/${id}`, { method: 'DELETE' }); if (r.ok) router.push('/crm/pipeline'); else setErr(r.error); };
  return (
    <>
      <Title title={o.title} sub={`${money(o.value, o.pipeline.currency)} · ${o.pipeline.name}`} right={<Link className="acq-btn" href="/crm/pipeline">← Pipeline</Link>} />
      <Err msg={err} />
      {losing && <LostReason title={o.title} onCancel={() => setLosing('')} onSave={(lostReason) => { void save({ stageId: losing, lostReason }); setLosing(''); }} />}
      {(o.contact.phone || o.contact.email) && <div className="crm-quick">
        {/* Through OutreachLink: the server is asked before anything opens. */}
        {o.contact.phone && <OutreachLink sameTab className="acq-btn" url={`tel:${o.contact.phone.replace(/[^\d+]/g, '')}`} target={{ phone: o.contact.phone }}><Phone size={18} aria-hidden="true" />Call</OutreachLink>}
        {o.contact.email && <OutreachLink sameTab className="acq-btn" url={`mailto:${o.contact.email}`} target={{ email: o.contact.email }}><Mail size={18} aria-hidden="true" />Email</OutreachLink>}
        {/* wa.me needs the country code, so it is only offered for numbers saved with one. */}
        {o.contact.phone?.startsWith('+') && <OutreachLink className="acq-btn" url={`https://wa.me/${o.contact.phone.replace(/\D/g, '')}`} target={{ phone: o.contact.phone }}><MessageCircle size={18} aria-hidden="true" />WhatsApp</OutreachLink>}
      </div>}
      <div className="crm-switch" role="group" aria-label="Show">
        {(['details', 'history'] as const).map((x) => <button key={x} type="button" aria-pressed={view === x} onClick={() => setView(x)}>{x === 'details' ? 'Details' : 'Tasks & history'}</button>)}
      </div>
      <div className="crm-cols crm-profile" data-view={view}>
        <div className="crm-profile-main" style={{ order: 1, minWidth: 0, display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <Card title="Tasks">
            {data.tasks.length > 0 && <TaskRows tasks={data.tasks} name={name} onChange={reload} onError={setErr} />}
            <AddTask contactId={o.contactId} opportunityId={o.id} members={members} name={name} done={reload} />
          </Card>
          <Card title="History"><Timeline events={data.history} name={name} /></Card>
        </div>
        <div className="crm-profile-side" style={{ order: 2, display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <Card title="Opportunity" right={<Pill tone={o.status === 'won' ? 'acq-pill-green' : o.status === 'lost' ? 'acq-pill-gray' : 'acq-pill-blue'}>{o.status === 'won' ? 'Won' : o.status === 'lost' ? 'Lost' : 'Open'}</Pill>}>
            <p style={{ fontSize: 14, marginBottom: 10 }}>Customer: <Link href={`/crm/contacts/${o.contactId}`} style={{ textDecoration: 'underline', fontWeight: 600 }}>{who}</Link><br /><span className="acq-faint" style={{ fontSize: 13 }}>From {sourceLabel(o.source)}</span></p>
            <div className="crm-form">
              <label>Stage<select className="acq-input" value={o.stageId} onChange={(e) => { if (o.pipeline.stages.find((s) => s.id === e.target.value)?.kind === 'lost') setLosing(e.target.value); else void save({ stageId: e.target.value }); }}>{o.pipeline.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              {o.status === 'lost' && <label>Why it was lost<input key={o.lostReason ?? ''} className="acq-input" defaultValue={o.lostReason ?? ''} onBlur={(e) => e.target.value !== (o.lostReason ?? '') && void save({ lostReason: e.target.value })} /></label>}
              <label>Name<input key={o.title} className="acq-input" defaultValue={o.title} onBlur={(e) => e.target.value !== o.title && void save({ title: e.target.value })} /></label>
              <label>Value ({o.pipeline.currency})<input key={o.value ?? ''} className="acq-input" inputMode="decimal" defaultValue={o.value ?? ''} onBlur={(e) => e.target.value !== String(o.value ?? '') && void save({ value: e.target.value })} /></label>
              <label>Expected close<input key={o.expectedCloseAt ?? ''} className="acq-input" type="date" defaultValue={o.expectedCloseAt?.slice(0, 10) ?? ''} onChange={(e) => void save({ expectedCloseAt: e.target.value ? `${e.target.value}T12:00:00Z` : null })} /></label>
              <label>Salesperson<select className="acq-input" value={o.assigneeId ?? ''} onChange={(e) => void save({ assigneeId: e.target.value || null })}><option value="">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select></label>
              {data.companies.length > 0 && <label>Company<select className="acq-input" value={o.companyId ?? ''} onChange={(e) => void save({ companyId: e.target.value || null })}><option value="">None</option>{data.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
              <div><button type="button" className="acq-btn acq-btn-sm acq-btn-danger" onClick={() => void remove()}>Remove</button></div>
            </div>
          </Card>
          {data.stageTimes.length > 0 && <Card title="Time in each stage"><ul className="crm-list">{data.stageTimes.map((t, i) => <li key={i} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{t.stage}</div><div className="acq-sub" style={{ fontSize: 13 }}>From {when(t.at)}</div></div><span>{t.days < 1 ? 'Less than a day' : `${t.days} day${t.days === 1 ? '' : 's'}`}</span></li>)}</ul></Card>}
        </div>
      </div>
    </>
  );
}
