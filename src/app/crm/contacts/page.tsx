'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, useApi, useMembers } from '@/components/crm/api';
import { Ago, Err, Pill, Title, sourceLabel, statusTone } from '@/components/crm/parts';
import ImportExport from '@/components/crm/ImportExport';
import SavedFilters from '@/components/crm/SavedFilters';
import Reach from '@/components/crm/Reach';
import EraseCustomer, { erasedText } from '@/components/crm/EraseCustomer';
import { useOrg } from '@/context/OrgContext';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { FilterBar, SelectAllOnPhone } from '@/components/crm/Responsive';

interface Contact { id: string; name: string | null; email: string | null; phone: string | null; status: string; source: string | null; assigneeId: string | null; tags: string[] | null; lastInteractionAt: string | null; createdAt: string; companies: { company: { id: string; name: string } }[]; _count: { leads: number } }

const VIEWS: [string, string][] = [['all', 'All'], ['prospects', 'Prospects'], ['customers', 'Customers'], ['active', 'Active customers'], ['inactive', 'Inactive'], ['archived', 'Archived']];

function Contacts() {
  const sp = useSearchParams();
  const { members, name } = useMembers(); const [assignee, setAssignee] = useState(''); const [sort, setSort] = useState('recent'); const [q, setQ] = useState(''); const [view, setView] = useState(sp.get('view') ?? (sp.get('status') === 'customer' ? 'customers' : 'all')); const [tag, setTag] = useState(''); const [picked, setPicked] = useState<string[]>([]); const [msg, setMsg] = useState(() => { const left = sp.get('erased'); return left === null ? '' : erasedText(Number(left) || 0); }); const [adding, setAdding] = useState(false);
  const { data, error, reload } = useApi<{ total: number; contacts: Contact[]; counts: Record<string, number> }>(`/api/crm-core/contacts?q=${encodeURIComponent(q)}&view=${view}&tag=${encodeURIComponent(tag)}&assignee=${assignee}&sort=${sort}&limit=100`);
  const filters = { q, view, tag, assignee, sort };
  const apply = (f: Record<string, string>) => { setQ(f.q ?? ''); setView(f.view || 'all'); setTag(f.tag ?? ''); setAssignee(f.assignee ?? ''); setSort(f.sort || 'recent'); setPicked([]); };
  const bulk = async (patch: Record<string, unknown>) => { const r = await api<{ updated: number; skipped: number }>('/api/crm-core/contacts', { method: 'PATCH', body: { ids: picked, ...patch } }); setMsg(r.ok ? `Updated ${r.j.updated}${r.j.skipped ? `, skipped ${r.j.skipped}` : ''}.` : r.error); setPicked([]); reload(); };
  const { active } = useOrg();
  const { data: auto } = useApi<{ on: boolean; days: number }>(data?.counts.archived !== undefined ? '/api/crm-core/auto-erase' : null);
  const manager = data?.counts.archived !== undefined;
  const archived = view === 'archived';
  return (
    <>
      <Title title="Contacts" sub="People, with their full history in one place." right={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><ImportExport entity="contacts" filters={filters} onDone={reload} /><button className="acq-btn acq-btn-primary" onClick={() => setAdding((v) => !v)}>Add contact</button></div>} />
      {adding && <AddContact done={() => { setAdding(false); reload(); }} />}
      <div className="crm-views" role="group" aria-label="Which contacts">
        {VIEWS.filter(([v]) => v !== 'archived' || manager).map(([v, l]) => <button key={v} type="button" className="app-subtab" aria-pressed={view === v} onClick={() => { setView(v); setPicked([]); }} title={v === 'active' ? 'Customers you have dealt with in the last 90 days' : undefined}>{l}{data?.counts[v] !== undefined ? <span> {data.counts[v]}</span> : null}</button>)}
      </div>
      <Card>
        <FilterBar active={[tag, assignee].filter(Boolean).length} search={<input className="acq-input" aria-label="Search contacts" placeholder="Search name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 220 }} />}>
          <input className="acq-input" aria-label="Tag" placeholder="Tag" value={tag} onChange={(e) => setTag(e.target.value)} style={{ width: 120 }} />
          <select className="acq-input" aria-label="Assigned to" value={assignee} onChange={(e) => setAssignee(e.target.value)} style={{ width: 'auto' }}><option value="">Anyone</option><option value="me">Mine</option><option value="none">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>
          <select className="acq-input" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} style={{ width: 'auto' }}><option value="recent">Recent activity</option><option value="newest">Newest first</option><option value="name">Name</option></select>
        </FilterBar>
        <SavedFilters entity="contacts" query={filters} plain={{ view: 'all', sort: 'recent' }} apply={apply} />
        {picked.length > 0 && (
          <div className="crm-bar" style={{ background: 'var(--brand-faint)', padding: 8, borderRadius: 10 }}>
            <b>{picked.length} selected</b>
            {archived ? <button className="acq-btn" onClick={() => void bulk({ archive: false })}>Restore</button> : <>
              <select className="acq-input" aria-label="Set status" value="" onChange={(e) => e.target.value && void bulk({ status: e.target.value })} style={{ width: 'auto' }}><option value="">Set status…</option><option value="lead">Lead</option><option value="customer">Customer</option><option value="inactive">Inactive</option></select>
              <select className="acq-input" aria-label="Assign" value="" onChange={(e) => e.target.value && void bulk({ assigneeId: e.target.value === 'none' ? null : e.target.value })} style={{ width: 'auto' }}><option value="">Assign to…</option><option value="none">Unassign</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>
              <button className="acq-btn" onClick={() => { const t = prompt('Tag to add to the selected contacts'); if (t?.trim()) void bulk({ addTag: t }); }}>Add tag</button>
              {manager && <button className="acq-btn" onClick={() => { if (confirm(`Archive ${picked.length} contact(s)? ${auto?.on ? `You can restore them for ${auto.days} days. After that they are erased for good.` : 'Nothing is deleted, and you can restore them.'}`)) void bulk({ archive: true }); }}>Archive</button>}
            </>}
            <button className="acq-btn" onClick={() => setPicked([])}>Clear</button>
          </div>
        )}
        {msg && <div className="crm-ok">{msg}</div>}
        <Err msg={error} />
        {!data && !error ? <Skeleton h={120} /> : data && data.contacts.length === 0 ? <EmptyState title="No contacts here" body="Contacts are created when someone enquires, or when you add or import them. Check the filters if you expected to see some." /> : data && (
          <div style={{ overflowX: 'auto' }}>
            <SelectAllOnPhone checked={data.contacts.every((c) => picked.includes(c.id))} onChange={(all) => setPicked(all ? data.contacts.map((c) => c.id) : [])} />
            <table className="crm-table acq-rt">
              <thead><tr><th><input type="checkbox" aria-label="Select all" checked={data.contacts.every((c) => picked.includes(c.id))} onChange={(e) => setPicked(e.target.checked ? data.contacts.map((c) => c.id) : [])} /></th><th>Name</th><th>Company</th><th>Status</th><th>Source</th><th>Assigned</th><th>Enquiries</th><th>Last activity</th><th /></tr></thead>
              <tbody>{data.contacts.map((c) => (
                <tr key={c.id}>
                  <td data-check><input type="checkbox" aria-label={`Select ${c.name ?? c.email ?? 'contact'}`} checked={picked.includes(c.id)} onChange={() => setPicked((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]))} /></td>
                  <td data-primary>{archived ? <b>{c.name || c.email || c.phone || 'Unnamed'}</b> : <Link href={`/crm/contacts/${c.id}`} style={{ fontWeight: 600 }}>{c.name || c.email || c.phone || 'Unnamed'}</Link>}<div className="acq-faint" style={{ fontSize: 12.5 }}>{[c.email, c.phone].filter(Boolean).join(' · ')}</div>{(c.tags ?? []).map((t) => <Pill key={t} tone="acq-pill-gray">{t}</Pill>)}</td>
                  <td data-label="Company">{c.companies[0] ? <Link href={`/crm/companies/${c.companies[0].company.id}`}>{c.companies[0].company.name}</Link> : '—'}</td>
                  <td data-label="Status"><Pill tone={statusTone(c.status)}>{c.status[0].toUpperCase() + c.status.slice(1)}</Pill></td><td data-label="Source">{c.source ? sourceLabel(c.source) : '—'}</td><td data-label="Assigned">{name(c.assigneeId)}</td><td data-label="Enquiries">{c._count.leads}</td><td data-label="Last activity"><Ago iso={c.lastInteractionAt ?? c.createdAt} /></td><td data-actions className={archived ? undefined : 'crm-reach-cell'}>{!archived ? <span className="crm-reach"><Reach icons phone={c.phone} email={c.email} name={c.name ?? ''} /></span> : active?.role === 'owner' && <EraseCustomer small contactId={c.id} onErased={(left) => { setMsg(erasedText(left)); setPicked([]); reload(); }} />}</td>
                </tr>))}</tbody>
            </table>
            <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>Showing {data.contacts.length} of {data.total}</p>
          </div>
        )}
      </Card>
    </>
  );
}

function AddContact({ done }: { done: () => void }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', company: '' }); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const save = async () => { const r = await api<{ id: string; created: boolean }>('/api/crm-core/contacts', { method: 'POST', body: f }); if (!r.ok) return setErr(r.error); if (!r.j.created) { setMsg('That person was already in your CRM, so nothing new was created.'); setTimeout(done, 1800); } else done(); };
  return (
    <Card title="Add a contact">
      <Err msg={err} />{msg && <div className="crm-ok">{msg}</div>}
      <div className="crm-form">
        {(['name', 'email', 'phone', 'company'] as const).map((k) => <input key={k} className="acq-input" aria-label={k} placeholder={k[0].toUpperCase() + k.slice(1)} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />)}
        <div><button className="acq-btn acq-btn-primary" disabled={!f.email && !f.phone && !f.name} onClick={save}>Save contact</button></div>
      </div>
    </Card>
  );
}

export default function Page() { return <Suspense fallback={<Skeleton h={120} />}><Contacts /></Suspense>; }
