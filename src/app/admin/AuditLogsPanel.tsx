'use client';

import { useEffect, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';

/* eslint-disable @typescript-eslint/no-explicit-any */
type D = Record<string, any>;
const dt = (s?: string | null) => (s ? new Date(s).toLocaleString() : '—');
const OUT: Record<string, string> = { success: 'text-green-400', failure: 'text-red-400' };
const sel = 'bg-gray-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white';
const Stat = ({ k, v }: { k: string; v: React.ReactNode }) => (<div className="bg-gray-900 border border-white/10 rounded-xl p-4"><p className="text-xl font-black text-white">{v}</p><p className="text-[11px] text-gray-500 uppercase tracking-wide mt-1">{k}</p></div>);

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState('');
  useEffect(() => { fetch(`/api/admin/audit-logs?id=${encodeURIComponent(id)}`).then(async (r) => { if (!r.ok) throw new Error('Could not load the event'); return r.json(); }).then(setD).catch((e: Error) => setErr(e.message)); }, [id]);
  const block = (t: string, v: unknown) => v ? (<div><p className="text-[11px] uppercase tracking-wide text-gray-500 mb-1">{t}</p><pre className="text-xs text-gray-300 bg-gray-950 border border-white/10 rounded-lg p-3 overflow-x-auto whitespace-pre-wrap break-words">{JSON.stringify(v, null, 2)}</pre></div>) : null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose} role="dialog" aria-modal="true" aria-label="Audit event">
      <div className="w-full max-w-xl h-full overflow-y-auto bg-gray-950 border-l border-white/10 p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between"><h2 className="text-lg font-black text-white">Audit event</h2><button onClick={onClose} className="text-gray-400 hover:text-white text-sm">Close</button></div>
        {err && <p className="text-sm text-red-400">{err}</p>}{!d && !err && <Loader2 className="w-5 h-5 text-purple-400 animate-spin" />}
        {d && (<>
          <p className="text-sm text-white">{d.description}</p>
          <dl className="grid grid-cols-3 gap-y-1 text-xs text-gray-400">
            {[['When', dt(d.at)], ['Organization', `${d.orgName} (${d.orgId})`], ['Actor', `${d.actorTypeLabel}${d.actor ? ` · ${d.actor}` : ''}${d.actorRole ? ` (${d.actorRole})` : ''}`], ['Action', d.action], ['Category', d.categoryLabel], ['Stream', d.stream], ['Outcome', d.outcome], ['Target', d.target ? `${d.target}${d.targetId ? ` (${d.targetId})` : ''}` : '—'], ['Request ID', d.requestId ?? '—'], ['IP', d.ip ?? '—'], ['User agent', d.userAgent ?? '—']].map(([k, v]) => (<><dt key={`k${k}`} className="font-semibold text-gray-500">{k}</dt><dd key={`v${k}`} className="col-span-2 text-gray-300 break-all">{String(v)}</dd></>))}
          </dl>
          {block('Before', d.before)}{block('After', d.after)}{block('Details', d.meta)}
          <p className="text-[11px] text-gray-500">Secrets are stripped when an event is recorded and again when it is shown. Events are append-only.</p>
        </>)}
      </div>
    </div>
  );
}

