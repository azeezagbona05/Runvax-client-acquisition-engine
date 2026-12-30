'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useMembers } from '@/components/crm/api';
import { Ago, Pill } from '@/components/crm/parts';

interface Rule { unit: string; every: number; day?: number }
const REPEATS: [string, string][] = [['', 'Does not repeat'], ['day:1', 'Every day'], ['weekday:1', 'Every weekday (Mon–Fri)'], ['week:1', 'Every week'], ['week:2', 'Every 2 weeks'], ['month:1', 'Every month'], ['month:3', 'Every 3 months'], ['month:12', 'Every year']];
const code = (r: Rule | null | undefined) => (r ? `${r.unit}:${r.every}` : '');
const rule = (c: string) => { const [unit, every] = c.split(':'); return c ? { unit, every: Number(every) } : null; };
export const repeatLabel = (r: Rule) => REPEATS.find(([k]) => k === code(r))?.[1] ?? `Every ${r.every} ${r.unit}s`;
function Repeat({ value, onChange, label }: { value: string; onChange: (v: string) => void; label?: string }) {
  const r = rule(value), known = REPEATS.some(([k]) => k === value);
  return <select className="acq-input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} style={{ width: 'auto' }}>{!known && r && <option value={value}>{repeatLabel(r)}</option>}{REPEATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
}

export interface Task { id: string; title: string; dueAt: string | null; assigneeId: string | null; doneAt: string | null; description?: string | null; notes?: string | null; priority?: string; source?: string; repeatRule?: Rule | null; contact?: { id: string; name: string | null; email: string | null; phone: string | null } }
type Member = { userId: string };

export function TaskRows({ tasks, name, onChange, onError }: { tasks: Task[]; name: (id: string | null | undefined) => string; onChange: () => void; onError: (m: string) => void }) {
  const [editing, setEditing] = useState('');
  const toggle = async (t: Task) => { const r = await api(`/api/crm-core/tasks/${t.id}`, { method: 'PATCH', body: { done: !t.doneAt } }); if (r.ok) { onError(''); onChange(); } else onError(r.error); };
  return (
    <ul className="crm-list">{tasks.map((t) => {
      const late = !t.doneAt && t.dueAt && new Date(t.dueAt).getTime() < new Date().setHours(0, 0, 0, 0);
      return (
        <li key={t.id} className="crm-row" style={{ flexWrap: 'wrap' }}>
          <input type="checkbox" checked={!!t.doneAt} onChange={() => void toggle(t)} aria-label={`${t.doneAt ? 'Reopen' : 'Complete'}: ${t.title}`} style={{ width: 18, height: 18 }} />
          <div className="grow">
            <div style={{ fontWeight: 600, textDecoration: t.doneAt ? 'line-through' : undefined }}>{t.title}</div>
            {t.description && <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{t.description}</div>}
            {t.notes && <div className="acq-faint" style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>Notes: {t.notes}</div>}
            <div className="acq-sub" style={{ fontSize: 13 }}>{t.contact && <><Link href={`/crm/contacts/${t.contact.id}`} style={{ textDecoration: 'underline' }}>{t.contact.name || t.contact.email || t.contact.phone || 'Unnamed'}</Link> · </>}{t.assigneeId ? name(t.assigneeId) : 'Unassigned'}{t.repeatRule && <> · Repeats {repeatLabel(t.repeatRule).toLowerCase()}</>}</div>
          </div>
          {t.priority && t.priority !== 'normal' && <Pill tone={t.priority === 'high' ? 'acq-pill-amber' : 'acq-pill-gray'}>{t.priority === 'high' ? 'High' : 'Low'}</Pill>}
          {t.dueAt ? <Pill tone={late ? 'acq-pill-red' : 'acq-pill-gray'}><Ago date iso={t.dueAt} /></Pill> : <span className="acq-faint" style={{ fontSize: 12.5 }}>No date</span>}
          <button type="button" className="acq-btn acq-btn-sm" aria-expanded={editing === t.id} aria-label={`Edit: ${t.title}`} onClick={() => setEditing(editing === t.id ? '' : t.id)}>Edit</button>
          {editing === t.id && <EditTask task={t} done={() => { setEditing(''); onError(''); onChange(); }} onError={onError} />}
        </li>);
    })}</ul>
  );
}

