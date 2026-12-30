'use client';
import { useState } from 'react';
import { useOrg } from '@/context/OrgContext';
import { api, useApi } from './api';

interface Saved { id: string; name: string; query: Record<string, string>; shared: boolean; mine: boolean; canChange: boolean }
const key = (q: Record<string, string>) => JSON.stringify(Object.entries(q).filter(([, v]) => v).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Named filters for one list. `query` is what the list shows now; `plain` is what it shows with nothing chosen. */
export default function SavedFilters({ entity, query, plain, apply }: { entity: string; query: Record<string, string>; plain: Record<string, string>; apply: (q: Record<string, string>) => void }) {
  const { active } = useOrg();
  const { data, reload } = useApi<{ filters: Saved[] }>(`/api/crm-core/saved-filters?entity=${entity}`);
  const [naming, setNaming] = useState(false), [name, setName] = useState(''), [shared, setShared] = useState(false), [err, setErr] = useState('');
  const now = key(query), current = data?.filters.find((f) => key(f.query) === now), canSave = active?.role !== 'viewer' && now !== key(plain) && !current;
  const manager = !!active && ['owner', 'admin', 'manager'].includes(active.role);
  if (!data || (!data.filters.length && !canSave)) return null;
  const save = async () => { const r = await api('/api/crm-core/saved-filters', { method: 'POST', body: { entity, name, shared, query: Object.fromEntries(Object.entries(query).filter(([, v]) => v)) } }); if (r.ok) { setNaming(false); setName(''); setShared(false); setErr(''); reload(); } else setErr(r.error); };
  const remove = async (f: Saved) => { if (!confirm(`Remove the saved filter "${f.name}"${f.shared ? ' for everyone' : ''}? No records are touched.`)) return; const r = await api('/api/crm-core/saved-filters', { method: 'DELETE', body: { id: f.id } }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  return (
    <div className="crm-bar crm-saved" role="group" aria-label="Saved filters">
      {data.filters.map((f) => <button key={f.id} type="button" className="app-subtab" aria-pressed={f.id === current?.id} title={f.shared ? (f.mine ? 'You share this with the team' : 'Shared by a colleague') : 'Only you see this'} onClick={() => apply({ ...plain, ...f.query })}>{f.name}{f.shared && <span> · team</span>}</button>)}
      {current && <button type="button" className="acq-btn acq-btn-sm" onClick={() => apply(plain)}>Clear</button>}
      {current?.canChange && <button type="button" className="acq-btn acq-btn-sm" onClick={() => void remove(current)}>Remove “{current.name}”</button>}
      {canSave && !naming && <button type="button" className="acq-btn acq-btn-sm" onClick={() => setNaming(true)}>Save these filters</button>}
      {canSave && naming && (
        <form style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input className="acq-input" aria-label="Name for these filters" placeholder="Name, e.g. My hot leads" maxLength={60} autoFocus value={name} onChange={(e) => setName(e.target.value)} style={{ width: 200 }} />
          {manager && <label style={{ fontSize: 13 }}><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share with the team</label>}
          <button type="submit" className="acq-btn acq-btn-sm acq-btn-primary" disabled={!name.trim()}>Save</button><button type="button" className="acq-btn acq-btn-sm" onClick={() => { setNaming(false); setErr(''); }}>Cancel</button>
        </form>)}
      {err && <span role="alert" className="crm-err" style={{ margin: 0 }}>{err}</span>}
    </div>
  );
}