/** Platform audit reader: every organization's activity and security events, plus the admin action log. Read-only; export is itself logged. */
export default function AuditLogsPanel() {
  const [source, setSource] = useState<'org' | 'admin'>('org'); const [page, setPage] = useState(1);
  const [f, setF] = useState<Record<string, string>>({ q: '', orgId: '', actorType: '', stream: '', category: '', outcome: '', action: '', actor: '', from: '', to: '' });
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState(''); const [open, setOpen] = useState<string | null>(null);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const qs = (extra: Record<string, string> = {}) => new URLSearchParams(Object.entries({ source, page: String(page), ...f, ...extra }).filter(([, v]) => v !== '')).toString();
  useEffect(() => {
    let live = true; setErr('');
    const t = setTimeout(() => { fetch(`/api/admin/audit-logs?${qs()}`).then(async (r) => { if (!r.ok) throw new Error('Could not load the audit log'); return r.json(); }).then((j) => { if (live) setD(j); }).catch((e: Error) => { if (live) setErr(e.message); }); }, f.q || f.action || f.actor || f.orgId ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, page, f]);
  const switchSource = (s: 'org' | 'admin') => { setD(null); setSource(s); setPage(1); };

  return (
    <div className="space-y-4 py-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-2">
        {([['org', 'Organization activity'], ['admin', 'Admin actions']] as const).map(([id, l]) => <button key={id} onClick={() => switchSource(id)} aria-pressed={source === id} className={`px-3 py-1.5 rounded-lg text-xs font-bold ${source === id ? 'bg-purple-600 text-white' : 'text-gray-400 hover:text-white'}`}>{l}</button>)}
        {source === 'org' && <a href={`/api/admin/audit-logs?${qs({ export: 'csv' })}`} className="ml-auto inline-flex items-center gap-1 text-xs font-bold text-purple-400 hover:text-purple-300"><Download className="w-3.5 h-3.5" /> Export CSV (max 5,000, logged)</a>}
      </div>
      {source === 'org' && d?.last24h && (<div className="grid grid-cols-2 md:grid-cols-4 gap-3"><Stat k="Failures, 24h" v={d.last24h.failures} /><Stat k="Admin actions, 24h" v={d.last24h.adminActions} /><Stat k="Events, 24h by actor" v={<span className="text-xs font-semibold">{Object.entries(d.last24h.byActor).map(([k, v]) => `${v} ${k}`).join(' · ') || 'none'}</span>} /></div>)}
      <div className="flex flex-wrap gap-2">
        <input value={f.q} onChange={(e) => set('q', e.target.value)} placeholder="Search description, target or request ID" aria-label="Search" className={`${sel} flex-1 min-w-[220px]`} />
        {source === 'org' ? (<>
          <input value={f.orgId} onChange={(e) => set('orgId', e.target.value.trim())} placeholder="Organization ID" aria-label="Organization ID" className={`${sel} w-44`} />
          <select aria-label="Actor type" value={f.actorType} onChange={(e) => set('actorType', e.target.value)} className={sel}><option value="">All actors</option>{d?.options.actorTypes.map((a: any) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
          <select aria-label="Stream" value={f.stream} onChange={(e) => set('stream', e.target.value)} className={sel}><option value="">Activity + security</option><option value="security">Security</option><option value="activity">Activity</option></select>
          <select aria-label="Category" value={f.category} onChange={(e) => set('category', e.target.value)} className={sel}><option value="">All categories</option>{d?.options.categories.map((c: any) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
          <select aria-label="Outcome" value={f.outcome} onChange={(e) => set('outcome', e.target.value)} className={sel}><option value="">Any outcome</option><option value="success">Success</option><option value="failure">Failure</option></select>
        </>) : (<input value={f.actor} onChange={(e) => set('actor', e.target.value)} placeholder="Admin email" aria-label="Admin email" className={`${sel} w-52`} />)}
        <input value={f.action} onChange={(e) => set('action', e.target.value)} placeholder="Action contains" aria-label="Action" className={`${sel} w-40`} />
        <input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} aria-label="From" className={sel} /><input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} aria-label="To" className={sel} />
      </div>
      {err && <p className="text-sm text-red-400">{err}</p>}{!d && !err && <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 text-purple-400 animate-spin" /></div>}
      {d && (d.items.length === 0 ? <p className="text-sm text-gray-500 py-8 text-center">No events match.</p> : source === 'org' ? (
        <div className="overflow-x-auto bg-gray-900 border border-white/10 rounded-2xl"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">{['When', 'Organization', 'Actor', 'Event', 'Category', 'Outcome', 'Request'].map((h) => <th key={h} className="p-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-white/5">{d.items.map((r: any) => (<tr key={r.id} tabIndex={0} onClick={() => setOpen(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(r.id); }} className="text-gray-300 hover:bg-white/5 cursor-pointer">
            <td className="p-3 whitespace-nowrap">{dt(r.at)}</td><td className="p-3">{r.orgName}</td><td className="p-3"><span className="text-[11px] text-gray-500">{r.actorTypeLabel}</span><br />{r.actor ?? '—'}</td><td className="p-3">{r.description}</td><td className="p-3 text-xs">{r.categoryLabel}{r.stream === 'security' ? ' · security' : ''}</td><td className={`p-3 font-bold ${OUT[r.outcome] ?? ''}`}>{r.outcome}</td><td className="p-3 text-xs text-gray-500">{r.requestId ?? '—'}</td></tr>))}</tbody></table></div>
      ) : (
        <div className="overflow-x-auto bg-gray-900 border border-white/10 rounded-2xl"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">{['When', 'Admin', 'Action', 'Summary', 'Detail'].map((h) => <th key={h} className="p-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-white/5">{d.items.map((r: any) => (<tr key={r.id} className="text-gray-300"><td className="p-3 whitespace-nowrap">{dt(r.createdAt)}</td><td className="p-3">{r.actorEmail}</td><td className="p-3 text-xs">{r.action}</td><td className="p-3">{r.title}</td><td className="p-3 text-xs text-gray-400 max-w-md break-words">{r.detail ?? '—'}</td></tr>))}</tbody></table></div>
      ))}
      {d && <div className="flex items-center justify-between text-xs text-gray-500"><span>{d.total} events</span><div className="flex gap-2 items-center"><button disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1 rounded bg-gray-800 disabled:opacity-40">Prev</button><span>Page {page} of {d.pages}</span><button disabled={page >= d.pages} onClick={() => setPage(page + 1)} className="px-3 py-1 rounded bg-gray-800 disabled:opacity-40">Next</button></div></div>}
      {open && <Detail id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
