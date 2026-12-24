'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, Loader2, Search } from 'lucide-react';

/* eslint-disable @typescript-eslint/no-explicit-any */
type D = Record<string, any>;
const date = (s?: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const dt = (s?: string | null) => (s ? new Date(s).toLocaleString() : '—');
const TONE: Record<string, string> = { active: 'bg-green-500/15 text-green-400', draft: 'bg-gray-600/30 text-gray-300', paused: 'bg-yellow-500/15 text-yellow-400' };
const Badge = ({ s }: { s: string }) => <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${TONE[s] ?? 'bg-gray-700 text-gray-300'}`}>{s}</span>;
function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  if (!rows.length) return <p className="text-sm text-gray-500 py-4 text-center">Nothing here yet.</p>;
  return (<div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">{head.map((h) => <th key={h} className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map((r, i) => <tr key={i} className="text-gray-300">{r.map((c, j) => <td key={j} className="py-2 pr-4 align-top">{c}</td>)}</tr>)}</tbody></table></div>);
}
const Stat = ({ k, v }: { k: string; v: React.ReactNode }) => (<div className="bg-gray-900 border border-white/10 rounded-xl p-4"><p className="text-lg font-black text-white break-all">{v}</p><p className="text-[11px] text-gray-500 uppercase tracking-wide mt-1">{k}</p></div>);
const TABS = ['Overview', 'Deployments', 'Conversations', 'Content', 'Failures', 'Activity'] as const;

function AgentDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(''); const [tab, setTab] = useState<(typeof TABS)[number]>('Overview');
  useEffect(() => { fetch(`/api/admin/agents/${id}`).then(async (r) => { if (!r.ok) throw new Error(r.status === 404 ? 'Agent not found' : 'Could not load the agent'); return r.json(); }).then(setD).catch((e: Error) => setErr(e.message)); }, [id]);
  if (err) return <div className="py-6"><button onClick={onBack} className="text-sm text-purple-400 mb-3">← Back</button><p className="text-sm text-red-400">{err}</p></div>;
  if (!d) return <div className="py-12 flex justify-center"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>;
  const a = d.agent;
  return (
    <div className="space-y-4 py-4">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-sm text-purple-400 hover:text-purple-300"><ArrowLeft className="w-4 h-4" /> Agent registry</button>
      <div className="flex flex-wrap items-center gap-3"><h2 className="text-xl font-black text-white">{a.name}</h2><Badge s={a.status} /><span className="text-xs text-gray-500">{a.kindLabel} · created {date(a.createdAt)}</span></div>
      <div className="flex gap-1 flex-wrap border-b border-white/10 pb-2" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tab === t ? 'bg-purple-600 text-white' : 'text-gray-400 hover:text-white'}`}>{t}</button>)}</div>
      {tab === 'Overview' && (<div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3"><Stat k="Organization" v={d.org?.name ?? 'Not linked'} /><Stat k="Org status" v={d.org?.status ?? '—'} /><Stat k="Owner" v={a.owner} /><Stat k="Last run" v={date(a.lastRunAt)} /><Stat k="Next run" v={date(a.nextRunAt)} /><Stat k="Chats" v={Object.values(d.chats.byStatus as Record<string, number>).reduce((x, y) => x + y, 0)} /><Stat k="Telegram bots" v={d.telegram.length} /><Stat k="WhatsApp deployments" v={d.whatsapp.length} /></div>
        <div className="bg-gray-900 border border-white/10 rounded-xl p-4"><h3 className="text-sm font-bold text-white mb-1">Configuration</h3><p className="text-xs text-gray-500">Prompts, knowledge and settings belong to the customer and are not shown or editable here. Configured sections: {d.configKeys.length ? d.configKeys.join(', ') : 'none'}.</p></div>
        <div className="bg-gray-900 border border-white/10 rounded-xl p-4"><h3 className="text-sm font-bold text-white mb-1">Not tracked yet</h3><ul className="text-xs text-gray-500 list-disc pl-5">{d.notTracked.map((n: string) => <li key={n}>{n}</li>)}</ul></div>
      </div>)}
      {tab === 'Deployments' && (<div className="space-y-5">
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Telegram</h3><Table head={['Bot', 'Status', 'Webhook', 'Last webhook', 'Last error']} rows={d.telegram.map((b: any) => [b.username ? `@${b.username}` : b.name, b.status, b.webhookStatus, date(b.lastWebhookAt), b.lastErrorCode ? `${b.lastErrorCode} (${date(b.lastErrorAt)})` : '—'])} /></div>
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">WhatsApp</h3><Table head={['Deployment', 'Status', 'Activated']} rows={d.whatsapp.map((w: any) => [w.name, w.status, date(w.activatedAt)])} /></div>
        <div><h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Website chat</h3><p className="text-sm text-gray-400">Chats by channel below. A website deployment is not a separate record, so install status is not tracked.</p></div>
      </div>)}
      {tab === 'Conversations' && (<div className="space-y-4">
        <Table head={['Channel', 'Conversations', 'Last activity']} rows={d.chats.byChannel.map((c: any) => [c.channel, c.count, dt(c.lastAt)])} />
        <Table head={['Channel', 'Status', 'Started', 'Updated']} rows={d.chats.recent.map((c: any) => [c.channel, c.status, dt(c.createdAt), dt(c.updatedAt)])} />
        <p className="text-xs text-gray-500">Message contents are customer data and are not shown here.</p>
      </div>)}
      {tab === 'Content' && <Table head={['Article', 'Status', 'Source', 'Push failures', 'Published', 'Created']} rows={d.posts.map((p: any) => [p.title, p.status, p.source, p.pushFailures || '—', date(p.publishedAt), date(p.createdAt)])} />}
      {tab === 'Failures' && (<div className="space-y-4">
        <Table head={['Article', 'Destination', 'Detail']} rows={d.failures.map((f: any) => [f.title, f.dest, f.detail || '—'])} />
        <Table head={['Channel error', 'Code', 'When']} rows={[...d.telegram.filter((b: any) => b.lastErrorCode).map((b: any) => [`Telegram ${b.username ? '@' + b.username : b.name}`, b.lastErrorCode, dt(b.lastErrorAt)])]} />
      </div>)}
      {tab === 'Activity' && <Table head={['When', 'Action', 'Outcome', 'Request']} rows={d.activity.map((e: any) => [dt(e.at), e.description ?? e.action, e.outcome, e.requestId ?? '—'])} />}
    </div>
  );
}

