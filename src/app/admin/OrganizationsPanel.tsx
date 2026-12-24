'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Loader2, Search } from 'lucide-react';
import UserDetailDrawer from './UserDetailDrawer';

interface Row { id: string; name: string; slug: string; kind: string; status: string; createdAt: string; owner: { id: string; name: string | null; email: string | null } | null; plan: string | null; planExpiresAt: string | null; members: number; agents: number; telegramBots: number; whatsappConnections: number; apiKeys: number; lastActiveAt: string | null }
interface List { total: number; page: number; pageSize: number; rows: Row[] }
/* eslint-disable @typescript-eslint/no-explicit-any */
type Detail = Record<string, any>;

const date = (s?: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const STATUS_TONE: Record<string, string> = { active: 'bg-green-500/15 text-green-400', suspended: 'bg-red-500/15 text-red-400', closed: 'bg-gray-600/30 text-gray-400' };
const Badge = ({ s }: { s: string }) => <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${STATUS_TONE[s] ?? 'bg-gray-700 text-gray-300'}`}>{s}</span>;

const TABS = ['Overview', 'Team', 'AI agents', 'Channels', 'CRM', 'Billing', 'Developer', 'Activity'] as const;
type Tab = (typeof TABS)[number];

function Empty({ children }: { children: React.ReactNode }) { return <p className="text-sm text-gray-500 py-6 text-center">{children}</p>; }
function Table({ head, rows }: { head: string[]; rows: (React.ReactNode)[][] }) {
  if (!rows.length) return <Empty>Nothing here yet.</Empty>;
  return (<div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">{head.map((h) => <th key={h} className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map((r, i) => <tr key={i} className="text-gray-300">{r.map((c, j) => <td key={j} className="py-2 pr-4 align-top">{c}</td>)}</tr>)}</tbody></table></div>);
}

function OrgDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<Tab>('Overview');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const load = useCallback(() => { fetch(`/api/admin/organizations/${id}`).then(async (r) => { if (!r.ok) throw new Error(r.status === 404 ? 'Organization not found' : 'Could not load the organization'); return r.json(); }).then(setD).catch((e: Error) => setErr(e.message)); }, [id]);
  useEffect(load, [load]);

  async function act(action: 'suspend' | 'reactivate') {
    if (reason.trim().length < 5) { setMsg('Give a reason of at least 5 characters.'); return; }
    if (!window.confirm(`${action === 'suspend' ? 'Suspend' : 'Reactivate'} "${d?.org.name}"? ${action === 'suspend' ? 'Its members lose access until it is reactivated. Nothing is deleted.' : 'Its members regain access.'}`)) return;
    setBusy(true); setMsg('');
    const r = await fetch(`/api/admin/organizations/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, reason, confirm: true }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setMsg(j.error || 'The change could not be saved.'); return; }
    setReason(''); setMsg(`Organization is now ${j.status}.`); load();
  }

  if (err) return <div className="py-6"><button onClick={onBack} className="text-sm text-purple-400 mb-3">← Back</button><p className="text-sm text-red-400">{err}</p></div>;
  if (!d) return <div className="py-12 flex justify-center"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>;
  const o = d.org;
  return (
    <div className="space-y-4 py-4">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-sm text-purple-400 hover:text-purple-300"><ArrowLeft className="w-4 h-4" /> All organizations</button>
      <div className="flex flex-wrap items-center gap-3"><h2 className="text-xl font-black text-white">{o.name}</h2><Badge s={o.status} /><span className="text-xs text-gray-500">{o.kind} · /{o.slug} · created {date(o.createdAt)}</span></div>
      <div className="flex gap-1 flex-wrap border-b border-white/10 pb-2" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tab === t ? 'bg-purple-600 text-white' : 'text-gray-400 hover:text-white'}`}>{t}</button>)}</div>

      {tab === 'Overview' && (<div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[['Owner', d.owner?.email ?? '—'], ['Plan (owner)', d.plan ?? '—'], ['Plan expires', date(d.planExpiresAt)], ['Members', d.members.length], ['AI agents', d.agents.length], ['Telegram bots', d.telegram.length], ['WhatsApp accounts', d.whatsapp.length], ['Email credits', d.emailCredits ?? '—']].map(([k, v]) => (
            <div key={String(k)} className="bg-gray-900 border border-white/10 rounded-xl p-4"><p className="text-lg font-black text-white break-all">{String(v)}</p><p className="text-[11px] text-gray-500 uppercase tracking-wide mt-1">{k}</p></div>))}
        </div>
        {o.status !== 'closed' && (
          <div className="bg-gray-900 border border-white/10 rounded-xl p-4 space-y-2">
            <h3 className="text-sm font-bold text-white">{o.status === 'active' ? 'Suspend organization' : 'Reactivate organization'}</h3>
            <p className="text-xs text-gray-500">Needs a written reason, is confirmed before it applies, and is recorded in the organization’s audit log. Nothing is deleted.</p>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" maxLength={200} className="w-full bg-gray-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white" aria-label="Reason" />
            <button disabled={busy} onClick={() => void act(o.status === 'active' ? 'suspend' : 'reactivate')} className={`px-4 py-2 rounded-lg text-sm font-bold text-white disabled:opacity-50 ${o.status === 'active' ? 'bg-red-600 hover:bg-red-500' : 'bg-green-600 hover:bg-green-500'}`}>{busy ? 'Saving…' : o.status === 'active' ? 'Suspend' : 'Reactivate'}</button>
            {msg && <p role="status" className="text-sm text-gray-300">{msg}</p>}
          </div>)}
      </div>)}
      {tab === 'Team' && <Table head={['Member', 'Role', 'Status', 'Plan', 'Last active', 'Joined']} rows={d.members.map((m: any) => [<button key={m.user.id} type="button" onClick={() => setUserId(m.user.id)} className="text-purple-400 hover:text-purple-300 text-left">{m.user.email ?? m.user.name}</button>, m.role, m.status + (m.user.isSuspended ? ' · account suspended' : ''), m.user.plan, date(m.user.lastActiveAt), date(m.joinedAt)])} />}
      {tab === 'AI agents' && <Table head={['Agent', 'Type', 'Status', 'Chats', 'Last run', 'Created']} rows={d.agents.map((a: any) => [a.name, a.kind, a.status, a._count.chats, date(a.lastRunAt), date(a.createdAt)])} />}
      {tab === 'Channels' && (<div className="space-y-5">
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Telegram</h3><Table head={['Bot', 'Status', 'Webhook', 'Last webhook', 'Last error']} rows={d.telegram.map((b: any) => [b.username ? `@${b.username}` : b.name, b.status, b.webhookStatus, date(b.lastWebhookAt), b.lastErrorCode ? `${b.lastErrorCode} (${date(b.lastErrorAt)})` : '—'])} /></div>
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">WhatsApp</h3><Table head={['Account', 'Status', 'Business verification', 'Numbers', 'Last webhook', 'Last error']} rows={d.whatsapp.map((w: any) => [w.wabaName ?? '—', w.status + (w.disconnectedAt ? ' · disconnected' : ''), w.businessVerification ?? 'not reported', w.phoneNumbers.length, date(w.lastWebhookAt), w.lastErrorCode ? `${w.lastErrorCode} (${date(w.lastErrorAt)})` : '—'])} /></div>
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Other integrations</h3><Table head={['Provider', 'Status', 'Detail', 'Last checked']} rows={d.integrations.map((i: any) => [i.provider, i.status, i.statusDetail ?? '—', date(i.lastCheckedAt)])} /></div>
      </div>)}
      {tab === 'CRM' && (<div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[['Leads', d.crm.leads], ['Contacts', d.crm.contacts], ['Conversations', d.crm.conversations], ['Appointments', d.crm.appointments]].map(([k, v]) => <div key={String(k)} className="bg-gray-900 border border-white/10 rounded-xl p-4"><p className="text-2xl font-black text-white">{v}</p><p className="text-[11px] text-gray-500 uppercase tracking-wide mt-1">{k}</p></div>)}<p className="col-span-full text-xs text-gray-500">Counts only. Customer records themselves are not shown here.</p></div>)}
      {tab === 'Billing' && (<div className="space-y-5">
        <p className="text-xs text-gray-500">Billing belongs to the organization’s owner ({d.owner?.email ?? 'unknown'}).</p>
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Payments</h3><Table head={['Reference', 'Plan', 'Amount', 'Status', 'Provider', 'Date']} rows={d.payments.map((p: any) => [p.reference, p.plan, `${(p.amount / 100).toLocaleString()} ${p.currency ?? '(currency not recorded)'}`, p.status, p.provider ?? '—', date(p.paidAt)])} /></div>
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Subscription history</h3><Table head={['Event', 'From', 'To', 'Period end', 'When']} rows={d.subscriptionHistory.map((h: any) => [h.kind, h.fromPlan ?? '—', h.toPlan ?? '—', date(h.periodEnd), date(h.occurredAt)])} /></div>
      </div>)}
      {tab === 'Developer' && (<div className="space-y-5">
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">API keys (secrets are never shown)</h3><Table head={['Name', 'Prefix', 'Created', 'Last used', 'Expires', 'Status']} rows={d.apiKeys.map((k: any) => [k.label, `${k.prefix}…`, date(k.createdAt), date(k.lastUsedAt), date(k.expiresAt), k.revokedAt ? `revoked ${date(k.revokedAt)}` : 'active'])} /></div>
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Webhooks</h3><Table head={['Endpoint', 'Status', 'Failure streak', 'Last delivery', 'Reason']} rows={d.webhooks.map((w: any) => [w.url.replace(/\?.*$/, ''), w.status, w.failureStreak, date(w.lastDeliveryAt), w.disabledReason ?? '—'])} /></div>
      </div>)}
      {tab === 'Activity' && <Table head={['When', 'Who', 'Action', 'Outcome', 'Request']} rows={d.audit.map((a: any) => [new Date(a.at).toLocaleString(), `${a.actorType}${a.actorLabel ? ` · ${a.actorLabel}` : ''}`, a.description ?? a.action, a.outcome, a.requestId ?? '—'])} />}
      {userId && <UserDetailDrawer userId={userId} onClose={() => setUserId(null)} />}
    </div>
  );
}

/** Organizations module: searchable, filterable, paged list, and a detail view with tabs. Read-only except suspend / reactivate. */
export default function OrganizationsPanel() {
  const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [kind, setKind] = useState(''); const [sort, setSort] = useState('created'); const [page, setPage] = useState(1);
  const [data, setData] = useState<List | null>(null); const [err, setErr] = useState(''); const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (open) return;
    let live = true; const t = setTimeout(() => {
      const sp = new URLSearchParams({ q, status, kind, sort, page: String(page) });
      fetch(`/api/admin/organizations?${sp}`).then(async (r) => { if (!r.ok) throw new Error('Could not load organizations'); return r.json(); }).then((j) => { if (live) { setData(j); setErr(''); } }).catch((e: Error) => { if (live) setErr(e.message); });
    }, q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q, status, kind, sort, page, open]);

  if (open) return <OrgDetail id={open} onBack={() => setOpen(null)} />;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const sel = 'bg-gray-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white';
  return (
    <div className="space-y-4 py-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name, slug or owner email" aria-label="Search organizations" className={`${sel} w-full pl-9`} /></div>
        <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={sel}><option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="closed">Closed</option></select>
        <select aria-label="Type" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} className={sel}><option value="">All types</option><option value="business">Business</option><option value="personal">Personal</option></select>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} className={sel}><option value="created">Newest</option><option value="name">Name</option><option value="updated">Recently updated</option></select>
      </div>
      {err && <p className="text-sm text-red-400">{err}</p>}
      {!data && !err && <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>}
      {data && (data.rows.length === 0 ? <Empty>No organizations match.</Empty> : (
        <div className="overflow-x-auto bg-gray-900 border border-white/10 rounded-2xl"><table className="w-full text-sm">
          <thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">{['Organization', 'Owner', 'Plan', 'Status', 'Members', 'Agents', 'Channels', 'Last active', 'Created'].map((h) => <th key={h} className="p-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-white/5">{data.rows.map((r) => (
            <tr key={r.id} onClick={() => setOpen(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(r.id); }} tabIndex={0} className="text-gray-300 hover:bg-white/5 cursor-pointer">
              <td className="p-3"><p className="font-bold text-white">{r.name}</p><p className="text-[11px] text-gray-500">{r.kind}</p></td>
              <td className="p-3">{r.owner?.email ?? '—'}</td><td className="p-3">{r.plan ?? '—'}</td><td className="p-3"><Badge s={r.status} /></td>
              <td className="p-3">{r.members}</td><td className="p-3">{r.agents}</td><td className="p-3 text-xs">TG {r.telegramBots} · WA {r.whatsappConnections} · keys {r.apiKeys}</td>
              <td className="p-3">{date(r.lastActiveAt)}</td><td className="p-3">{date(r.createdAt)}</td>
            </tr>))}</tbody></table></div>))}
      {data && <div className="flex items-center justify-between text-xs text-gray-500"><span>{data.total} organizations</span><div className="flex gap-2 items-center"><button disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1 rounded bg-gray-800 disabled:opacity-40">Prev</button><span>Page {page} of {pages}</span><button disabled={page >= pages} onClick={() => setPage(page + 1)} className="px-3 py-1 rounded bg-gray-800 disabled:opacity-40">Next</button></div></div>}
    </div>
  );
}
