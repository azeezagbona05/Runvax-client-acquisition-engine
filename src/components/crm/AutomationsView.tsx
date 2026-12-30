'use client';
import { useState } from 'react';
import { api, useApi, useMembers } from './api';
import { Err, Pill, Title } from './parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

interface Step { position: number; delayMinutes: number; mode: string; subject: string; body: string; instructions: string | null; config?: { to?: string; dueDays?: number | null; priority?: string } | null }
const ACTION: Record<string, string> = { task: 'Add a task', assign: 'Give the customer an owner', notify: 'Tell a colleague' };
const isAction = (mode: string) => mode in ACTION;
interface Auto { id: string; kind: string; name: string; trigger: string; status: string; requireApproval: boolean; stopOn: string[]; windowStart: number; windowEnd: number; weekdaysOnly: boolean; inactiveDays: number | null; conditions: { sources?: string[]; serviceIds?: string[]; stageIds?: string[] } | null; steps: Step[]; activeRuns: number; sentLast30d: number }
interface List { automations: Auto[]; summary: { pendingApprovals: number; mailboxConnected: boolean; sentLast30d: number }; services: { id: string; name: string }[]; stages: { id: string; name: string }[]; triggers: { id: string; label: string; kinds: string[] }[] }
interface Approval { id: string; contact: { name: string | null; email: string | null } | null; contactId: string; automation: string; toEmail: string; subject: string; body: string; aiDrafted: boolean; stepPosition: number; warning: string | null }
interface Run { id: string; status: string; stopReason: string | null; currentStep: number; nextAt: string | null; enrolledAt: string; contactId: string; contact: { name: string | null; email: string | null } | null; automation: { name: string }; sends: { id: string; stepPosition: number; status: string; subject: string; skipReason: string | null }[] }