/** Agent Registry: every agent across all organizations, with filters and a detail view. Read-only; customer configuration is never shown. */
export default function AgentRegistryPanel() {
  const [q, setQ] = useState(''); const [kind, setKind] = useState(''); const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const [data, setData] = useState<D | null>(null); const [err, setErr] = useState(''); const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (open) return;
    let live = true; const t = setTimeout(() => {
      fetch(`/api/admin/agents?${new URLSearchParams({ q, kind, status, page: String(page) })}`).then(async (r) => { if (!r.ok) throw new Error('Could not load agents'); return r.json(); }).then((j) => { if (live) { setData(j); setErr(''); } }).catch((e: Error) => { if (live) setErr(e.message); });
    }, q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q, kind, status, page, open]);
  if (open) return <AgentDetail id={open} onBack={() => setOpen(null)} />;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const sel = 'bg-gray-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white';
  return (
    <div className="space-y-4 py-4">
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]"><Search className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search agent name or owner email" aria-label="Search agents" className={`${sel} w-full pl-9`} /></div>
        <select aria-label="Kind" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} className={sel}><option value="">All kinds</option>{data?.filters.kinds.map((k: any) => <option key={k.kind} value={k.kind}>{k.kind} ({k.count})</option>)}</select>
        <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={sel}><option value="">All statuses</option>{data?.filters.statuses.map((s: any) => <option key={s.status} value={s.status}>{s.status} ({s.count})</option>)}</select>
      </div>
      {err && <p className="text-sm text-red-400">{err}</p>}
      {!data && !err && <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>}
      {data && (data.rows.length === 0 ? <p className="text-sm text-gray-500 py-8 text-center">No agents match.</p> : (
        <div className="overflow-x-auto bg-gray-900 border border-white/10 rounded-2xl"><table className="w-full text-sm">
          <thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">{['Agent', 'Type', 'Organization', 'Owner', 'Status', 'Channels', 'Chats', 'Leads', 'Last activity', 'Created'].map((h) => <th key={h} className="p-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-white/5">{data.rows.map((r: any) => (
            <tr key={r.id} onClick={() => setOpen(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(r.id); }} tabIndex={0} className="text-gray-300 hover:bg-white/5 cursor-pointer">
              <td className="p-3 font-bold text-white">{r.name}</td><td className="p-3">{r.kindLabel}</td><td className="p-3">{r.org?.name ?? '—'}</td><td className="p-3">{r.owner}</td><td className="p-3"><Badge s={r.status} /></td>
              <td className="p-3 text-xs">TG {r.telegramBots} · WA {r.whatsappDeployments}</td><td className="p-3">{r.chats}</td><td className="p-3">{r.leads}</td><td className="p-3">{date(r.lastActivityAt)}</td><td className="p-3">{date(r.createdAt)}</td>
            </tr>))}</tbody></table></div>))}
      {data && <div className="flex items-center justify-between text-xs text-gray-500"><span>{data.total} agents · executions and failures per run are not tracked yet</span><div className="flex gap-2 items-center"><button disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1 rounded bg-gray-800 disabled:opacity-40">Prev</button><span>Page {page} of {pages}</span><button disabled={page >= pages} onClick={() => setPage(page + 1)} className="px-3 py-1 rounded bg-gray-800 disabled:opacity-40">Next</button></div></div>}
    </div>
  );
}
