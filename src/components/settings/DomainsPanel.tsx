'use client';

import { useCallback, useEffect, useState } from 'react';
import { useOrg } from '@/context/OrgContext';
import { alertBox, btn, card, danger, input, note, primary, when } from './ui';

interface DomainRow { id: string; name: string; mode: string; status: string; verifiedAt: string | null; lastCheckedAt: string | null; records: number }
interface Rec { id: string; type: string; name: string; value: string; ttl: number; priority: number | null; weight: number | null; port: number | null; purpose: string; status: string; lastSeen: string | null; lastCheckedAt: string | null; critical: { critical: boolean; reason?: string } }
interface Detail { id: string; name: string; status: string; verifiedAt: string | null; lastCheckedAt: string | null; verification: { type: string; host: string; name: string; value: string }; records: Rec[] }

const SEEN: Record<string, { label: string; color: string }> = {
  found: { label: 'Seen in DNS', color: '#15803d' }, missing: { label: 'Not seen yet', color: '#b45309' }, mismatch: { label: 'Different value found', color: '#b91c1c' },
  unknown: { label: 'Could not check', color: '#6b7280' }, unchecked: { label: 'Not checked', color: '#6b7280' },
};
const api = '/api/client-acquisition/domains';
const call = async (url: string, method: string, body?: unknown) => {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  return { status: r.status, data: (await r.json().catch(() => ({}))) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const BLANK = { type: 'A', name: '', value: '', ttl: '3600', priority: '', weight: '', port: '', purpose: 'custom' };

export default function DomainsPanel() {
  const { active, version } = useOrg();
  const isOwner = active?.role === 'owner';
  const [list, setList] = useState<DomainRow[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [newName, setNewName] = useState('');
  const [form, setForm] = useState({ ...BLANK });
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadList = useCallback(async () => {
    const { status, data } = await call(api, 'GET');
    if (status === 403) { setList(null); setErr('Only owners and admins can manage domains for this organization.'); return; }
    setErr(''); setList(data.domains ?? []);
  }, []);
  const loadDetail = useCallback(async (id: string) => { const { status, data } = await call(`${api}/${id}`, 'GET'); if (status === 200) setD(data as Detail); }, []);
  useEffect(() => { setSel(null); setD(null); setList(null); setMsg(''); void loadList(); }, [loadList, version]);
  useEffect(() => { if (sel) void loadDetail(sel); else setD(null); }, [sel, loadDetail]);

  const run = async (fn: () => Promise<{ status: number; data: Record<string, any> }>, ok?: (data: Record<string, any>) => string) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    setBusy(true); setErr(''); setMsg('');
    const r = await fn(); setBusy(false);
    if (r.status >= 400) { setErr((r.data.errors as string[] | undefined)?.join(' ') || r.data.error || 'Something went wrong.'); return null; }
    if (ok) setMsg(ok(r.data));
    return r.data;
  };

  const add = async (e: React.FormEvent) => { e.preventDefault(); const r = await run(() => call(api, 'POST', { name: newName })); if (r) { setNewName(''); await loadList(); setSel(r.id); } };
  const verify = async () => { if (!d) return; await run(() => call(`${api}/${d.id}/verify`, 'POST'), (r) => (r.status === 'verified' ? 'Ownership confirmed: we saw the record in DNS.' : 'We could not see the record yet. DNS changes can take a while to appear; try again later.')); await Promise.all([loadDetail(d.id), loadList()]); };
  const check = async () => { if (!d) return; await run(() => call(`${api}/${d.id}/check`, 'POST'), (r) => `Looked up ${r.checked} record(s). "Seen" means a DNS server answered with that value just now; it does not prove every server worldwide has it yet.`); await loadDetail(d.id); };
  const remove = async () => {
    if (!d) return; const typed = window.prompt(`This forgets ${d.name} and its records in RUNVAX only. Your registrar and DNS host are not changed.\n\nType the domain name to confirm:`);
    if (typed === null) return; const r = await run(() => call(`${api}/${d.id}`, 'DELETE', { confirm: typed })); if (r) { setSel(null); await loadList(); }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!d) return;
    const num = (v: string) => (v === '' ? undefined : Number(v));
    const payload = { type: form.type, name: form.name || '@', value: form.value, ttl: num(form.ttl), priority: num(form.priority), weight: num(form.weight), port: num(form.port), purpose: form.purpose };
    const r = await run(() => (editing ? call(`${api}/${d.id}/records/${editing}`, 'PATCH', payload) : call(`${api}/${d.id}/records`, 'POST', payload)), () => 'Saved. Now add it at your DNS host, then press "Check records".');
    if (r) { setForm({ ...BLANK }); setEditing(null); await loadDetail(d.id); }
  };
  const del = async (r: Rec) => {
    if (!d) return;
    if (r.critical.critical && !window.confirm(`${r.critical.reason}\n\nRemove this record from your list anyway? (This does not change DNS at your host.)`)) return;
    if (!r.critical.critical && !window.confirm('Remove this record from your list?')) return;
    await run(() => call(`${api}/${d.id}/records/${r.id}`, 'DELETE', { confirm: true })); await loadDetail(d.id);
  };
  const edit = (r: Rec) => { setEditing(r.id); setForm({ type: r.type, name: r.name, value: r.value, ttl: String(r.ttl), priority: r.priority?.toString() ?? '', weight: r.weight?.toString() ?? '', port: r.port?.toString() ?? '', purpose: r.purpose }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const set = (k: keyof typeof BLANK) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  if (!list && err) return <div role="alert" style={alertBox('err')}>{err}</div>;
  return (
    <div>
      <div style={alertBox('info')}>
        <strong>How domains work here.</strong> Add a domain you already own. RUNVAX <strong>cannot</strong> change DNS at your registrar or DNS host: it tells you which records to add there, then looks them up to show whether they are visible. Registering new domains and RUNVAX-hosted DNS are not available yet.
      </div>
      {err && <div role="alert" style={alertBox('err')}>{err}</div>}
      {msg && <div role="status" style={alertBox('info')}>{msg}</div>}

      <form onSubmit={add} style={{ ...card, display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label style={{ fontSize: 13, flex: '1 1 240px' }}>Add a domain you own<input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="example.com" style={input} /></label>
        <button type="submit" style={primary} disabled={busy || !newName.trim()}>Add domain</button>
      </form>

      <div style={card}>
        <strong style={{ fontSize: 14 }}>Your domains</strong>
        {list && !list.length && <p style={note}>No domains yet.</p>}
        {list?.map((x) => (
          <button key={x.id} type="button" onClick={() => setSel(x.id)} style={{ display: 'flex', width: '100%', gap: 10, alignItems: 'center', textAlign: 'left', padding: '10px 8px', border: 0, borderTop: '1px solid #f3f4f6', background: sel === x.id ? '#f5f3ff' : 'transparent', cursor: 'pointer', color: '#1f2937' }}>
            <strong style={{ fontSize: 14, flex: 1 }}>{x.name}</strong>
            <span style={{ fontSize: 12, color: '#6b7280' }}>Registered elsewhere · {x.records} record(s)</span>
            <span style={{ fontSize: 11, border: '1px solid #e5e7eb', borderRadius: 999, padding: '0 8px', color: x.status === 'verified' ? '#15803d' : '#b45309' }}>{x.status === 'verified' ? 'Ownership verified' : 'Not verified'}</span>
          </button>
        ))}
      </div>

      {d && (
        <>
          <div style={card}>
            <strong style={{ fontSize: 14 }}>{d.name}: confirm you own it</strong>
            {d.status === 'verified' ? <p style={note}>Ownership confirmed {when(d.verifiedAt)}. Keep the record below in place.</p> : <p style={note}>At the place where {d.name}&apos;s DNS is managed (your registrar or DNS host), add this TXT record, then press Verify.</p>}
            <table style={{ fontSize: 12.5, borderCollapse: 'collapse', width: '100%' }}><tbody><tr>
              <td style={{ padding: 6 }}>Type <strong>{d.verification.type}</strong></td><td style={{ padding: 6 }}>Host/Name <code>{d.verification.host}</code></td><td style={{ padding: 6, wordBreak: 'break-all' }}>Value <code>{d.verification.value}</code></td>
            </tr></tbody></table>
            <p style={{ ...note, fontSize: 12 }}>Some DNS hosts want the full name <code>{d.verification.name}</code> instead of the short host. Last checked: {when(d.lastCheckedAt)}.</p>
            <button type="button" style={primary} disabled={busy} onClick={verify}>Verify ownership</button>
          </div>

          <form onSubmit={save} style={card}>
            <strong style={{ fontSize: 14 }}>{editing ? 'Edit record' : 'Add a record you want in place'}</strong>
            {!editing && <div style={{ margin: '8px 0', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" style={btn} onClick={() => setForm({ ...BLANK, type: 'A', name: '@', purpose: 'website' })}>Website: A record on {d.name}</button>
              <button type="button" style={btn} onClick={() => setForm({ ...BLANK, type: 'CNAME', name: 'www', purpose: 'website' })}>Website: www CNAME</button>
              <button type="button" style={btn} onClick={() => setForm({ ...BLANK, type: 'TXT', name: '@', purpose: 'verify' })}>Third-party verification (TXT)</button>
            </div>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <label style={{ fontSize: 13 }}>Type<select value={form.type} onChange={set('type')} disabled={!!editing} style={input}>{['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV'].map((t) => <option key={t}>{t}</option>)}</select></label>
              <label style={{ fontSize: 13 }}>Name<input value={form.name} onChange={set('name')} placeholder="@ or www" style={input} /></label>
              <label style={{ fontSize: 13, gridColumn: 'span 2' }}>Value<input value={form.value} onChange={set('value')} style={input} /></label>
              <label style={{ fontSize: 13 }}>TTL (seconds)<input value={form.ttl} onChange={set('ttl')} inputMode="numeric" style={input} /></label>
              {(form.type === 'MX' || form.type === 'SRV') && <label style={{ fontSize: 13 }}>Priority<input value={form.priority} onChange={set('priority')} inputMode="numeric" style={input} /></label>}
              {form.type === 'SRV' && <><label style={{ fontSize: 13 }}>Weight<input value={form.weight} onChange={set('weight')} inputMode="numeric" style={input} /></label><label style={{ fontSize: 13 }}>Port<input value={form.port} onChange={set('port')} inputMode="numeric" style={input} /></label></>}
            </div>
            <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
              <button type="submit" style={primary} disabled={busy}>{editing ? 'Save changes' : 'Add record'}</button>
              {editing && <button type="button" style={btn} onClick={() => { setEditing(null); setForm({ ...BLANK }); }}>Cancel</button>}
            </div>
          </form>

          <div style={card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 14, flex: 1 }}>Records for {d.name}</strong>
              <button type="button" style={btn} disabled={busy || !d.records.length} onClick={check}>Check records</button>
            </div>
            {!d.records.length && <p style={note}>No records yet.</p>}
            {d.records.map((r) => (
              <div key={r.id} style={{ borderTop: '1px solid #f3f4f6', padding: '10px 0' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13, minWidth: 48 }}>{r.type}</strong><code style={{ fontSize: 12 }}>{r.name}</code>
                  <span style={{ fontSize: 11, color: SEEN[r.status]?.color }}>{SEEN[r.status]?.label ?? r.status}</span>
                  {r.critical.critical && <span title={r.critical.reason} style={{ fontSize: 11, border: '1px solid #fcd34d', color: '#92400e', borderRadius: 999, padding: '0 6px' }}>Important</span>}
                  <span style={{ flex: 1 }} /><button type="button" style={btn} onClick={() => edit(r)}>Edit</button><button type="button" style={danger} onClick={() => del(r)}>Remove</button>
                </div>
                <div style={{ fontSize: 12, color: '#374151', wordBreak: 'break-all', marginTop: 4 }}>{r.priority !== null && `${r.priority} `}{r.weight !== null && `${r.weight} `}{r.port !== null && `${r.port} `}{r.value} <span style={{ color: '#9ca3af' }}>· TTL {r.ttl} · {r.purpose}</span></div>
                {r.lastSeen && r.status !== 'found' && <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2, wordBreak: 'break-all' }}>DNS currently answers: {r.lastSeen}</div>}
              </div>
            ))}
            <p style={{ ...note, fontSize: 12 }}>Removing a record here only removes it from this list. It never deletes anything at your DNS host.</p>
          </div>

          {isOwner && <button type="button" style={danger} onClick={remove}>Remove {d.name} from RUNVAX…</button>}
        </>
      )}
    </div>
  );
}