const STOP_LABEL: Record<string, string> = { replied: 'The customer replies', booked: 'They book an appointment', converted: 'The lead becomes a customer', lost: 'The lead is lost' };
const REASON: Record<string, string> = { replied: 'Customer replied', booked: 'Booked an appointment', converted: 'Became a customer', lost: 'Lead lost', opted_out: 'Unsubscribed', no_email: 'No email address', contact_gone: 'Contact removed', cancelled_by_staff: 'Stopped by your team', appointment_changed: 'Appointment changed', send_failed: 'Could not be sent', automation_archived: 'Automation archived', recipient_blocked: 'Recipient is blocked', bounced: 'Email address does not work' };
const SEND: Record<string, string> = { pending_approval: 'awaiting approval', done: 'done', working: 'in progress' };
const tone = (s: string) => (s === 'active' ? 'acq-pill-green' : s === 'paused' || s === 'draft' ? 'acq-pill-amber' : 'acq-pill-gray');
const blankStep = (kind: string): Step => ({ position: 0, delayMinutes: kind === 'followup' ? 1440 : 0, mode: 'template', subject: '', body: '', instructions: null });
const dur = (m: number) => (m === 0 ? 'right away' : m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`);

export default function AutomationsView({ kind }: { kind: 'followup' | 'email' }) {
  const isFollow = kind === 'followup';
  const { data, error, reload } = useApi<List>(`/api/crm-core/automations?kind=${kind}`);
  const approvals = useApi<{ approvals: Approval[] }>(`/api/crm-core/automations/approvals?kind=${kind}`);
  const [runStatus, setRunStatus] = useState('active');
  const runs = useApi<{ runs: Run[] }>(`/api/crm-core/automations/runs?kind=${kind}&status=${runStatus}`);
  const { members, name } = useMembers();
  const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const [ed, setEd] = useState<(Omit<Auto, 'id' | 'activeRuns' | 'sentLast30d' | 'status'> & { id?: string }) | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { subject: string; body: string }>>({});
  const refresh = () => { reload(); approvals.reload(); runs.reload(); };
  const call = async (url: string, method: string, body: Record<string, unknown>, ok = '') => { const r = await api(url, { method, body }); if (r.ok) { setErr(''); setNote(ok); refresh(); return true; } setErr(r.error); return false; };
  const triggers = data?.triggers.filter((t) => t.kinds.includes(kind)) ?? [];
  const newAuto = () => setEd({ kind, name: '', trigger: isFollow ? 'lead_created' : 'appointment_confirmed', requireApproval: true, stopOn: isFollow ? ['replied', 'booked', 'converted', 'lost'] : ['replied'], windowStart: 9, windowEnd: 17, weekdaysOnly: true, inactiveDays: 3, conditions: null, steps: [blankStep(kind)] });
  const setStep = (i: number, p: Partial<Step>) => setEd({ ...ed!, steps: ed!.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  const title = isFollow ? 'AI Follow-ups' : 'Email Automations';
  return (
    <>
      <Title title={title} sub={isFollow ? 'Follow up with leads who went quiet, by email, until they reply, book or you stop it. Nothing is sent without a person approving it unless an owner or admin allows it, and AI-written messages are always approved first.' : 'What happens by itself after a booking, a visit, a qualified enquiry or a sale: an email to the customer, a task, a new owner or a note to a colleague. You switch each one on, emails can wait for approval, and it stops if the customer replies.'} right={<button className="acq-btn acq-btn-primary" onClick={newAuto}>New {isFollow ? 'follow-up' : 'automation'}</button>} />
      <Err msg={error || err} />
      {note && <div role="status" className="acq-sub" style={{ marginBottom: 8 }}>{note}</div>}
      {data && !data.summary.mailboxConnected && <Card><p className="acq-sub">The organization&apos;s shared mailbox is not connected, so nothing that emails customers can be switched on yet. Automations that only add tasks, assign or tell a colleague work without it. Emails are sent only from that mailbox, never from RUNVAX&apos;s own address. An owner or admin connects it under <a href="/client-acquisition/integrations" style={{ textDecoration: 'underline' }}>Integrations</a>.</p></Card>}

      {ed && <Card title={ed.id ? 'Edit' : 'New'}>
        <div className="crm-form">
          <input className="acq-input" aria-label="Name" placeholder="Name, e.g. Quote follow-up" value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} />
          <label className="acq-faint" style={{ fontSize: 12.5 }}>Starts when<select className="acq-input" value={ed.trigger} onChange={(e) => setEd({ ...ed, trigger: e.target.value })}>{triggers.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
          {ed.trigger === 'lead_inactive' && <label className="acq-faint" style={{ fontSize: 12.5 }}>Days of silence first<input className="acq-input" type="number" min={1} value={ed.inactiveDays ?? 3} onChange={(e) => setEd({ ...ed, inactiveDays: Number(e.target.value) })} /></label>}
          {ed.trigger.startsWith('appointment') && data && data.services.length > 0 && <label className="acq-faint" style={{ fontSize: 12.5 }}>Only for these services (none ticked = all)<div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{data.services.map((s) => <label key={s.id}><input type="checkbox" checked={!!ed.conditions?.serviceIds?.includes(s.id)} onChange={(e) => { const cur = ed.conditions?.serviceIds ?? []; setEd({ ...ed, conditions: { ...ed.conditions, serviceIds: e.target.checked ? [...cur, s.id] : cur.filter((x) => x !== s.id) } }); }} /> {s.name}</label>)}</div></label>}
          {ed.trigger === 'deal_stage_changed' && data && <label className="acq-faint" style={{ fontSize: 12.5 }}>Only for these stages (none ticked = all)<div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{data.stages.map((s) => <label key={s.id}><input type="checkbox" checked={!!ed.conditions?.stageIds?.includes(s.id)} onChange={(e) => { const cur = ed.conditions?.stageIds ?? []; setEd({ ...ed, conditions: { ...ed.conditions, stageIds: e.target.checked ? [...cur, s.id] : cur.filter((x) => x !== s.id) } }); }} /> {s.name}</label>)}</div></label>}
          <div><b style={{ fontSize: 13 }}>Steps</b>
            {ed.steps.map((s, i) => <div key={i} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 10, marginTop: 8 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <b>#{i + 1}</b> wait <input className="acq-input" aria-label={`Wait before step ${i + 1}`} type="number" min={0} value={Math.round(s.delayMinutes / 60)} onChange={(e) => setStep(i, { delayMinutes: Number(e.target.value) * 60 })} style={{ width: 80 }} /> hours{i === 0 ? ' after it starts' : ' after the previous one'}
                <select className="acq-input" aria-label={`What step ${i + 1} does`} value={s.mode} onChange={(e) => setStep(i, { mode: e.target.value, config: isAction(e.target.value) ? { to: e.target.value === 'assign' ? 'rule' : 'owner', ...(e.target.value === 'task' ? { dueDays: 1, priority: 'normal' } : {}) } : null })} style={{ width: 'auto' }}><option value="template">Email the customer</option>{(isFollow || s.mode === 'ai') && <option value="ai">Email drafted by AI (you approve)</option>}{Object.entries(ACTION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                {ed.steps.length > 1 && <button className="acq-btn" onClick={() => setEd({ ...ed, steps: ed.steps.filter((_, j) => j !== i) })}>Remove</button>}
              </div>
              {isAction(s.mode) ? <ActionFields s={s} n={i + 1} set={(p) => setStep(i, p)} people={members.filter((m) => m.role !== 'viewer').map((m) => [m.userId, name(m.userId)])} /> : s.mode === 'ai' ? <input className="acq-input" style={{ marginTop: 6 }} aria-label={`What message ${i + 1} should achieve`} placeholder="What should this message achieve? e.g. Ask if they still want to book" value={s.instructions ?? ''} onChange={(e) => setStep(i, { instructions: e.target.value })} /> : <>
                <input className="acq-input" style={{ marginTop: 6 }} aria-label={`Subject of message ${i + 1}`} placeholder="Subject" value={s.subject} onChange={(e) => setStep(i, { subject: e.target.value })} />
                <textarea className="acq-input" style={{ marginTop: 6, minHeight: 90 }} aria-label={`Body of message ${i + 1}`} placeholder="Hello {{firstName}}, ..." value={s.body} onChange={(e) => setStep(i, { body: e.target.value })} /></>}
            </div>)}
            <button className="acq-btn" style={{ marginTop: 8 }} onClick={() => setEd({ ...ed, steps: [...ed.steps, blankStep(kind)] })}>Add a step</button>
            <p className="acq-faint" style={{ fontSize: 12, marginTop: 6 }}>In emails you can use {'{{firstName}}'}, {'{{name}}'}, {'{{business}}'}, {'{{service}}'}, {'{{staffName}}'} and {'{{appointmentTime}}'}. If a value is missing for someone, that message is skipped rather than sent with a blank. Every email gets an unsubscribe link.</p>
          </div>
          <div><b style={{ fontSize: 13 }}>Stop automatically when</b><div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>{Object.entries(STOP_LABEL).map(([k, l]) => <label key={k}><input type="checkbox" checked={ed.stopOn.includes(k)} onChange={(e) => setEd({ ...ed, stopOn: e.target.checked ? [...ed.stopOn, k] : ed.stopOn.filter((x) => x !== k) })} /> {l}</label>)}</div><span className="acq-faint" style={{ fontSize: 12 }}>Emails always stop if the customer unsubscribes or has no email address, and everything stops if they are removed.</span></div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>Send only between <input className="acq-input" aria-label="Window start" type="number" min={0} max={23} value={ed.windowStart} onChange={(e) => setEd({ ...ed, windowStart: Number(e.target.value) })} style={{ width: 70 }} /> and <input className="acq-input" aria-label="Window end" type="number" min={1} max={24} value={ed.windowEnd} onChange={(e) => setEd({ ...ed, windowEnd: Number(e.target.value) })} style={{ width: 70 }} /> o&apos;clock (your scheduling time zone) <label><input type="checkbox" checked={ed.weekdaysOnly} onChange={(e) => setEd({ ...ed, weekdaysOnly: e.target.checked })} /> weekdays only</label></div>
          <label><input type="checkbox" checked={ed.requireApproval} onChange={(e) => setEd({ ...ed, requireApproval: e.target.checked })} /> A person approves each email before it is sent <span className="acq-faint">(turning this off needs an owner or admin)</span></label>
          <div><button className="acq-btn acq-btn-primary" onClick={async () => { if (await call('/api/crm-core/automations', 'POST', { ...ed, kind }, 'Saved. Switch it on when you are ready.')) setEd(null); }}>Save</button> <button className="acq-btn" onClick={() => setEd(null)}>Cancel</button></div>
        </div></Card>}

      <Card title={`Waiting for approval${approvals.data ? ` (${approvals.data.approvals.length})` : ''}`}>
        {!approvals.data ? <Skeleton h={60} /> : approvals.data.approvals.length === 0 ? <p className="acq-sub">Nothing is waiting. Messages appear here before they are sent to a customer.</p> : approvals.data.approvals.map((a) => {
          const d = drafts[a.id] ?? { subject: a.subject, body: a.body };
          return <div key={a.id} style={{ borderTop: '1px solid var(--line)', padding: '10px 0' }}>
            <div className="crm-approval"><a href={`/crm/contacts/${a.contactId}`} style={{ fontWeight: 600 }}>{a.contact?.name || a.toEmail}</a> <span className="acq-faint">· {a.toEmail} · {a.automation} · message {a.stepPosition + 1}</span> {a.aiDrafted && <Pill tone="acq-pill-blue">Written by AI: check it</Pill>}</div>
            {a.warning && <p role="note" style={{ margin: '6px 0 0', color: 'var(--amber, #b45309)' }}>{a.warning}</p>}
            <input className="acq-input" aria-label="Subject" style={{ marginTop: 6 }} value={d.subject} onChange={(e) => setDrafts({ ...drafts, [a.id]: { ...d, subject: e.target.value } })} />
            <textarea className="acq-input" aria-label="Message" style={{ marginTop: 6, minHeight: 100 }} value={d.body} onChange={(e) => setDrafts({ ...drafts, [a.id]: { ...d, body: e.target.value } })} />
            <div style={{ marginTop: 6 }}><button className="acq-btn acq-btn-green" onClick={() => void call(`/api/crm-core/automations/sends/${a.id}`, 'PATCH', { action: 'approve', ...d }, 'Approved. It goes out when the send window is open.')}>Approve and send</button> <button className="acq-btn" onClick={() => void call(`/api/crm-core/automations/sends/${a.id}`, 'PATCH', { action: 'reject' }, 'Skipped that message.')}>Skip this message</button></div>
          </div>;
        })}
      </Card>

      <Card title={isFollow ? 'Follow-up sequences' : 'Automations'}>
        {!data && !error ? <Skeleton h={80} /> : data && data.automations.length === 0 ? <EmptyState title="None yet" body={isFollow ? 'Create a sequence that follows up with new or quiet leads.' : 'Create one that starts when an appointment is confirmed or missed, or a sale is won.'} /> : data && data.automations.map((a) => (
          <div key={a.id} style={{ borderTop: '1px solid var(--line)', padding: '10px 0' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><b>{a.name}</b> <Pill tone={tone(a.status)}>{a.status === 'draft' ? 'Off (draft)' : a.status === 'active' ? 'On' : 'Paused'}</Pill> {!a.requireApproval && a.steps.some((s) => !isAction(s.mode)) && <Pill tone="acq-pill-amber">Sends without approval</Pill>}</div>
            <div className="acq-faint" style={{ fontSize: 12.5 }}>{triggers.find((t) => t.id === a.trigger)?.label ?? a.trigger} · {a.steps.length} step{a.steps.length === 1 ? '' : 's'} ({a.steps.map((s) => dur(s.delayMinutes)).join(', ')}) · {a.activeRuns} in progress · {a.sentLast30d} emails sent in 30 days</div>
            <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="acq-btn" onClick={() => setEd({ ...a })}>Edit</button>
              {a.status === 'active' ? <button className="acq-btn" onClick={() => void call(`/api/crm-core/automations/${a.id}`, 'PATCH', { action: 'pause' }, 'Paused. Nothing more is sent until you switch it on again.')}>Pause</button> : <button className="acq-btn acq-btn-green" onClick={() => void call(`/api/crm-core/automations/${a.id}`, 'PATCH', { action: 'activate' }, 'It is on.')}>Switch on</button>}
              <button className="acq-btn acq-btn-danger" onClick={() => { if (confirm('Archive this? Everyone currently in it is stopped.')) void call(`/api/crm-core/automations/${a.id}`, 'PATCH', { action: 'archive' }, 'Archived.'); }}>Archive</button>
            </div>
          </div>))}
      </Card>

      <Card title="Who is in it">
        <div className="crm-bar"><select className="acq-input" aria-label="Show" value={runStatus} onChange={(e) => setRunStatus(e.target.value)} style={{ width: 'auto' }}><option value="active">In progress</option><option value="paused">Paused</option><option value="completed">Finished</option><option value="stopped">Stopped</option></select></div>
        {!runs.data ? <Skeleton h={60} /> : runs.data.runs.length === 0 ? <p className="acq-sub">No one here.</p> : <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Customer</th><th>Automation</th><th>Progress</th><th>Status</th><th /></tr></thead><tbody>{runs.data.runs.map((r) => (
          <tr key={r.id}><td data-primary><a href={`/crm/contacts/${r.contactId}`} style={{ fontWeight: 600 }}>{r.contact?.name || r.contact?.email || 'Customer'}</a><div className="acq-faint" style={{ fontSize: 12 }}>{r.contact?.email}</div></td><td data-label="Automation">{r.automation.name}</td>
            <td data-wide data-label="Progress" style={{ fontSize: 12.5 }}>{r.sends.map((s) => `#${s.stepPosition + 1} ${SEND[s.status] ?? s.status}${s.skipReason ? ` (${s.skipReason.replace(/_/g, ' ')})` : ''}`).join(' · ') || (r.nextAt ? `first step due ${new Date(r.nextAt).toLocaleString()}` : '')}{r.status === 'active' && r.nextAt && r.sends.length ? ` · next ${new Date(r.nextAt).toLocaleString()}` : ''}</td>
            <td data-wide><Pill tone={tone(r.status === 'completed' || r.status === 'stopped' ? 'x' : r.status)}>{r.status === 'stopped' ? `Stopped: ${REASON[r.stopReason ?? ''] ?? r.stopReason ?? ''}` : r.status === 'active' ? 'In progress' : r.status === 'paused' ? 'Paused' : 'Finished'}</Pill></td>
            <td data-actions style={{ whiteSpace: 'nowrap' }}>{(r.status === 'active' || r.status === 'paused') && <>
              {r.status === 'active' ? <button className="acq-btn" onClick={() => void call(`/api/crm-core/automations/runs/${r.id}`, 'PATCH', { action: 'pause' })}>Pause</button> : <button className="acq-btn" onClick={() => void call(`/api/crm-core/automations/runs/${r.id}`, 'PATCH', { action: 'resume' })}>Resume</button>} <button className="acq-btn" onClick={() => void call(`/api/crm-core/automations/runs/${r.id}`, 'PATCH', { action: 'replied' }, 'Marked as replied. Follow-ups stopped.')}>They replied</button> <button className="acq-btn acq-btn-danger" onClick={() => void call(`/api/crm-core/automations/runs/${r.id}`, 'PATCH', { action: 'cancel' }, 'Stopped.')}>Stop</button></>}</td></tr>))}</tbody></table></div>}
      </Card>
    </>
  );
}

