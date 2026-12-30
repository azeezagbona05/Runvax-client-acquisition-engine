'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Card } from '@/components/acq/ui';
import { capsOf, ROLE_BLURB, ROLE_LABEL, roleOf } from '@/components/acq/crm/roles';
import { call, send, who, type Person } from '@/components/acq/crm/shared';

export interface Workspace { me: { id: string; role: string; orgRole?: string; mode?: string; name: string | null; email: string }; users: Array<Person & { orgRole?: string }>; members: Array<{ id: string; email: string; role: string; orgRole?: string; status: string }> }

export function Team({ ws, reload }: { ws: Workspace; reload: () => Promise<void> }) {
  const [email, setEmail] = useState(''); const caps = capsOf(ws.me); const mine = roleOf(ws.me); const [role, setRole] = useState(caps.fiveRoles ? 'agent' : 'member'); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [leaving, setLeaving] = useState<{ id: string; to: string } | null>(null);
  const manager = caps.canManageTeam;
  const roleOptions = caps.fiveRoles ? [['admin', 'Admin'], ['manager', 'Manager'], ['agent', 'Agent'], ['viewer', 'Viewer']] : [['member', 'Member'], ['admin', 'Admin']];
  const shown = (r: string, o?: string) => (caps.fiveRoles ? ROLE_LABEL[roleOf({ role: r, orgRole: o, mode: 'org' })] : r === 'member' ? 'Member' : r.charAt(0).toUpperCase() + r.slice(1));
  const act = async (fn: () => ReturnType<typeof call>) => { setBusy(true); setErr(''); setMsg(''); const r = await fn(); setBusy(false); if (!r.ok) setErr(r.error); else { await reload(); return r.j; } return null; };
  return (
    <Card title="Your team">
      {caps.fiveRoles && <p className="acq-notice" style={{ marginBottom: 12 }}><b>You are {/^[aeiou]/i.test(ROLE_LABEL[mine]) ? 'an' : 'a'} {ROLE_LABEL[mine]}.</b> {ROLE_BLURB[mine]}</p>}
      <p className="acq-sub" style={{ marginBottom: 12 }}>Teammates sign in with their own account and see these contacts, who owns them and what to do next. They cannot see your campaigns, mailbox, billing or settings.</p>
      {err && <div role="alert" className="acq-notice">{err}</div>}{msg && <div role="status" className="acq-notice">{msg}</div>}
      <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>{ws.users.map((u) => <div key={u.id} style={{ display: 'flex', gap: 10, alignItems: 'center', border: '1px solid #e2e8f0', borderRadius: 12, padding: '8px 12px' }}><b style={{ flex: 1 }}>{who(u)}{u.id === ws.me.id ? ' (you)' : ''}</b><span className="acq-faint" style={{ fontSize: 12.5 }}>{u.email}</span><span className="acq-pill">{shown(u.role, u.orgRole)}</span></div>)}</div>
      {manager && <>
        {ws.members.filter((m) => m.status === 'invited').length > 0 && <div style={{ marginBottom: 12 }}><h3 style={{ fontSize: 14, fontWeight: 650, marginBottom: 6 }}>Waiting to join</h3>{ws.members.filter((m) => m.status === 'invited').map((m) => <div key={m.id} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13.5, marginBottom: 4 }}><span style={{ flex: 1 }}>{m.email} <span className="acq-faint">({shown(m.role, m.orgRole)})</span></span><button className="acq-btn acq-btn-sm" disabled={busy} onClick={() => void act(() => call(`/api/crm/team/${m.id}`, { method: 'DELETE' }))}>Cancel invitation</button></div>)}</div>}
        <h3 style={{ fontSize: 14, fontWeight: 650, marginBottom: 6 }}>Invite a teammate</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="acq-input" type="email" aria-label="Teammate email" placeholder="teammate@company.com" value={email} onChange={(e) => setEmail(e.target.value)} style={{ flex: 1, minWidth: 220, height: 36 }} />
          <select className="acq-input" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)} style={{ height: 36, width: 'auto' }}>{roleOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <button className="acq-btn acq-btn-primary acq-btn-sm" disabled={busy || !email.trim()} onClick={async () => { const j = await act(() => call('/api/crm/team', send('POST', { email, role }))); if (j) { setEmail(''); setMsg('Invited. Tell them to sign in (or sign up) at RUNVAX with that exact email address and verify it. They will land in the CRM.'); } }}>Invite</button>
        </div>
        <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>{caps.fiveRoles ? 'Admins manage the team. Managers see every contact and assign them. Agents work their own and unassigned contacts. Viewers can only read.' : 'Members can add notes and tasks, take unassigned contacts and work their own. Admins can also reassign contacts and manage the team.'}</p>
        {ws.users.filter((u) => (u.orgRole ?? u.role) !== 'owner' && u.id !== ws.me.id).length > 0 && <div style={{ marginTop: 14, display: 'grid', gap: 6 }}>
          <h3 style={{ fontSize: 14, fontWeight: 650 }}>Manage</h3>
          {ws.members.filter((m) => m.status === 'active' && (m.orgRole ?? m.role) !== 'owner').map((m) => <div key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13.5 }}><span style={{ flex: 1 }}>{m.email}</span>
            <select className="acq-input" aria-label={`Role for ${m.email}`} value={caps.fiveRoles ? (m.orgRole ?? 'agent') : m.role} onChange={(e) => void act(() => call(`/api/crm/team/${m.id}`, send('PATCH', { role: e.target.value })))} style={{ height: 32, width: 'auto' }}>{roleOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <button className="acq-btn acq-btn-sm" disabled={busy} onClick={() => setLeaving({ id: m.id, to: '' })}>Remove</button>
            {leaving?.id === m.id && <div role="group" aria-label={`Remove ${m.email}`} className="acq-notice" style={{ flexBasis: '100%', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {caps.fiveRoles ? <label style={{ flex: 1, minWidth: 220 }}>Who takes over their customers, tasks and deals?{' '}
                <select className="acq-input" value={leaving.to} onChange={(e) => setLeaving({ id: m.id, to: e.target.value })} style={{ height: 40, width: 'auto', maxWidth: '100%' }}><option value="">Nobody yet (unassigned)</option>{ws.users.filter((u) => u.email !== m.email && (u.orgRole ?? u.role) !== 'viewer').map((u) => <option key={u.id} value={u.id}>{who(u)}</option>)}</select></label> : <span style={{ flex: 1 }}>Their contacts and open tasks become unassigned.</span>}
              <button className="acq-btn acq-btn-primary acq-btn-sm" disabled={busy} onClick={() => { const to = leaving.to; setLeaving(null); void act(() => call(`/api/crm/team/${m.id}`, send('DELETE', { transferTo: to || null }))); }}>Remove from team</button>
              <button className="acq-btn acq-btn-sm" onClick={() => setLeaving(null)}>Cancel</button></div>}</div>)}
        </div>}
      </>}
    </Card>
  );
}

/** The team screen on its own: loads the workspace itself, so Settings can show it without the rest of the CRM. */
export default function TeamPanel() {
  const [ws, setWs] = useState<Workspace | null>(null); const [err, setErr] = useState('');
  const load = useCallback(async () => { const r = await call<Workspace>('/api/crm/team'); if (r.ok) { setWs(r.j); setErr(''); } else setErr(r.error); }, []);
  useEffect(() => { void load(); }, [load]);
  if (err) return <div role="alert" className="acq-notice">{err.includes('database') || err.includes('installed') ? 'Team management is not available yet. The database update for it has not been applied.' : err}</div>;
  if (!ws) return <div style={{ display: 'flex', gap: 8 }}><Loader2 size={16} className="animate-spin" /> Loading…</div>;
  return <Team ws={ws} reload={load} />;
}
