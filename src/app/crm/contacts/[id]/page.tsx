'use client';
import Link from 'next/link';
import { useState } from 'react';
import { CalendarPlus, Mail, MessageCircle, Phone } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { api, useApi, useMembers, day, when, STATUS_LABEL } from '@/components/crm/api';
import { Err, Pill, Title, sourceLabel, statusLabel, statusTone } from '@/components/crm/parts';
import { AddTask, TaskRows, type Task } from '@/components/crm/TaskList';
import { ApptRows, ConvRows, Timeline, words, type Appt, type Conv } from '@/components/crm/History';
import CustomFields from '@/components/crm/CustomFields';
import OutreachLink from '@/components/OutreachLink';
import Deals, { type Deal } from '@/components/crm/Deals';
import Suggestions, { type Suggestion } from '@/components/crm/Suggestions';
import Qualification, { type LeadFit } from '@/components/crm/Qualification';
import { Card, Skeleton } from '@/components/acq/ui';

interface Detail {
  contact: { emailOptOutAt?: string | null; id: string; name: string | null; email: string | null; phone: string | null; status: string; assigneeId: string | null; address: string | null; tags: string[] | null; source: string | null; createdAt: string; custom: Record<string, string | number | boolean> | null;
    identities: { id: string; kind: string; value: string }[];
    leads: (LeadFit & { source: string; service: string | null; status: string; priority: string; createdAt: string; nextAction: string | null; nextActionAt: string | null })[];
    companies: { role: string | null; company: { id: string; name: string; website: string | null } }[] };
  timeline: { id: string; kind: string; summary: string; body: string | null; occurredAt: string; actorId: string | null }[];
  opportunities: Deal[]; suggestions: Suggestion[];
  appointments: Appt[];
  conversations: Conv[];
  tasks: Task[];
  emails: { id: string; subject: string; status: string; sentAt: string | null; createdAt: string }[];
  followUps: { id: string; status: string; stopReason: string | null; enrolledAt: string; nextAt: string | null; automation: { name: string; kind: string } }[];
}
const TABS = ['Activity', 'Conversations', 'Appointments', 'Tasks', 'Emails'] as const;

