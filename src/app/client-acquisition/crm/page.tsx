'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Card, EmptyState } from '@/components/acq/ui';
import ContactPanel from '@/components/acq/crm/ContactPanel';
import { Team, type Workspace } from '@/components/acq/crm/TeamPanel';
import { capsOf } from '@/components/acq/crm/roles';
import { ago, call, dateLabel, send, STAGES, stageLabel, who, type Person } from '@/components/acq/crm/shared';

type Tab = 'today' | 'contacts' | 'tasks' | 'team';
interface QueueItem { leadId: string; score: number; reasons: string[]; action: string; business: string | null; name: string | null; email: string; stage: string; campaign: string; assigneeName: string | null; unassigned: boolean }
interface ContactRow { id: string; email: string; name: string | null; business: string | null; stage: string; campaign: string; assigneeId: string | null; assigneeName: string | null; nextTask: { title: string; dueAt: string | null } | null; lastTouchAt: string | null; needsAttention: boolean }
interface TaskRow { id: string; title: string; dueAt: string | null; assigneeName: string | null; overdue: boolean; contact: { id: string; label: string } | null }

function Today({ me, open, version, ws }: { me: string; open: (id: string) => void; version: number; ws: Workspace }) {
  const [scope, setScope] = useState<'mine' | 'all'>('mine'); const [list, setList] = useState<QueueItem[] | null>(null); const [err, setErr] = useState('');
  useEffect(() => { void call<{ queue: QueueItem[] }>(`/api/crm/today?scope=${scope}`).then((r) => { if (r.ok) { setList(r.j.queue); setErr(''); } else setErr(r.error); }); }, [scope, version]);
  return (
    <Card title="Who to reach out to today">
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className={`acq-btn acq-btn-sm${scope === 'mine' ? ' acq-btn-primary' : ''}`} onClick={() => setScope('mine')}>Mine and unassigned</button>
        <button className={`acq-btn acq-btn-sm${scope === 'all' ? ' acq-btn-primary' : ''}`} onClick={() => setScope('all')}>{ws.me.mode === 'org' && !capsOf(ws.me).seesEverything ? 'Everything I can see' : 'Whole team'}</button>
        <span className="acq-faint" style={{ fontSize: 12.5 }}>Most urgent first. Each line says why.</span>
      </div>
      {err && <div role="alert" className="acq-notice">{err}</div>}
      {!list && !err ? <Loader2 size={16} className="animate-spin" /> : list && list.length === 0 ? <EmptyState title="Nobody needs you right now" body="When a contact replies, a task is due or a meeting passes without an update, they appear here." />
        : <div style={{ display: 'grid', gap: 10 }}>{list?.map((i) => (
          <button key={i.leadId} onClick={() => open(i.leadId)} style={{ textAlign: 'left', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, background: '#fff', cursor: 'pointer', display: 'grid', gap: 4 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><b style={{ flex: 1, minWidth: 140 }}>{i.business || i.name || i.email}</b><span className="acq-pill acq-pill-amber">{i.action}</span>{i.unassigned ? <span className="acq-pill">Unassigned</span> : <span className="acq-pill acq-pill-blue">{i.assigneeName === me ? 'Mine' : i.assigneeName}</span>}</div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, color: '#475569' }}>{i.reasons.slice(0, 3).map((r) => <li key={r}>{r}</li>)}</ul>
            <div className="acq-faint" style={{ fontSize: 12 }}>{stageLabel(i.stage)} · {i.campaign}</div>
          </button>))}</div>}
    </Card>
  );
}

function Contacts({ open, ws, version }: { open: (id: string) => void; ws: Workspace; version: number }) {
  const [q, setQ] = useState(''); const [stage, setStage] = useState(''); const [assignee, setAssignee] = useState(''); const [rows, setRows] = useState<ContactRow[] | null>(null); const [total, setTotal] = useState(0); const [err, setErr] = useState('');
  useEffect(() => { const t = setTimeout(() => { void call<{ contacts: ContactRow[]; total: number }>(`/api/crm/contacts?q=${encodeURIComponent(q)}&stage=${stage}&assignee=${assignee}&limit=100`).then((r) => { if (r.ok) { setRows(r.j.contacts); setTotal(r.j.total); setErr(''); } else setErr(r.error); }); }, 250); return () => clearTimeout(t); }, [q, stage, assignee, version]);
  return (
    <Card title={`Contacts${rows ? ` (${total})` : ''}`}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <input className="acq-input" aria-label="Search contacts" placeholder="Search name, business or email" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 200, height: 36 }} />
        <select className="acq-input" aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)} style={{ height: 36, width: 'auto' }}><option value="">All stages</option>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="acq-input" aria-label="Owner" value={assignee} onChange={(e) => setAssignee(e.target.value)} style={{ height: 36, width: 'auto' }}><option value="">Everyone</option><option value="me">Mine</option><option value="none">Unassigned</option>{ws.users.filter((u) => u.id !== ws.me.id).map((u) => <option key={u.id} value={u.id}>{who(u)}</option>)}</select>
      </div>
      {err && <div role="alert" className="acq-notice">{err}</div>}
      {!rows && !err ? <Loader2 size={16} className="animate-spin" /> : rows && rows.length === 0 ? <EmptyState title="No contacts match" body="Contacts appear here when they are added to a campaign." />
        : <div style={{ display: 'grid', gap: 8 }}>{rows?.map((r) => (
          <button key={r.id} onClick={() => open(r.id)} style={{ textAlign: 'left', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px', background: '#fff', cursor: 'pointer', display: 'grid', gap: 2 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><b style={{ flex: 1, minWidth: 140 }}>{r.business || r.name || r.email}</b>{r.needsAttention && <span className="acq-pill acq-pill-amber">Needs attention</span>}<span className="acq-pill">{stageLabel(r.stage)}</span><span className="acq-pill acq-pill-blue">{r.assigneeName ?? 'Unassigned'}</span></div>
            <div className="acq-faint" style={{ fontSize: 12.5 }}>{r.email} · last activity {ago(r.lastTouchAt)}{r.nextTask ? ` · Next: ${r.nextTask.title}${r.nextTask.dueAt ? ` (${dateLabel(r.nextTask.dueAt)})` : ''}` : ''}</div>
          </button>))}</div>}
    </Card>
  );
}

