'use client';

import { useCallback, useEffect, useState } from 'react';
import { useOrg } from '@/context/OrgContext';
import { alertBox, btn, card, input, note } from './ui';

type Surface = 'activity' | 'security';
interface Actor { type: string; typeLabel: string; id: string | null; name: string; email: string | null; role: string | null; automated: boolean; refId: string | null; run: { id?: string; approval?: string; initiated?: string } | null }
interface Item { id: string; at: string; action: string; category: string; categoryLabel: string; description: string; outcome: string; actor: Actor; resource: { type: string; id: string | null; name: string | null } | null; hasDetails: boolean }
interface Detail extends Item { changes: Array<{ field: string; before: string; after: string }>; details: Array<{ label: string; value: string }>; requestId: string | null; ip?: string | null; userAgent?: string | null }
interface Options { members: Array<{ id: string; name: string; role: string }>; groups: Array<{ id: string; label: string }>; categories: Array<{ id: string; label: string }>; actions: Array<{ id: string; label: string; category: string }>; resourceTypes: string[] }
interface Page { page: number; pages: number; total: number; items: Item[] }

const api = '/api/client-acquisition/settings/activity';
const TONE: Record<string, string> = { user: '#4c1d95', agent: '#0f766e', automation: '#92400e', api: '#1d4ed8', system: '#4b5563', admin: '#9d174d' };
const APPROVAL: Record<string, string> = { not_required: 'No approval needed', required: 'Approval required', granted: 'Approved by a person', denied: 'Approval denied', pending: 'Waiting for approval' };
const when = (s: string) => new Date(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** Searchable chronological feed with server-side filters and paging. One component serves Activity and Security & Audit: they share the store, not the audience. */
export default function ActivityPanel({ surface }: { surface: Surface }) {
  const { version } = useOrg();
  const [opts, setOpts] = useState<Options | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<Detail | null>(null);
  const [canExport, setCanExport] = useState(false);
  const [member, setMember] = useState<{ name: string | null; email: string | null; role: string; status: string; joinedAt: string; lastActivityAt: string | null } | null>(null);

  // Deep links (?actor=<member id>, ?agentId=<agent id>) open the page already filtered, so Team and agent pages can link here.
  useEffect(() => { const p = new URLSearchParams(window.location.search); const init: Record<string, string> = {}; for (const k of ['actor', 'agentId', 'group', 'category']) if (p.get(k)) init[k] = p.get(k)!; if (Object.keys(init).length) setF(init); }, []);
  // A member card for the person being filtered on: profile and last recorded action. No online status: RUNVAX has no reliable presence data.
  useEffect(() => { setMember(null); if (!f.actor || surface !== 'security') return; fetch(`${api}/member/${encodeURIComponent(f.actor)}`, { cache: 'no-store' }).then(async (r) => (r.ok ? setMember((await r.json()).member) : null)).catch(() => null); }, [f.actor, surface, version]);

  const qs = useCallback((extra: Record<string, string | number> = {}) => {
    const p = new URLSearchParams({ surface });
    for (const [k, v] of Object.entries({ ...f, q, ...extra })) if (v !== '' && v !== undefined) p.set(k, String(v));
    return p.toString();
  }, [f, q, surface]);

  useEffect(() => { setOpts(null); setData(null); setOpen(null); setErr(''); setPage(1); fetch(`${api}/filters?surface=${surface}`, { cache: 'no-store' }).then(async (r) => (r.ok ? (() => r.json().then((o: Options & { canExport?: boolean }) => { setOpts(o); setCanExport(!!o.canExport); }))() : null)).catch(() => null);  }, [surface, version]);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await fetch(`${api}?${qs({ page })}`, { cache: 'no-store' }).catch(() => null);
      if (!r) { setErr('Could not load activity.'); return; }
      if (r.status === 403) { setData(null); setErr('Your role in this organization cannot view this page.'); return; }
      if (!r.ok) { setErr('Could not load activity.'); return; }
      setErr(''); setData(await r.json());
    }, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [qs, page, q, version]);

  const set = (k: string, v: string) => { setF((o) => ({ ...o, [k]: v })); setPage(1); };
  const show = async (id: string) => { const r = await fetch(`${api}/${id}?surface=${surface}`, { cache: 'no-store' }); if (r.ok) setOpen(await r.json()); };
  const sel = (k: string, label: string, rows: Array<{ id: string; label: string }>) => (
    <label style={{ fontSize: 12, color: '#4b5563' }}>{label}
      <select style={input} value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)}><option value="">All</option>{rows.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
    </label>
  );
  const actions = (opts?.actions ?? []).filter((a) => !f.category || a.category === f.category);

  return (
    <div>
      <p style={note}>{surface === 'security'
        ? 'Records are append-only: nobody can edit or delete them. Sign-ins, exports, keys, domains, billing and permission changes are kept longer than ordinary activity.'
        : 'Conversation contents are never shown here: only what happened, who or what did it, and what it affected.'}</p>
      {err && <div style={alertBox('err')}>{err}</div>}
      <div style={{ ...card, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 }}>
        <label style={{ fontSize: 12, color: '#4b5563', gridColumn: 'span 2' }}>Search<input style={input} placeholder="Description, resource, person or request id" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></label>
        {surface === 'activity' && sel('group', 'Who', opts?.groups ?? [])}
        {sel('actor', 'Team member', (opts?.members ?? []).map((m) => ({ id: m.id, label: m.name })))}
        {sel('category', 'Category', opts?.categories ?? [])}
        {sel('action', 'Action', actions.map((a) => ({ id: a.id, label: a.label })))}
        {sel('resource', 'Resource', (opts?.resourceTypes ?? []).map((r) => ({ id: r, label: r.replace(/_/g, ' ') })))}
        {sel('outcome', 'Outcome', [{ id: 'success', label: 'Success' }, { id: 'failure', label: 'Failure' }])}
        <label style={{ fontSize: 12, color: '#4b5563' }}>From<input type="date" style={input} value={f.from ?? ''} onChange={(e) => set('from', e.target.value)} /></label>
        <label style={{ fontSize: 12, color: '#4b5563' }}>To<input type="date" style={input} value={f.to ?? ''} onChange={(e) => set('to', e.target.value)} /></label>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
          <button style={btn} onClick={() => { setF({}); setQ(''); setPage(1); }}>Clear</button>
          {canExport && <a style={{ ...btn, textDecoration: 'none' }} href={`${api}/export?${qs()}`}>Export CSV</a>}
        </div>
      </div>

      {member && (
        <div style={{ ...card, fontSize: 13 }}>
          <strong>{member.name ?? member.email}</strong> · {member.role} · {member.status}{member.email && member.name ? ` · ${member.email}` : ''}
          <div style={{ color: '#6b7280', marginTop: 4 }}>Joined {new Date(member.joinedAt).toLocaleDateString()} · {member.lastActivityAt ? `last recorded action ${when(member.lastActivityAt)}` : 'no recorded actions yet'}</div>
        </div>
      )}
      {!data && !err && <p style={note}>Loading…</p>}
      {data && data.items.length === 0 && (
        <div style={{ ...card, textAlign: 'center', color: '#4b5563', fontSize: 14 }}>{Object.values(f).some(Boolean) || q ? 'Nothing matches those filters.' : 'No activity recorded yet. Events appear here as your team, agents and connected apps do things.'}</div>
      )}
      {data && data.items.length > 0 && (
        <div style={{ ...card, padding: 0 }}>
          {data.items.map((i) => (
            <button key={i.id} onClick={() => show(i.id)} style={{ all: 'unset', boxSizing: 'border-box', display: 'flex', gap: 12, width: '100%', padding: '10px 14px', borderBottom: '1px solid #f3f4f6', cursor: 'pointer', alignItems: 'flex-start' }}>
              <span aria-hidden style={{ marginTop: 6, width: 8, height: 8, borderRadius: 8, background: i.outcome === 'failure' ? '#dc2626' : TONE[i.actor.type] ?? '#7c3aed', flex: 'none' }} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 14, color: '#111827' }}><strong>{i.actor.name}</strong> · {i.description}{i.resource?.name ? <span style={{ color: '#6b7280' }}> — {i.resource.name}</span> : null}</span>
                <span style={{ display: 'block', fontSize: 12, color: '#6b7280', marginTop: 2 }}>
                  {i.actor.typeLabel}{i.actor.role ? ` · ${i.actor.role}` : ''} · {i.categoryLabel}{i.resource && !i.resource.name ? ` · ${i.resource.type.replace(/_/g, ' ')}` : ''}
                </span>
              </span>
              <span style={{ textAlign: 'right', fontSize: 12, color: '#6b7280', flex: 'none' }}>{when(i.at)}{i.outcome === 'failure' && <span style={{ display: 'block', color: '#b91c1c', fontWeight: 600 }}>Failed</span>}</span>
            </button>
          ))}
        </div>
      )}
      {data && data.pages > 1 && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13 }}>
          <button style={btn} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {data.page} of {data.pages} · {data.total} events</span>
          <button style={btn} disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}

      {open && (
        <div role="dialog" aria-label="Event details" onClick={() => setOpen(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,.35)', display: 'flex', justifyContent: 'flex-end', zIndex: 50 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', width: 'min(460px,100%)', height: '100%', overflowY: 'auto', padding: 20, boxShadow: '-8px 0 24px rgba(0,0,0,.12)' }}>
            <button style={btn} onClick={() => setOpen(null)}>Close</button>
            {open.actor.id && <button style={{ ...btn, marginLeft: 8 }} onClick={() => { set('actor', open.actor.id!); setOpen(null); }}>All activity by {open.actor.name}</button>}
            {open.actor.type === 'agent' && open.actor.refId && <button style={{ ...btn, marginLeft: 8 }} onClick={() => { set('agentId', open.actor.refId!); setOpen(null); }}>All activity by this agent</button>}
            <h3 style={{ margin: '14px 0 4px', fontSize: 17 }}>{open.description}</h3>
            <p style={{ ...note, marginTop: 0 }}>{when(open.at)} · {open.outcome === 'failure' ? 'Failed' : 'Succeeded'}</p>
            <dl style={{ fontSize: 13, display: 'grid', gridTemplateColumns: '120px 1fr', gap: '6px 10px', margin: 0 }}>
              <dt style={{ color: '#6b7280' }}>Who</dt><dd style={{ margin: 0 }}>{open.actor.name}{open.actor.email ? ` (${open.actor.email})` : ''}</dd>
              <dt style={{ color: '#6b7280' }}>Actor type</dt><dd style={{ margin: 0 }}>{open.actor.typeLabel}{open.actor.role ? ` · ${open.actor.role} at the time` : ''}</dd>
              {open.actor.refId && <><dt style={{ color: '#6b7280' }}>Reference</dt><dd style={{ margin: 0, wordBreak: 'break-all' }}>{open.actor.refId}</dd></>}
              {open.actor.run && <>
                <dt style={{ color: '#6b7280' }}>Approval</dt><dd style={{ margin: 0 }}>{APPROVAL[open.actor.run.approval ?? ''] ?? '—'}</dd>
                <dt style={{ color: '#6b7280' }}>Started</dt><dd style={{ margin: 0 }}>{open.actor.run.initiated === 'manual' ? 'By a person' : open.actor.run.initiated === 'automated' ? 'Automatically' : '—'}</dd>
                {open.actor.run.id && <><dt style={{ color: '#6b7280' }}>Task / run</dt><dd style={{ margin: 0, wordBreak: 'break-all' }}>{open.actor.run.id}</dd></>}
              </>}
              <dt style={{ color: '#6b7280' }}>Category</dt><dd style={{ margin: 0 }}>{open.categoryLabel}</dd>
              {open.resource && <><dt style={{ color: '#6b7280' }}>Resource</dt><dd style={{ margin: 0 }}>{open.resource.type.replace(/_/g, ' ')}{open.resource.name ? ` · ${open.resource.name}` : ''}{open.resource.id ? ` (${open.resource.id})` : ''}</dd></>}
              {open.requestId && <><dt style={{ color: '#6b7280' }}>Request</dt><dd style={{ margin: 0, wordBreak: 'break-all' }}>{open.requestId}</dd></>}
              {open.ip && <><dt style={{ color: '#6b7280' }}>IP address</dt><dd style={{ margin: 0 }}>{open.ip}</dd></>}
              {open.userAgent && <><dt style={{ color: '#6b7280' }}>Browser</dt><dd style={{ margin: 0, wordBreak: 'break-word' }}>{open.userAgent}</dd></>}
            </dl>
            {open.changes.length > 0 && (<>
              <h4 style={{ margin: '18px 0 6px', fontSize: 14 }}>What changed</h4>
              <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}><thead><tr style={{ textAlign: 'left', color: '#6b7280' }}><th>Field</th><th>Before</th><th>After</th></tr></thead>
                <tbody>{open.changes.map((c) => <tr key={c.field} style={{ borderTop: '1px solid #f3f4f6' }}><td style={{ padding: '4px 6px 4px 0' }}>{c.field}</td><td style={{ color: '#991b1b' }}>{c.before}</td><td style={{ color: '#166534' }}>{c.after}</td></tr>)}</tbody></table>
            </>)}
            {open.details.length > 0 && (<>
              <h4 style={{ margin: '18px 0 6px', fontSize: 14 }}>Details</h4>
              <dl style={{ fontSize: 13, display: 'grid', gridTemplateColumns: '120px 1fr', gap: '6px 10px', margin: 0 }}>{open.details.filter((d) => d.label !== 'Run').map((d) => <><dt key={`k${d.label}`} style={{ color: '#6b7280' }}>{d.label}</dt><dd key={`v${d.label}`} style={{ margin: 0, wordBreak: 'break-word' }}>{d.value}</dd></>)}</dl>
            </>)}
          </div>
        </div>
      )}
    </div>
  );
}