export default function ContactPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error, reload } = useApi<Detail>(`/api/crm-core/contacts/${id}`);
  const { members, name } = useMembers();
  const [view, setView] = useState<'history' | 'details'>('history');
  const [note, setNote] = useState(''); const [err, setErr] = useState(''); const [tab, setTab] = useState<(typeof TABS)[number]>('Activity');
  const act = async (url: string, method: string, body: unknown) => { const r = await api(url, { method, body }); if (!r.ok) setErr(r.error); else { setErr(''); reload(); } return r.ok; };
  const sell = async (leadId: string) => { const r = await api<{ id: string }>('/api/crm-core/opportunities', { method: 'POST', body: { fromLead: leadId } }); if (r.ok) router.push(`/crm/pipeline/${r.j.id}`); else setErr(r.error); };
  if (!data) return error ? <Err msg={error} /> : <Skeleton h={160} />;
  const { contact: c, timeline, appointments, conversations, tasks, emails, followUps } = data;
  const counts: Record<(typeof TABS)[number], number> = { Activity: timeline.length, Conversations: conversations.length, Appointments: appointments.length, Tasks: tasks.filter((t) => !t.doneAt).length, Emails: emails.length + followUps.length };
  const edit = (patch: Record<string, unknown>) => act(`/api/crm-core/contacts/${id}`, 'PATCH', patch);
  return (
    <>
      <Title title={c.name || c.email || c.phone || 'Unnamed contact'} sub={[c.email, c.phone].filter(Boolean).join(' · ')} right={<Link className="acq-btn" href="/crm/contacts">← All contacts</Link>} />
      <Err msg={err} />
      {/* Phones only: reach the person in one tap, then switch between what happened and what we know. */}
      <div className="crm-quick">
        {/* Through OutreachLink: the server is asked before anything opens, so a protected contact cannot be reached by accident. */}
        {c.phone && <OutreachLink sameTab className="acq-btn" url={`tel:${c.phone.replace(/[^\d+]/g, '')}`} target={{ phone: c.phone }}><Phone size={18} aria-hidden="true" />Call</OutreachLink>}
        {c.email && <OutreachLink sameTab className="acq-btn" url={`mailto:${c.email}`} target={{ email: c.email }}><Mail size={18} aria-hidden="true" />Email</OutreachLink>}
        {/* wa.me needs the country code, so it is only offered for numbers saved with one. */}
        {c.phone?.startsWith('+') && <OutreachLink className="acq-btn" url={`https://wa.me/${c.phone.replace(/\D/g, '')}`} target={{ phone: c.phone }}><MessageCircle size={18} aria-hidden="true" />WhatsApp</OutreachLink>}
        <Link className="acq-btn" href={`/crm/appointments?contact=${c.id}`}><CalendarPlus size={18} aria-hidden="true" />Book</Link>
      </div>
      <div className="crm-switch" role="group" aria-label="Show">
        {(['history', 'details'] as const).map((x) => <button key={x} type="button" aria-pressed={view === x} onClick={() => setView(x)}>{x === 'history' ? 'History' : 'Details'}</button>)}
      </div>
      <div className="crm-cols crm-profile" data-view={view}>
        <div className="crm-profile-side" style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)', order: 2 }}>
          <Card title="Details">
            <div className="crm-form">
              {([['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['address', 'Address']] as const).map(([k, l]) => <label key={k}>{l}<input key={c[k] ?? ''} className="acq-input" defaultValue={c[k] ?? ''} onBlur={(e) => { if (e.target.value !== (c[k] ?? '')) void edit({ [k]: e.target.value }); }} /></label>)}
              <label>Status<select className="acq-input" value={c.status} onChange={(e) => void edit({ status: e.target.value })}><option value="lead">Lead</option><option value="customer">Customer</option><option value="inactive">Inactive</option></select></label>
              <label>Assigned to<select className="acq-input" value={c.assigneeId ?? ''} onChange={(e) => void edit({ assigneeId: e.target.value || null })}><option value="">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select></label>
              <label>Tags (comma separated)<input className="acq-input" defaultValue={(c.tags ?? []).join(', ')} onBlur={(e) => void edit({ tags: e.target.value })} /></label>
              <CustomFields entity="contact" values={c.custom} save={(custom) => void edit({ custom })} />
              {c.email && <p style={{ fontSize: 13 }}>Automated email: {c.emailOptOutAt ? <><Pill tone="acq-pill-gray">Unsubscribed {when(c.emailOptOutAt)}</Pill> <button className="acq-btn" onClick={() => { if (confirm('Only switch this back on if the customer asked to hear from you again.')) void act(`/api/crm-core/contacts/${id}/optout`, 'POST', { optedOut: false }); }}>Switch back on</button></> : <><Pill tone="acq-pill-green">On</Pill> <button className="acq-btn" onClick={() => void act(`/api/crm-core/contacts/${id}/optout`, 'POST', { optedOut: true })}>Mark as unsubscribed</button></>}</p>}
              <p className="acq-faint" style={{ fontSize: 12.5 }}>First seen {when(c.createdAt)}{c.source ? ` via ${sourceLabel(c.source)}` : ''}</p>
            </div>
          </Card>
          <Identities contactId={c.id} rows={c.identities} act={act} />
          <Deals rows={data.opportunities} add={`/crm/pipeline?contact=${c.id}`} />
          <Companies contactId={c.id} links={c.companies} done={reload} />
          <Card title={`Enquiries (${c.leads.length})`}>
            {c.leads.length === 0 ? <p className="acq-sub">No enquiries.</p> : c.leads.map((l) => (
              <div key={l.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--line-soft)' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><b>{l.service ?? 'General enquiry'}</b><Pill tone={statusTone(l.status)}>{statusLabel(l.status)}</Pill><span className="acq-faint" style={{ fontSize: 12.5 }}>{sourceLabel(l.source)} · {when(l.createdAt)}</span></div>
                <select className="acq-input" aria-label="Lead status" value={l.status} onChange={(e) => void act(`/api/crm-core/leads/${l.id}`, 'PATCH', { status: e.target.value })} style={{ marginTop: 6, width: 'auto', height: 36 }}>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>{' '}
                {(() => { const d = data.opportunities.find((x) => x.leadId === l.id); return d ? <Link className="acq-btn acq-btn-sm" href={`/crm/pipeline/${d.id}`}>See opportunity</Link> : !['lost', 'unqualified'].includes(l.status) && <button type="button" className="acq-btn acq-btn-sm" onClick={() => void sell(l.id)}>Create opportunity</button>; })()}
                <Qualification lead={l} save={(qualification) => void act(`/api/crm-core/leads/${l.id}`, 'PATCH', { qualification })} />
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                  <input className="acq-input" aria-label="Next action" placeholder="Next action, e.g. Send a quote" defaultValue={l.nextAction ?? ''} onBlur={(e) => e.target.value !== (l.nextAction ?? '') && void act(`/api/crm-core/leads/${l.id}`, 'PATCH', { nextAction: e.target.value })} style={{ flex: 1, minWidth: 160, height: 36 }} />
                  <input className="acq-input" type="date" aria-label="Next action date" defaultValue={l.nextActionAt?.slice(0, 10) ?? ''} onChange={(e) => void act(`/api/crm-core/leads/${l.id}`, 'PATCH', { nextActionAt: e.target.value ? new Date(`${e.target.value}T17:00:00`).toISOString() : null })} style={{ width: 'auto', height: 36 }} />
                </div>
              </div>))}
          </Card>
        </div>
        <div className="crm-profile-main" style={{ order: 1, minWidth: 0, display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <Suggestions rows={data.suggestions} contactId={c.id} members={members} name={name} done={reload} />
        <Card>
          <div className="crm-seg crm-tabs" role="group" aria-label="Customer history" style={{ marginBottom: 14 }}>
            {TABS.map((t) => <button key={t} type="button" className={`acq-btn acq-btn-sm${tab === t ? ' acq-btn-primary' : ''}`} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}{t !== 'Activity' && counts[t] ? ` (${counts[t]})` : ''}</button>)}
          </div>
          {tab === 'Activity' && <>
            <div className="crm-form" style={{ marginBottom: 14, maxWidth: 'none' }}>
              <textarea className="acq-input" aria-label="Add a note" placeholder="Add a note…" rows={2} value={note} onChange={(e) => setNote(e.target.value)} style={{ height: 'auto', padding: 8 }} />
              <div><button className="acq-btn acq-btn-primary" disabled={!note.trim()} onClick={async () => { if (await act(`/api/crm-core/contacts/${id}/notes`, 'POST', { body: note })) setNote(''); }}>Add note</button></div>
            </div>
            <Timeline events={timeline} name={name} />
          </>}
          {tab === 'Conversations' && (conversations.length === 0 ? <p className="acq-sub">No website or chat conversations with this person yet.</p> : <ConvRows rows={conversations} />)}
          {tab === 'Appointments' && <>
            {appointments.length === 0 ? <p className="acq-sub">No appointments yet.</p> : <ApptRows rows={appointments} />}
            <p style={{ marginTop: 10, fontSize: 13 }}><Link href={`/crm/appointments?contact=${c.id}`} style={{ textDecoration: 'underline', fontWeight: 600 }}>Book an appointment</Link></p>
          </>}
          {tab === 'Tasks' && <>
            <AddTask source="profile" leads={c.leads.map((l) => ({ id: l.id, label: l.service || 'General enquiry' }))} contactId={c.id} members={members} name={name} done={reload} />
            {tasks.length === 0 ? <p className="acq-sub">No tasks for this customer.</p> : <TaskRows tasks={tasks} name={name} onChange={reload} onError={setErr} />}
          </>}
          {tab === 'Emails' && <>
            {followUps.length > 0 && <>
              <div className="crm-head"><span>Follow-up sequences</span><Link href="/crm/follow-ups" style={{ textDecoration: 'underline', fontWeight: 600 }}>Manage</Link></div>
              <ul className="crm-list" style={{ marginBottom: 12 }}>{followUps.map((f) => (
                <li key={f.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{f.automation.name}</div><div className="acq-sub" style={{ fontSize: 13 }}>Started {day(f.enrolledAt)}{f.nextAt && f.status === 'active' ? ` · next ${when(f.nextAt)}` : ''}{f.stopReason ? ` · ${words(f.stopReason)}` : ''}</div></div><Pill tone="acq-pill-gray">{words(f.status)}</Pill></li>))}</ul>
              <div className="crm-head"><span>Emails</span></div>
            </>}
            {emails.length === 0 ? <p className="acq-sub">No automated emails to this person.</p> : <ul className="crm-list">{emails.map((m) => (
              <li key={m.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{m.subject}</div><div className="acq-sub" style={{ fontSize: 13 }}>{m.sentAt ? `Sent ${when(m.sentAt)}` : `Created ${day(m.createdAt)}`}</div></div><Pill tone="acq-pill-gray">{words(m.status)}</Pill></li>))}</ul>}
          </>}
        </Card>
        </div>
      </div>
    </>
  );
}

/** Further addresses and numbers. A message or enquiry from any of them is recognised as this person. */
function Identities({ contactId, rows, act }: { contactId: string; rows: { id: string; kind: string; value: string }[]; act: (url: string, method: string, body: unknown) => Promise<boolean> }) {
  const [kind, setKind] = useState('email'), [value, setValue] = useState('');
  const url = `/api/crm-core/contacts/${contactId}/identities`;
  return (
    <Card title="Other emails and phones">
      {rows.length > 0 && <ul className="crm-list" style={{ marginBottom: 8 }}>{rows.map((r) => <li key={r.id} className="crm-row"><div className="grow" style={{ overflowWrap: 'anywhere' }}>{r.value}</div><button type="button" className="acq-btn acq-btn-sm" aria-label={`Remove ${r.value}`} onClick={() => void act(url, 'DELETE', { id: r.id })}>Remove</button></li>)}</ul>}
      <form style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} onSubmit={async (e) => { e.preventDefault(); if (await act(url, 'POST', { kind, value })) setValue(''); }}>
        <select className="acq-input" aria-label="Email or phone" value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: 'auto' }}><option value="email">Email</option><option value="phone">Phone</option></select>
        <input className="acq-input" aria-label="Another email or phone" type={kind === 'email' ? 'email' : 'tel'} value={value} onChange={(e) => setValue(e.target.value)} style={{ flex: 1, minWidth: 140 }} />
        <button type="submit" className="acq-btn" disabled={!value.trim()}>Add</button>
      </form>
    </Card>
  );
}

/** The companies this person belongs to. Optional: nothing here is required. */
function Companies({ contactId, links, done }: { contactId: string; links: { role: string | null; company: { id: string; name: string } }[]; done: () => void }) {
  const [q, setQ] = useState(''), [err, setErr] = useState('');
  const { data } = useApi<{ companies: { id: string; name: string }[] }>(q.trim().length > 1 ? `/api/crm-core/companies?q=${encodeURIComponent(q)}` : null);
  const call = async (method: string, companyId: string) => { const r = await api(`/api/crm-core/contacts/${contactId}/companies`, { method, body: { companyId } }); if (r.ok) { setErr(''); setQ(''); done(); } else setErr(r.error); };
  const create = async () => { const r = await api<{ id: string }>('/api/crm-core/companies', { method: 'POST', body: { name: q.trim() } }); if (r.ok) await call('POST', r.j.id); else setErr(r.error); };
  const matches = (data?.companies ?? []).filter((c) => !links.some((l) => l.company.id === c.id)).slice(0, 5);
  return (
    <Card title="Company">
      <Err msg={err} />
      {links.length > 0 && <ul className="crm-list" style={{ marginBottom: 8 }}>{links.map((l) => (
        <li key={l.company.id} className="crm-row"><div className="grow"><Link href={`/crm/companies/${l.company.id}`} style={{ fontWeight: 600 }}>{l.company.name}</Link>{l.role && <span className="acq-faint"> · {l.role}</span>}</div><button type="button" className="acq-btn acq-btn-sm" onClick={() => void call('DELETE', l.company.id)}>Remove</button></li>))}</ul>}
      <input className="acq-input" aria-label="Add to a company" placeholder="Add to a company: type its name" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%' }} />
      {q.trim().length > 1 && data && <ul className="crm-list">
        {matches.map((c) => <li key={c.id} className="crm-row"><div className="grow">{c.name}</div><button type="button" className="acq-btn acq-btn-sm" onClick={() => void call('POST', c.id)}>Add</button></li>)}
        {!data.companies.some((c) => c.name.toLowerCase() === q.trim().toLowerCase()) && <li className="crm-row"><div className="grow">New company “{q.trim()}”</div><button type="button" className="acq-btn acq-btn-sm" onClick={() => void create()}>Create and add</button></li>}
      </ul>}
    </Card>
  );
}