const localDate = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

function EditTask({ task, done, onError }: { task: Task; done: () => void; onError: (m: string) => void }) {
  const { members, name } = useMembers();
  const [f, setF] = useState({ title: task.title, description: task.description ?? '', notes: task.notes ?? '', priority: task.priority ?? 'normal', date: localDate(task.dueAt), assigneeId: task.assigneeId ?? '', repeat: code(task.repeatRule) });
  const save = async () => {
    // Only what changed is sent, so saving a note does not move the due time.
    const { date, assigneeId, repeat, ...rest } = f;
    const body: Record<string, unknown> = { ...rest };
    if (date !== localDate(task.dueAt)) body.dueAt = date ? new Date(`${date}T17:00:00`).toISOString() : null;
    if (assigneeId !== (task.assigneeId ?? '')) body.assigneeId = assigneeId || null;
    if (repeat !== code(task.repeatRule)) body.repeat = rule(repeat);
    const r = await api(`/api/crm-core/tasks/${task.id}`, { method: 'PATCH', body });
    if (r.ok) done(); else onError(r.error);
  };
  return (
    <form className="crm-form" style={{ width: '100%', maxWidth: 'none' }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label>Task<input className="acq-input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label>Details<textarea className="acq-input" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} style={{ height: 'auto', padding: 8 }} /></label>
      <label>Progress notes<textarea className="acq-input" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} style={{ height: 'auto', padding: 8 }} /></label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label>Due<input className="acq-input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        <label>Repeats<Repeat value={f.repeat} onChange={(repeat) => setF({ ...f, repeat })} /></label>
        <label>Priority<select className="acq-input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select></label>
        <label>Owner<select className="acq-input" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}><option value="">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select></label>
      </div>
      <div><button type="submit" className="acq-btn acq-btn-primary acq-btn-sm" disabled={!f.title.trim()}>Save task</button></div>
    </form>
  );
}

/** Add a task for one customer. A date without a time is due that day. */
export function AddTask({ contactId, members, name, done, source = 'manual', leads = [], opportunityId }: { contactId: string; members: Member[]; name: (id: string) => string; done: () => void; source?: string; leads?: { id: string; label: string }[]; opportunityId?: string }) {
  const [priority, setPriority] = useState('normal'), [leadId, setLeadId] = useState('');
  const [repeat, setRepeat] = useState('');
  const [title, setTitle] = useState(''), [date, setDate] = useState(''), [assigneeId, setAssignee] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await api('/api/crm-core/tasks', { method: 'POST', body: { contactId, opportunityId, title, source, priority, leadId: leadId || null, assigneeId: assigneeId || null, dueAt: date ? new Date(`${date}T17:00:00`).toISOString() : null, ...(repeat && date ? { repeat: rule(repeat) } : {}) } });
    setBusy(false);
    if (r.ok) { setTitle(''); setRepeat(''); setDate(''); setErr(''); done(); } else setErr(r.error);
  };
  return (
    <form className="crm-bar crm-add-task" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {err && <div role="alert" className="crm-err" style={{ width: '100%' }}>{err}</div>}
      <input className="acq-input" aria-label="Task" placeholder="What needs doing?" value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
      <span className="crm-phone-only">Due date</span>
      <input className="acq-input" aria-label="Due date" type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 'auto' }} />
      {date && <Repeat label="Repeats" value={repeat} onChange={setRepeat} />}
      <select className="acq-input" aria-label="Task owner" value={assigneeId} onChange={(e) => setAssignee(e.target.value)} style={{ width: 'auto' }}><option value="">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>
      <select className="acq-input" aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} style={{ width: 'auto' }}><option value="low">Low priority</option><option value="normal">Normal priority</option><option value="high">High priority</option></select>
      {leads.length > 0 && <select className="acq-input" aria-label="About which enquiry" value={leadId} onChange={(e) => setLeadId(e.target.value)} style={{ width: 'auto' }}><option value="">No particular enquiry</option>{leads.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select>}
      <button type="submit" className="acq-btn acq-btn-primary" disabled={busy || !title.trim()}>Add task</button>
    </form>
  );
}