function Tasks({ open, version, bump, ws }: { open: (id: string) => void; version: number; bump: () => void; ws: Workspace }) {
  const caps = capsOf(ws.me);
  const [scope, setScope] = useState<'mine' | 'all'>('mine'); const [rows, setRows] = useState<TaskRow[] | null>(null); const [err, setErr] = useState('');
  useEffect(() => { void call<{ tasks: TaskRow[] }>(`/api/crm/tasks?scope=${scope}`).then((r) => { if (r.ok) { setRows(r.j.tasks); setErr(''); } else setErr(r.error); }); }, [scope, version]);
  const done = async (id: string) => { const r = await call(`/api/crm/tasks/${id}`, send('PATCH', { done: true })); if (!r.ok) setErr(r.error); else bump(); };
  return (
    <Card title="Tasks">
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}><button className={`acq-btn acq-btn-sm${scope === 'mine' ? ' acq-btn-primary' : ''}`} onClick={() => setScope('mine')}>Mine</button><button className={`acq-btn acq-btn-sm${scope === 'all' ? ' acq-btn-primary' : ''}`} onClick={() => setScope('all')}>Whole team</button></div>
      {err && <div role="alert" className="acq-notice">{err}</div>}
      {!rows && !err ? <Loader2 size={16} className="animate-spin" /> : rows && rows.length === 0 ? <EmptyState title="No open tasks" body="Add a task from any contact to remember the next step." />
        : <div style={{ display: 'grid', gap: 8 }}>{rows?.map((t) => (
          <div key={t.id} style={{ display: 'flex', gap: 10, alignItems: 'center', border: '1px solid #e2e8f0', borderRadius: 12, padding: '8px 12px', flexWrap: 'wrap' }}>
            {caps.canWrite && <button className="acq-btn acq-btn-sm" aria-label={`Mark done: ${t.title}`} onClick={() => void done(t.id)}><Check size={13} /></button>}
            <span style={{ flex: 1, minWidth: 160 }}>{t.title}{t.contact && <> · <button className="acq-link" onClick={() => open(t.contact!.id)}>{t.contact.label}</button></>}</span>
            {t.overdue && <span className="acq-pill acq-pill-red">Overdue</span>}<span className="acq-faint" style={{ fontSize: 12.5 }}>{t.assigneeName ?? 'Unassigned'}{t.dueAt ? ` · ${dateLabel(t.dueAt)}` : ''}</span>
          </div>))}</div>}
    </Card>
  );
}

export default function CrmPage() {
  const [tab, setTab] = useState<Tab>('today'); const [ws, setWs] = useState<Workspace | null>(null); const [err, setErr] = useState(''); const [open, setOpen] = useState(''); const [version, setVersion] = useState(0);
  const load = useCallback(async () => { const r = await call<Workspace>('/api/crm/team'); if (r.ok) { setWs(r.j); setErr(''); } else setErr(r.error); }, []);
  useEffect(() => { void load(); }, [load]);
  const bump = () => setVersion((v) => v + 1);
  const tabs: Array<[Tab, string]> = [['today', 'Today'], ['contacts', 'Contacts'], ['tasks', 'Tasks'], ['team', 'Team']];
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>
        <h1 className="acq-page-title">CRM</h1>
        <p className="acq-sub" style={{ marginTop: 2, maxWidth: 720 }}>One place for the whole team: who to reach out to, who owns each contact, and what has happened with them.</p>
      </div>
      {err && <div role="alert" className="acq-notice">{err.includes('database') || err.includes('installed') ? 'The CRM is not available yet. The database update for it has not been applied.' : err}</div>}
      {ws && <>
        <div role="tablist" aria-label="CRM" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`acq-btn acq-btn-sm${tab === k ? ' acq-btn-primary' : ''}`} onClick={() => setTab(k)}>{l}</button>)}</div>
        {tab === 'today' && <Today me={ws.me.name || ws.me.email} open={setOpen} version={version} ws={ws} />}
        {tab === 'contacts' && <Contacts open={setOpen} ws={ws} version={version} />}
        {tab === 'tasks' && <Tasks open={setOpen} version={version} bump={bump} ws={ws} />}
        {tab === 'team' && <Team ws={ws} reload={load} />}
      </>}
      {!ws && !err && <div style={{ display: 'flex', gap: 8 }}><Loader2 size={16} className="animate-spin" /> Loading…</div>}
      {open && <ContactPanel id={open} onClose={() => setOpen('')} onChanged={bump} />}
    </div>
  );
}
