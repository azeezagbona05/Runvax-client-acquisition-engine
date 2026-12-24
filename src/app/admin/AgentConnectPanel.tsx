'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

/* eslint-disable @typescript-eslint/no-explicit-any */
type D = Record<string, any>;
const date = (s?: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const dt = (s?: string | null) => (s ? new Date(s).toLocaleString() : '—');
const TONE: Record<string, string> = { live: 'bg-green-500/15 text-green-400', enabled: 'bg-green-500/15 text-green-400', active: 'bg-green-500/15 text-green-400', 'built-not-enabled': 'bg-yellow-500/15 text-yellow-400', 'not-implemented': 'bg-gray-600/30 text-gray-400', disabled: 'bg-red-500/15 text-red-400', failed: 'bg-red-500/15 text-red-400', error: 'bg-red-500/15 text-red-400' };
const LABEL: Record<string, string> = { live: 'Live', enabled: 'Enabled', 'built-not-enabled': 'Built, not enabled', 'not-implemented': 'Not implemented' };
const Badge = ({ s }: { s: string }) => <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${TONE[s] ?? 'bg-gray-700 text-gray-300'}`}>{LABEL[s] ?? s}</span>;
const Stat = ({ k, v, sub }: { k: string; v: React.ReactNode; sub?: string }) => (<div className="bg-gray-900 border border-white/10 rounded-xl p-4"><p className="text-xl font-black text-white break-all">{v}</p><p className="text-[11px] text-gray-500 uppercase tracking-wide mt-1">{k}</p>{sub && <p className="text-[11px] text-gray-500 mt-0.5">{sub}</p>}</div>);
const H = ({ children }: { children: React.ReactNode }) => <h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">{children}</h3>;
function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  if (!rows.length) return <p className="text-sm text-gray-500 py-4 text-center">Nothing here yet.</p>;
  return (<div className="overflow-x-auto bg-gray-900 border border-white/10 rounded-2xl"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">{head.map((h) => <th key={h} className="p-3 font-semibold">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map((r, i) => <tr key={i} className="text-gray-300">{r.map((c, j) => <td key={j} className="p-3 align-top">{c}</td>)}</tr>)}</tbody></table></div>);
}
const counts = (m: Record<string, number> | undefined) => Object.entries(m ?? {}).map(([k, v]) => `${v} ${k}`).join(' · ') || '—';

/** One reasoned, confirmed intervention. Used for revoking a key, switching off a webhook and pausing a WhatsApp deployment. */
function ActionButton({ label, action, id, tone = 'red', onDone }: { label: string; action: string; id: string; tone?: 'red'; onDone: () => void }) {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  async function go() {
    if (reason.trim().length < 5) { setMsg('Give a reason of at least 5 characters.'); return; }
    if (!window.confirm(`${label}? This is recorded in the audit log with your reason.`)) return;
    setBusy(true); setMsg('');
    const r = await fetch('/api/admin/agent-connect/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id, reason, confirm: true }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) { setMsg(j.error || 'Could not save.'); return; }
    setOpen(false); setReason(''); onDone();
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`text-[11px] font-bold ${tone === 'red' ? 'text-red-400 hover:text-red-300' : ''}`}>{label}</button>;
  return (<div className="space-y-1 min-w-[180px]"><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" aria-label="Reason" maxLength={200} className="w-full bg-gray-800 border border-white/10 rounded px-2 py-1 text-xs text-white" />
    <div className="flex gap-2"><button disabled={busy} onClick={() => void go()} className="text-[11px] font-bold px-2 py-1 rounded bg-red-600 text-white disabled:opacity-50">{busy ? 'Saving…' : 'Confirm'}</button><button onClick={() => setOpen(false)} className="text-[11px] text-gray-400">Cancel</button></div>{msg && <p role="status" className="text-[11px] text-red-300">{msg}</p>}</div>);
}

const SUB = ['Platforms', 'Telegram', 'WhatsApp', 'API & webhooks'] as const;
const VIEW: Record<(typeof SUB)[number], string> = { Platforms: 'platforms', Telegram: 'telegram', WhatsApp: 'whatsapp', 'API & webhooks': 'developer' };

/** Agent Connect administration: every channel RUNVAX agents are deployed through, with live health and a few audited interventions. */
export default function AgentConnectPanel() {
  const [sub, setSub] = useState<(typeof SUB)[number]>('Platforms'); const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(''); const [page, setPage] = useState(1); const [q, setQ] = useState('');
  const load = useCallback(() => {
    let live = true; setErr('');
    const t = setTimeout(() => { fetch(`/api/admin/agent-connect?${new URLSearchParams({ view: VIEW[sub], page: String(page), q })}`).then(async (r) => { if (!r.ok) throw new Error('Could not load this view'); return r.json(); }).then((j) => { if (live) setD(j); }).catch((e: Error) => { if (live) setErr(e.message); }); }, q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [sub, page, q]);
  useEffect(() => load(), [load]);
  const reload = () => { setD(null); setPage((p) => p); load(); };
  const switchSub = (s: (typeof SUB)[number]) => { setD(null); setSub(s); setPage(1); setQ(''); };
  const sel = 'bg-gray-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white';
  const pager = (total: number, size: number) => (<div className="flex items-center justify-between text-xs text-gray-500 mt-2"><span>{total} total</span><div className="flex gap-2 items-center"><button disabled={page <= 1} onClick={() => { setD(null); setPage(page - 1); }} className="px-3 py-1 rounded bg-gray-800 disabled:opacity-40">Prev</button><span>Page {page} of {Math.max(1, Math.ceil(total / size))}</span><button disabled={page >= Math.ceil(total / size)} onClick={() => { setD(null); setPage(page + 1); }} className="px-3 py-1 rounded bg-gray-800 disabled:opacity-40">Next</button></div></div>);

  return (
    <div className="space-y-4 py-4">
      <div className="flex gap-1 flex-wrap border-b border-white/10 pb-2" role="tablist">{SUB.map((s) => <button key={s} role="tab" aria-selected={sub === s} onClick={() => switchSub(s)} className={`px-3 py-1.5 rounded-lg text-xs font-bold ${sub === s ? 'bg-purple-600 text-white' : 'text-gray-400 hover:text-white'}`}>{s}</button>)}</div>
      {err && <p className="text-sm text-red-400">{err}</p>}
      {!d && !err && <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>}

      {d && sub === 'Platforms' && (<Table head={['Platform', 'Type', 'Implementation', 'Connections', 'Active', 'With errors', 'Notes']} rows={d.platforms.map((p: any) => [<span key="n" className="font-bold text-white">{p.name}</span>, p.type, <Badge key="b" s={p.implementation} />, p.connections ?? '—', p.active ?? '—', p.withErrors ?? '—', <span key="t" className="text-xs text-gray-400">{p.note}{p.extra ? ` · ${p.extra}` : ''}</span>])} />)}

      {d && sub === 'Telegram' && (<div className="space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3"><Stat k="Bots by status" v={counts(d.byStatus)} /><Stat k="Updates, last 24h" v={counts(d.updates24h)} /></div>
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search bot name or username" aria-label="Search bots" className={`${sel} w-full max-w-sm`} />
        <Table head={['Bot', 'Organization', 'Status', 'Webhook', 'Agent', 'Contacts', 'Last webhook', 'Last message', 'Last error']} rows={d.rows.map((b: any) => [b.username ? `@${b.username}` : b.name, b.org?.name ?? '—', <Badge key="s" s={b.status} />, b.webhookStatus, b.agent ?? 'none', b.contacts, dt(b.lastWebhookAt), dt(b.lastMessageAt), b.lastErrorCode ? `${b.lastErrorCode} · ${date(b.lastErrorAt)}` : '—'])} />
        {pager(d.total, d.pageSize)}
        <p className="text-xs text-gray-500">Telegram is read-only here: bot creation, prompts and conversations stay in Bot Studio, and bot tokens are never shown.</p>
      </div>)}

      {d && sub === 'WhatsApp' && (<div className="space-y-5">
        <div><H>RUNVAX Meta app configuration (this environment)</H>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3"><Stat k="Bot Studio switch" v={d.meta.studioEnabled ? 'On' : 'Off'} /><Stat k="Meta settings" v={d.meta.configComplete ? 'Complete' : 'Incomplete'} sub={d.meta.missing.length ? `Missing: ${d.meta.missing.join(', ')}` : `Graph ${d.meta.graphVersion} · Signup ${d.meta.signupVersion}`} /><Stat k="Webhook verify token" v={d.meta.webhookVerifyTokenSet ? 'Set' : 'Not set'} /><Stat k="Coexistence" v={d.meta.coexistenceEnabled ? 'On' : 'Off'} /></div>
          <p className="text-xs text-gray-500 mt-2">Only whether a setting exists is shown, never its value. Cannot be verified from here: {d.meta.notVerifiable.join('; ')}. Check these in the Meta developer dashboard.</p></div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3"><Stat k="Connected accounts" v={d.connectionsTotal} /><Stat k="Messages, 7 days" v={Object.entries(d.messages7d).map(([k, v]) => `${v} ${k.replace(':', ' ')}`).join(' · ') || 'none'} /><Stat k="Templates" v={counts(d.templates)} /><Stat k="Webhook events" v={counts(d.events)} /></div>
        {d.failedByCode.length > 0 && <div><H>Failed messages by error code (7 days)</H><Table head={['Code', 'Count']} rows={d.failedByCode.map((f: any) => [f.code, f.count])} /></div>}
        <div><H>Connected accounts (latest 50)</H><Table head={['Organization', 'Business', 'WABA', 'Status', 'Verification', 'Token expires', 'Last webhook', 'Last error']} rows={d.connections.map((c: any) => [c.org?.name ?? '—', c.wabaName ?? '—', c.wabaId, <Badge key="s" s={c.disconnectedAt ? 'disconnected' : c.status} />, c.businessVerification ?? 'not reported', date(c.tokenExpiresAt), dt(c.lastWebhookAt), c.lastErrorCode ? `${c.lastErrorCode} · ${date(c.lastErrorAt)}` : '—'])} /></div>
        <div><H>Phone numbers and deployments</H><Table head={['Number', 'Organization', 'Verified name', 'Quality', 'Tier', 'Meta status', 'Deployment', 'Agent', '']} rows={d.connections.flatMap((c: any) => c.numbers.flatMap((n: any) => (n.deployments.length ? n.deployments : [null]).map((dep: any) => [n.displayPhone ?? '—', c.org?.name ?? '—', n.verifiedName ?? '—', n.qualityRating ?? 'not reported', n.messagingTier ?? 'not reported', n.metaStatus ?? '—', dep ? <span key="d">{dep.name} <Badge s={dep.status} /></span> : 'none', dep?.agent ?? '—', dep && dep.status === 'active' ? <ActionButton key="a" label="Pause deployment" action="pause_whatsapp_deployment" id={dep.id} onDone={reload} /> : null])))} /></div>
      </div>)}

      {d && sub === 'API & webhooks' && (<div className="space-y-5">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3"><Stat k="Webhook deliveries, 24h" v={counts(d.deliveries24h)} /><Stat k="API keys" v={d.keys.total} /><Stat k="Webhooks" v={d.webhooks.length} /></div>
        <div><H>API keys (secrets are never shown)</H>
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search key name or prefix" aria-label="Search keys" className={`${sel} w-full max-w-sm mb-2`} />
          <Table head={['Name', 'Organization', 'Prefix', 'Scopes', 'Created', 'Last used', 'Requests 24h', 'Errors 24h', 'Status', '']} rows={d.keys.rows.map((k: any) => [k.label, k.org?.name ?? '—', `${k.prefix}…`, Array.isArray(k.scopes) ? k.scopes.join(', ') : 'content:read (legacy)', date(k.createdAt), date(k.lastUsedAt), k.requests24h, k.errors24h, <Badge key="s" s={k.revokedAt ? 'revoked' : k.expiresAt && new Date(k.expiresAt) < new Date() ? 'expired' : 'active'} />, k.revokedAt ? null : <ActionButton key="a" label="Revoke key" action="revoke_api_key" id={k.id} onDone={reload} />])} />
          {pager(d.keys.total, d.keys.pageSize)}</div>
        <div><H>Webhooks</H><Table head={['Endpoint', 'Organization', 'Status', 'Failure streak', 'Last delivery', 'Last HTTP', 'Reason', '']} rows={d.webhooks.map((w: any) => [w.endpoint, w.org?.name ?? '—', <Badge key="s" s={w.status} />, w.failureStreak, dt(w.lastDeliveryAt), w.lastStatus ?? '—', w.disabledReason ?? '—', w.status !== 'disabled' ? <ActionButton key="a" label="Switch off" action="disable_webhook" id={w.id} onDone={reload} /> : null])} /></div>
        <div><H>Deliveries needing attention</H><Table head={['Organization', 'Type', 'Status', 'Attempts', 'Next retry', 'HTTP', 'Error']} rows={d.failedDeliveries.map((f: any) => [f.org?.name ?? '—', f.type, f.status, f.attempts, dt(f.nextAttemptAt), f.responseStatus ?? '—', f.error ?? '—'])} />
          <p className="text-xs text-gray-500 mt-1">Retries run automatically on the existing schedule. Manual retry is not offered because a replay could send a customer the same event twice.</p></div>
      </div>)}
    </div>
  );
}
