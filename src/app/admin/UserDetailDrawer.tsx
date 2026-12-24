'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';

/* eslint-disable @typescript-eslint/no-explicit-any */
type D = Record<string, any>;
const date = (s?: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const dt = (s?: string | null) => (s ? new Date(s).toLocaleString() : '—');
const TABS = ['Overview', 'Organizations', 'Billing', 'Credits & usage', 'AI agents', 'Security', 'Timeline', 'Support'] as const;
type Tab = (typeof TABS)[number];

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  if (!rows.length) return <p className="text-sm text-gray-500 py-4 text-center">Nothing here yet.</p>;
  return (<div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">{head.map((h) => <th key={h} className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map((r, i) => <tr key={i} className="text-gray-300">{r.map((c, j) => <td key={j} className="py-2 pr-4 align-top">{c}</td>)}</tr>)}</tbody></table></div>);
}
const Stat = ({ k, v }: { k: string; v: React.ReactNode }) => (<div className="bg-gray-900 border border-white/10 rounded-xl p-4"><p className="text-lg font-black text-white break-all">{v}</p><p className="text-[11px] text-gray-500 uppercase tracking-wide mt-1">{k}</p></div>);
const money = (n: number, c: string | null) => `${(n / 100).toLocaleString()} ${c ?? '(currency not recorded)'}`;

/** Side panel with one user's full detail. Suspend / reactivate here is audited and needs a reason. Plan changes stay in the All users table. */
export default function UserDetailDrawer({ userId, onClose, onChanged }: { userId: string; onClose: () => void; onChanged?: () => void }) {
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(''); const [tab, setTab] = useState<Tab>('Overview');
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const load = useCallback(() => { fetch(`/api/admin/users/${userId}/detail`).then(async (r) => { if (!r.ok) throw new Error(r.status === 404 ? 'User not found' : 'Could not load the user'); return r.json(); }).then(setD).catch((e: Error) => setErr(e.message)); }, [userId]);
  useEffect(load, [load]);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);

  async function act(action: 'suspend' | 'reactivate') {
    if (reason.trim().length < 5) { setMsg('Give a reason of at least 5 characters.'); return; }
    if (!window.confirm(`${action === 'suspend' ? 'Suspend' : 'Reactivate'} ${d?.user.email}? ${action === 'suspend' ? 'They are signed out of API use and cannot sign in.' : 'They can sign in again.'}`)) return;
    setBusy(true); setMsg('');
    const r = await fetch(`/api/admin/users/${userId}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, reason, confirm: true }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) { setMsg(j.error || 'The change could not be saved.'); return; }
    setReason(''); setMsg(j.isSuspended ? 'Account suspended.' : 'Account reactivated.'); load(); onChanged?.();
  }

  const u = d?.user;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose} role="dialog" aria-modal="true" aria-label="User detail">
      <div className="w-full max-w-3xl h-full overflow-y-auto bg-gray-950 border-l border-white/10 p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div><h2 className="text-lg font-black text-white">{u?.name || u?.email || 'User'}</h2>{u && <p className="text-xs text-gray-500">{u.email} · joined {date(u.createdAt)}</p>}</div>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        {err && <p className="text-sm text-red-400">{err}</p>}
        {!d && !err && <div className="py-12 flex justify-center"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>}
        {d && (<>
          <div className="flex gap-1 flex-wrap border-b border-white/10 pb-2" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tab === t ? 'bg-purple-600 text-white' : 'text-gray-400 hover:text-white'}`}>{t}</button>)}</div>
          {tab === 'Overview' && (<div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Stat k="Account" v={u.isSuspended ? 'Suspended' : 'Active'} /><Stat k="Email verified" v={u.emailVerified ? date(u.emailVerified) : 'No'} />
              <Stat k="Plan" v={u.plan} /><Stat k="Plan expires" v={date(u.planExpiresAt)} /><Stat k="Last active" v={date(u.lastActiveAt)} /><Stat k="Terms accepted" v={date(u.termsAcceptedAt)} />
            </div>
            <div className="bg-gray-900 border border-white/10 rounded-xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-white">{u.isSuspended ? 'Reactivate account' : 'Suspend account'}</h3>
              {d.isPlatformAdmin ? <p className="text-xs text-gray-500">This is a platform admin account and cannot be suspended here.</p> : (<>
                <p className="text-xs text-gray-500">Needs a written reason, is confirmed first, and is recorded in the admin audit log. Plan and subscription changes are made in the All users table.</p>
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" maxLength={200} aria-label="Reason" className="w-full bg-gray-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white" />
                <button disabled={busy} onClick={() => void act(u.isSuspended ? 'reactivate' : 'suspend')} className={`px-4 py-2 rounded-lg text-sm font-bold text-white disabled:opacity-50 ${u.isSuspended ? 'bg-green-600 hover:bg-green-500' : 'bg-red-600 hover:bg-red-500'}`}>{busy ? 'Saving…' : u.isSuspended ? 'Reactivate' : 'Suspend'}</button>
                {msg && <p role="status" className="text-sm text-gray-300">{msg}</p>}
              </>)}
            </div>
            <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Recent admin actions on this user</h3><Table head={['When', 'Admin', 'Action']} rows={d.adminActions.map((a: any) => [dt(a.createdAt), a.actorEmail, a.title])} /></div>
          </div>)}
          {tab === 'Organizations' && <Table head={['Organization', 'Type', 'Role', 'Membership', 'Org status', 'Joined']} rows={d.memberships.map((m: any) => [m.org.name, m.org.kind, m.role, m.status, m.org.status, date(m.joinedAt)])} />}
          {tab === 'Billing' && (<div className="space-y-5">
            <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Payments</h3><Table head={['Reference', 'Plan', 'Amount', 'Status', 'Provider', 'Date']} rows={d.payments.map((p: any) => [p.reference, p.plan, money(p.amount, p.currency), p.status, p.provider ?? '—', date(p.paidAt)])} /></div>
            <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Subscription history</h3><Table head={['Event', 'From', 'To', 'Period end', 'By', 'When']} rows={d.subscriptionHistory.map((h: any) => [h.kind, h.fromPlan ?? '—', h.toPlan ?? '—', date(h.periodEnd), h.actorType, date(h.occurredAt)])} /></div>
          </div>)}
          {tab === 'Credits & usage' && (<div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3"><Stat k="Email credit balance (personal wallet)" v={d.credits.balance} /><Stat k="AI calls (30d)" v={d.usage30d.aiCalls} /><Stat k="Searches (30d)" v={d.usage30d.searches} /><Stat k="OpenAI tokens (30d)" v={d.usage30d.openaiTokens.toLocaleString()} /><Stat k="Gemini tokens (30d)" v={d.usage30d.geminiTokens.toLocaleString()} /><Stat k="Places requests (30d)" v={d.usage30d.placesRequests} /></div>
            <Table head={['Ledger kind', 'Entries', 'Credits']} rows={d.credits.ledger.map((l: any) => [l.kind, l.entries, l.credits])} />
            <p className="text-xs text-gray-500">Organization credit pools are shown on the organization page. Tokens are usage counts, not billed cost.</p>
          </div>)}
          {tab === 'AI agents' && <Table head={['Agent', 'Type', 'Status', 'Chats', 'Telegram', 'WhatsApp', 'Created']} rows={d.agents.map((a: any) => [a.name, a.kind, a.status, a._count.chats, a.telegram, a.whatsapp, date(a.createdAt)])} />}
          {tab === 'Security' && (<div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3"><Stat k="Passkeys" v={d.security.passkeys} /><Stat k="Last seen IP" v={d.security.lastSeenIp ?? '—'} /><Stat k="Sign-up IP" v={d.security.registrationIp ?? '—'} /></div>
            <p className="text-xs text-gray-500">{d.security.sessionNote} Login history is not recorded per sign-in; only the latest IP and last-active time exist.</p>
          </div>)}
          {tab === 'Timeline' && <Table head={['When', 'Action', 'Outcome', 'IP']} rows={d.timeline.map((e: any) => [dt(e.at), e.description ?? e.action, e.outcome, e.ip ?? '—'])} />}
          {tab === 'Support' && <Table head={['Ref', 'Subject', 'Category', 'Status', 'Updated']} rows={d.support.map((t: any) => [t.ref, t.subject, t.category, t.status, date(t.updatedAt)])} />}
        </>)}
      </div>
    </div>
  );
}
