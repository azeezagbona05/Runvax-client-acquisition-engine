'use client';
import { Mail, Phone } from 'lucide-react';
import OutreachLink from '@/components/OutreachLink';
import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { api, useApi, useMembers } from '@/components/crm/api';
import { Err, Pill, Title, statusTone } from '@/components/crm/parts';
import { ApptRows, ConvRows, Timeline, words, type Appt, type Conv, type Event } from '@/components/crm/History';
import { TaskRows, type Task } from '@/components/crm/TaskList';
import CustomFields from '@/components/crm/CustomFields';
import Deals, { type Deal } from '@/components/crm/Deals';
import { Card, Skeleton } from '@/components/acq/ui';

interface Person { id: string; name: string | null; email: string | null; phone: string | null; status: string }
interface Detail {
  company: { id: string; name: string; website: string | null; industry: string | null; email: string | null; phone: string | null; address: string | null; notes: string | null; assigneeId: string | null; custom: Record<string, string | number | boolean> | null; contacts: { role: string | null; contact: Person }[] };
  activity: Event[]; appointments: Appt[]; conversations: Conv[]; tasks: Task[]; opportunities: Deal[];
}
const TABS = ['Activity', 'Conversations', 'Appointments', 'Tasks'] as const;
const label = (p: Person | undefined) => p?.name || p?.email || p?.phone || 'Unnamed';

