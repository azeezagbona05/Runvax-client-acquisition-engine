'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, day, useApi } from '@/components/crm/api';
import { Err, Pill, Title } from '@/components/crm/parts';
import { Card, EmptyState, Kebab, Skeleton } from '@/components/acq/ui';
import { ALL_PERMISSIONS, PERMISSIONS, SCOPE_LABEL, SCOPES, type Permission, type Scope } from '@/lib/crm/sales/permissions';
import { Ask, Buttons, Dialog } from '@/components/crm/sales/ui';

interface Member { userId: string; name: string | null; email: string | null; status: string; joinedAt: string; role: string; choice: string; roleName: string; reportsToId: string | null }
interface Invite { id: string; email: string; roleName: string; choice: string; sentAt: string | null; expiresAt: string; expired: boolean }
interface Own { id: string; name: string; base: string; scope: Scope; perms: Permission[] }
interface Data { me: string; canManage: boolean; grantable: string[]; members: Member[]; invitations: Invite[]; roles: { base: { role: string; name: string; hint: string }[]; ready: { key: string; name: string; hint: string; scope: Scope; perms: Permission[] }[]; own: Own[] } }
const called = (m: Member) => m.name || m.email || 'Team member';

export default function TeamPage() {
  const { data, error, reload } = useApi<Data>('/api/crm-core/sales-team');
  const [box, setBox] = useState<'invite' | Own | 'role' | null>(null), [ask, setAsk] = useState<{ remove?: Member; invite?: Invite; role?: Own } | null>(null), [heir, setHeir] = useState(''), [err, setErr] = useState(''), [said, setSaid] = useState('');
  const send = async (url: string, method: string, body: object, ok: string) => { const r = await api(url, { method, body }); if (!r.ok) { setErr(r.error); setSaid(''); return r.error; } setErr(''); setSaid(ok); reload(); };
  const options = data ? [...data.roles.base.filter((r) => data.grantable.includes(r.role)).map((r) => ({ key: r.role, name: r.name, hint: r.hint })), ...data.roles.ready.map((r) => ({ key: r.key, name: r.name, hint: r.hint })), ...data.roles.own.map((r) => ({ key: r.id, name: r.name, hint: `${SCOPE_LABEL[r.scope]}.` }))] : [];
  const live = data?.members.filter((m) => m.status === 'active') ?? [];
  return (
    <>
      <Title title="Sales team" sub="Who works here, what each person may do and whose customers they see." right={data?.canManage && <button type="button" className="acq-btn acq-btn-primary" onClick={() => setBox('invite')}>Invite somebody</button>} />
      {error && !data ? <Card><EmptyState title="Only managers see the team" body={`${error} Your own commission and results are still here for you.`} action={<div className="crm-actions" style={{ justifyContent: 'center' }}><Link className="acq-btn acq-btn-primary" href="/crm/commission">My commission</Link><Link className="acq-btn" href="/crm/reports/sales">My sales report</Link></div>} /></Card> : <Err msg={err || error} />}{said && <p role="status" className="crm-ok">{said}</p>}
      {!data ? !error && <Skeleton h={220} /> : <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <Card title={`People (${live.length})`} right={<Link href="/crm/reports/sales" className="acq-link">See how everybody is doing</Link>}>
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Name</th><th>Role</th><th>Reports to</th><th>Joined</th><th /></tr></thead>
            <tbody>{data.members.map((m) => {
              const fixed = !data.canManage || m.userId === data.me || (m.role === 'owner' && !data.grantable.includes('owner'));
              return <tr key={m.userId} style={m.status === 'active' ? undefined : { opacity: .6 }}>
                <td data-primary><b>{called(m)}</b>{m.userId === data.me && <span className="acq-faint"> (you)</span>}{m.status !== 'active' && <> <Pill tone="acq-pill-gray">{m.status}</Pill></>}{m.name && <div className="acq-sub" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{m.email}</div>}</td>
                <td data-label="Role">{fixed ? m.roleName : <select className="acq-input" aria-label={`Role of ${called(m)}`} value={m.choice} onChange={(e) => void send('/api/crm-core/sales-team', 'PATCH', { userId: m.userId, choice: e.target.value }, `${called(m)} now has the role ${options.find((o) => o.key === e.target.value)?.name}.`)} style={{ width: 'auto', height: 36 }}>{!options.some((o) => o.key === m.choice) && <option value={m.choice}>{m.roleName}</option>}{options.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}</select>}</td>
                <td data-label="Reports to">{data.canManage ? <select className="acq-input" aria-label={`Who ${called(m)} reports to`} value={m.reportsToId ?? ''} onChange={(e) => void send('/api/crm-core/sales-team', 'PATCH', { userId: m.userId, reportsToId: e.target.value || null }, 'Saved.')} style={{ width: 'auto', height: 36 }}><option value="">Nobody</option>{live.filter((x) => x.userId !== m.userId).map((x) => <option key={x.userId} value={x.userId}>{called(x)}</option>)}</select> : m.reportsToId ? called(data.members.find((x) => x.userId === m.reportsToId)!) : '—'}</td>
                <td data-label="Joined">{day(m.joinedAt)}</td>
                <td data-actions>{!fixed && <button type="button" className="acq-btn acq-btn-sm" onClick={() => { setHeir(''); setAsk({ remove: m }); }}>Remove</button>}</td></tr>;
            })}</tbody></table></div>
        </Card>
        {data.canManage && <Card title={`Invitations (${data.invitations.length})`}>
          {data.invitations.length === 0 ? <p className="acq-sub">Nobody is waiting to join.</p> : <ul className="crm-list">{data.invitations.map((i) => <li key={i.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{i.email}</div><div className="acq-sub" style={{ fontSize: 13 }}>{i.roleName} · {i.expired ? 'expired' : `link works until ${day(i.expiresAt)}`}{i.sentAt ? '' : ' · the email was not sent'}</div></div>{i.expired && <Pill tone="acq-pill-gray">Expired</Pill>}
            <Kebab label={`Options for ${i.email}`} items={[{ label: 'Send a new link', onClick: () => void send('/api/crm-core/sales-team', 'POST', { email: i.email, choice: i.choice }, `A new link was made for ${i.email}. The earlier one no longer works.`) }, { label: 'Cancel the invitation', danger: true, onClick: () => setAsk({ invite: i }) }]} /></li>)}</ul>}
        </Card>}
        <Card title="Roles" right={data.canManage && <button type="button" className="acq-btn acq-btn-sm" onClick={() => setBox('role')}>Make a role</button>}>
          <ul className="crm-list">
            {data.roles.base.map((r) => <li key={r.role} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{r.name}</div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{r.hint}</div></div></li>)}
            {data.roles.ready.map((r) => <li key={r.key} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{r.name}</div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{r.hint}</div></div></li>)}
            {data.roles.own.map((r) => <li key={r.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{r.name} <Pill tone="acq-pill-purple">Yours</Pill></div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{SCOPE_LABEL[r.scope]}. {r.perms.length} of {ALL_PERMISSIONS.length} permissions.</div></div>{data.canManage && <Kebab label={`Options for ${r.name}`} items={[{ label: 'Change', onClick: () => setBox(r) }, { label: 'Remove', danger: true, onClick: () => setAsk({ role: r }) }]} />}</li>)}
          </ul>
        </Card>
      </div>}
      {box === 'invite' && data && <InviteForm options={options} people={live} close={() => setBox(null)} done={(t) => { setSaid(t); setErr(''); reload(); }} />}
      {box && box !== 'invite' && data && <RoleForm role={box === 'role' ? undefined : box} close={() => setBox(null)} done={() => { setSaid('Role saved.'); setErr(''); reload(); }} />}
      {ask?.remove && <Ask title={`Remove ${called(ask.remove)}?`} label="Remove" danger close={() => setAsk(null)} body={<><p>They lose access at once. Sales they made keep their name.</p><label style={{ display: 'grid', gap: 4, marginTop: 10, fontWeight: 600 }}>Who takes over their customers and open work?<select className="acq-input" value={heir} onChange={(e) => setHeir(e.target.value)}><option value="">Nobody: leave it unassigned</option>{live.filter((x) => x.userId !== ask.remove!.userId).map((x) => <option key={x.userId} value={x.userId}>{called(x)}</option>)}</select></label></>}
        run={() => send('/api/orgs/members', 'DELETE', { userId: ask.remove!.userId, ...(heir ? { transferTo: heir } : {}) }, `${called(ask.remove!)} was removed.`)} />}
      {ask?.invite && <Ask title={`Cancel the invitation to ${ask.invite.email}?`} body="Their link stops working." label="Cancel the invitation" danger close={() => setAsk(null)} run={() => send('/api/orgs/invitations', 'DELETE', { invitationId: ask.invite!.id }, 'Invitation cancelled.')} />}
      {ask?.role && <Ask title={`Remove the role ${ask.role.name}?`} body="Only a role nobody has can be removed." label="Remove" danger close={() => setAsk(null)} run={() => send('/api/crm-core/sales-team/roles', 'DELETE', { id: ask.role!.id }, 'Role removed.')} />}
      {data && !data.members.length && <EmptyState title="Nobody here yet" />}
    </>
  );
}

function InviteForm({ options, people, close, done }: { options: { key: string; name: string; hint: string }[]; people: Member[]; close: () => void; done: (said: string) => void }) {
  const [f, setF] = useState({ email: '', choice: 'agent', reportsToId: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [link, setLink] = useState(''), [copied, setCopied] = useState(false);
  const go = async () => { setBusy(true); const r = await api<{ sent: boolean; joinUrl: string }>('/api/crm-core/sales-team', { method: 'POST', body: f }); setBusy(false); if (!r.ok) return setErr(r.error); if (r.j.sent) { done(`Invitation sent to ${f.email}.`); close(); } else { setLink(r.j.joinUrl); done(`Invitation made for ${f.email}.`); } };
  if (link) return <Dialog title="Give them this link" close={close}><div className="crm-form"><p className="acq-sub">The email could not be sent, so pass this on yourself. It works once, for {f.email} only, and is not shown again.</p><input className="acq-input" readOnly aria-label="Invitation link" value={link} onFocus={(e) => e.target.select()} /><div className="crm-actions"><button type="button" className="acq-btn acq-btn-primary" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy the link'}</button><button type="button" className="acq-btn" onClick={close}>Done</button></div></div></Dialog>;
  return (
    <Dialog title="Invite somebody to your team" close={close} busy={busy}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Err msg={err} />
        <label>Email<input className="acq-input" type="email" required autoFocus value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label>Role<select className="acq-input" value={f.choice} onChange={(e) => setF({ ...f, choice: e.target.value })}>{options.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}</select></label>
        <p className="acq-sub" style={{ fontSize: 13 }}>{options.find((o) => o.key === f.choice)?.hint}</p>
        <label>Reports to (optional)<select className="acq-input" value={f.reportsToId} onChange={(e) => setF({ ...f, reportsToId: e.target.value })}><option value="">Nobody</option>{people.map((m) => <option key={m.userId} value={m.userId}>{called(m)}</option>)}</select></label>
        <Buttons busy={busy} label="Send the invitation" close={close} />
      </form>
    </Dialog>
  );
}

function RoleForm({ role, close, done }: { role?: Own; close: () => void; done: () => void }) {
  const [f, setF] = useState({ name: role?.name ?? '', base: role?.base ?? 'agent', scope: role?.scope ?? 'own' as Scope, perms: role?.perms ?? (['products.view', 'sales.view', 'sales.create'] as Permission[]) }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const groups = Array.from(new Set(ALL_PERMISSIONS.map((p) => PERMISSIONS[p].group)));
  const save = async () => { setBusy(true); const r = await api('/api/crm-core/sales-team/roles', { method: 'POST', body: { id: role?.id, ...f } }); setBusy(false); if (r.ok) { done(); close(); } else setErr(r.error); };
  return (
    <Dialog title={role ? `Change the role ${role.name}` : 'Make a role'} close={close} busy={busy} wide>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Err msg={err} />
        <label>Name<input className="acq-input" required maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="crm-two">
          <label>Whose customers and sales they see<select className="acq-input" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as Scope })}>{SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABEL[s]}</option>)}</select></label>
          <label>Customers, leads and tasks<select className="acq-input" value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })}><option value="agent">Can change them</option><option value="viewer">Can only look at them</option></select></label>
        </div>
        <div className="crm-perms">{groups.map((g) => <fieldset key={g}><legend>{g}</legend>{ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].group === g).map((p) => <label key={p}><input type="checkbox" checked={f.perms.includes(p)} onChange={(e) => setF({ ...f, perms: e.target.checked ? [...f.perms, p] : f.perms.filter((x) => x !== p) })} /><span>{PERMISSIONS[p].label}</span></label>)}</fieldset>)}</div>
        {role && <p className="acq-faint" style={{ fontSize: 12.5 }}>Everybody with this role gets the change straight away.</p>}
        <Buttons busy={busy} label="Save role" close={close} />
      </form>
    </Dialog>
  );
}