/** A step that acts inside the CRM. */
function ActionFields({ s, n, set, people }: { s: Step; n: number; set: (p: Partial<Step>) => void; people: string[][] }) {
  const c = s.config ?? {}, cfg = (p: NonNullable<Step['config']>) => set({ config: { ...c, ...p } });
  return (
    <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
      {s.mode !== 'assign' && <input className="acq-input" aria-label={s.mode === 'task' ? `Task in step ${n}` : `What to tell them in step ${n}`} placeholder={s.mode === 'task' ? 'What needs doing? e.g. Call about the quote' : 'What should they know? e.g. A sale was won'} value={s.subject} onChange={(e) => set({ subject: e.target.value })} />}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        <label>{s.mode === 'notify' ? 'Tell' : 'Give it to'} <select className="acq-input" value={c.to ?? (s.mode === 'assign' ? 'rule' : 'owner')} onChange={(e) => cfg({ to: e.target.value })} style={{ width: 'auto' }}>{s.mode === 'assign' ? <option value="rule">Whoever your assignment rule picks</option> : <option value="owner">Whoever looks after the customer</option>}{people.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {s.mode === 'task' && <>
          <label>Due in (days)<input className="acq-input" type="number" min={0} max={365} value={c.dueDays ?? 1} onChange={(e) => cfg({ dueDays: Number(e.target.value) })} style={{ width: 90 }} /></label>
          <label>Priority<select className="acq-input" value={c.priority ?? 'normal'} onChange={(e) => cfg({ priority: e.target.value })} style={{ width: 'auto' }}><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select></label></>}
      </div>
      {s.mode === 'assign' && <p className="acq-faint" style={{ fontSize: 12, margin: 0 }}>Only customers nobody has yet. It never takes one from a colleague.</p>}
    </div>
  );
}