export default function CompanyPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useApi<Detail>(`/api/crm-core/companies/${id}`);
  const { members, name } = useMembers();
  const [err, setErr] = useState(''), [tab, setTab] = useState<(typeof TABS)[number]>('Activity');
  const [view, setView] = useState<'history' | 'details'>('history');
  if (!data) return error ? <Err msg={error} /> : <Skeleton h={160} />;
  const c = data.company;
  const save = async (patch: Record<string, unknown>) => { const r = await api(`/api/crm-core/companies/${id}`, { method: 'PATCH', body: patch }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  const unlink = async (contactId: string) => { const r = await api(`/api/crm-core/contacts/${contactId}/companies`, { method: 'DELETE', body: { companyId: id } }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  const people = new Map(c.contacts.map((x) => [x.contact.id, x.contact]));
  const who = (cid: string | null | undefined) => label(people.get(cid ?? ''));
  const counts = { Activity: 0, Conversations: data.conversations.length, Appointments: data.appointments.length, Tasks: data.tasks.filter((t) => !t.doneAt).length };
  const fields: Array<[string, string, string | null]> = [['name', 'Name', c.name], ['website', 'Website', c.website], ['industry', 'Industry', c.industry], ['email', 'Email', c.email], ['phone', 'Phone', c.phone], ['address', 'Address', c.address]];
  return (
    <>
      <Title title={c.name} sub={[c.industry, c.website].filter(Boolean).join(' · ')} right={<Link className="acq-btn" href="/crm/companies">← All companies</Link>} />
      <Err msg={err} />
      {(c.phone || c.email) && <div className="crm-quick">
        {/* Through OutreachLink: the server is asked before anything opens. */}
        {c.phone && <OutreachLink sameTab className="acq-btn" url={`tel:${c.phone.replace(/[^\d+]/g, '')}`} target={{ phone: c.phone }}><Phone size={18} aria-hidden="true" />Call</OutreachLink>}
        {c.email && <OutreachLink sameTab className="acq-btn" url={`mailto:${c.email}`} target={{ email: c.email }}><Mail size={18} aria-hidden="true" />Email</OutreachLink>}
      </div>}
      <div className="crm-switch" role="group" aria-label="Show">
        {(['history', 'details'] as const).map((x) => <button key={x} type="button" aria-pressed={view === x} onClick={() => setView(x)}>{x === 'history' ? 'History' : 'People & details'}</button>)}
      </div>
      <div className="crm-cols crm-profile" data-view={view}>
        <div className="crm-profile-side" style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)', order: 2 }}>
          <Card title={`People (${c.contacts.length})`}>
            {c.contacts.length > 0 && <ul className="crm-list" style={{ marginBottom: 8 }}>{c.contacts.map((x) => (
              <li key={x.contact.id} className="crm-row"><div className="grow"><Link href={`/crm/contacts/${x.contact.id}`} style={{ fontWeight: 600 }}>{label(x.contact)}</Link><div className="acq-sub" style={{ fontSize: 13 }}>{x.role || x.contact.email || x.contact.phone}</div></div><Pill tone={statusTone(x.contact.status)}>{words(x.contact.status)}</Pill>
                <button type="button" className="acq-btn acq-btn-sm" onClick={() => void unlink(x.contact.id)}>Remove</button></li>))}</ul>}
            <AddPerson companyId={id} already={c.contacts.map((x) => x.contact.id)} done={() => { setErr(''); reload(); }} onError={setErr} />
          </Card>
          <Deals rows={data.opportunities} />
          <Card title="Details"><div className="crm-form">
            {fields.map(([k, l, v]) => <label key={k}>{l}<input key={v ?? ''} className="acq-input" defaultValue={v ?? ''} onBlur={(e) => e.target.value !== (v ?? '') && void save({ [k]: e.target.value })} /></label>)}
            <label>Looked after by<select className="acq-input" value={c.assigneeId ?? ''} onChange={(e) => void save({ assigneeId: e.target.value || null })}><option value="">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select></label>
            <CustomFields entity="company" values={c.custom} save={(custom) => void save({ custom })} />
            <label>Notes<textarea key={c.notes ?? ''} className="acq-input" rows={3} defaultValue={c.notes ?? ''} onBlur={(e) => e.target.value !== (c.notes ?? '') && void save({ notes: e.target.value })} style={{ height: 'auto', padding: 8 }} /></label>
          </div></Card>
        </div>
        <div className="crm-profile-main" style={{ order: 1, minWidth: 0 }}>
          <Card>
            <div className="crm-seg" role="group" aria-label="Company history" style={{ marginBottom: 14 }}>
              {TABS.map((t) => <button key={t} type="button" className={`acq-btn acq-btn-sm${tab === t ? ' acq-btn-primary' : ''}`} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}{counts[t] ? ` (${counts[t]})` : ''}</button>)}
            </div>
            {c.contacts.length === 0 ? <p className="acq-sub">Add the people who work here to see their history together.</p> : <>
              {tab === 'Activity' && <Timeline events={data.activity} name={name} who={who} />}
              {tab === 'Conversations' && (data.conversations.length === 0 ? <p className="acq-sub">No conversations yet.</p> : <ConvRows rows={data.conversations} who={who} />)}
              {tab === 'Appointments' && (data.appointments.length === 0 ? <p className="acq-sub">No appointments yet.</p> : <ApptRows rows={data.appointments} who={who} />)}
              {tab === 'Tasks' && (data.tasks.length === 0 ? <p className="acq-sub">No tasks. Add one from a person&apos;s profile.</p> : <TaskRows tasks={data.tasks} name={name} onChange={reload} onError={setErr} />)}
            </>}
          </Card>
        </div>
      </div>
    </>
  );
}

function AddPerson({ companyId, already, done, onError }: { companyId: string; already: string[]; done: () => void; onError: (m: string) => void }) {
  const [q, setQ] = useState(''), [role, setRole] = useState('');
  const { data } = useApi<{ contacts: Person[] }>(q.trim().length > 1 ? `/api/crm-core/contacts?q=${encodeURIComponent(q)}` : null);
  const add = async (cid: string) => { const r = await api(`/api/crm-core/contacts/${cid}/companies`, { method: 'POST', body: { companyId, role } }); if (r.ok) { setQ(''); setRole(''); done(); } else onError(r.error); };
  const matches = (data?.contacts ?? []).filter((p) => !already.includes(p.id)).slice(0, 5);
  return (
    <div>
      <div className="crm-add-task" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="acq-input" aria-label="Add a person" placeholder="Add a person: name or email" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
        <input className="acq-input" aria-label="Their role" placeholder="Role (optional)" value={role} onChange={(e) => setRole(e.target.value)} style={{ width: 140 }} />
      </div>
      {q.trim().length > 1 && data && <ul className="crm-list">
        {matches.map((p) => <li key={p.id} className="crm-row"><div className="grow">{label(p)}</div><button type="button" className="acq-btn acq-btn-sm" onClick={() => void add(p.id)}>Add</button></li>)}
        {data.contacts.length === 0 && <li className="acq-sub" style={{ paddingTop: 8 }}>No contact matches. Add them under Contacts first.</li>}</ul>}
    </div>
  );
}
