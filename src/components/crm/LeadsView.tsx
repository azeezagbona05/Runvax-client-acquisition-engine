'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, useApi, useMembers, SOURCE_LABEL, STATUS_LABEL, type Member } from '@/components/crm/api';
import { useTerms } from '@/components/crm/Labels';
import { useOrg } from '@/context/OrgContext';
import { Ago, Err, Pill, Title, statusTone } from '@/components/crm/parts';
import ImportExport from '@/components/crm/ImportExport';
import SavedFilters from '@/components/crm/SavedFilters';
import Reach from '@/components/crm/Reach';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { FilterBar, SelectAllOnPhone } from '@/components/crm/Responsive';

const VIEWS: [string, string][] = [['', 'All'], ['new', 'New'], ['contacted', 'Contacted'], ['qualified', 'Qualified'], ['follow_up', 'Needs follow-up'], ['converted', 'Converted'], ['lost', 'Lost'], ['unqualified', 'Unqualified']];

interface Lead { id: string; source: string; service: string | null; status: string; qualification: string; priority: string; assigneeId: string | null; lastInteractionAt: string | null; createdAt: string; nextAction: string | null; nextActionAt: string | null; contact: { id: string; name: string | null; email: string | null; phone: string | null; tags: string[] | null; companies: { company: { name: string } }[] } }

/** What the server already read for the first paint, and the organization's own names for statuses and sources. */
export interface LeadsInitial { stamp: string; orgId: string; data: LeadList; members: Member[]; status: Record<string, string>; source: Record<string, string> }
interface LeadList { total: number; leads: Lead[]; counts: Record<string, number> }

export default function LeadsView({ initial }: { initial?: LeadsInitial }) {
  const sp = useSearchParams();
  const { active } = useOrg();
  useTerms(); // redraws this screen when the organization's wording arrives
  // After an organization switch the server's copy belongs to the previous one, so it is ignored.
  const server = initial && (!active || active.id === initial.orgId) ? initial : undefined;
  const statuses = { ...STATUS_LABEL, ...server?.status }, sources = { ...SOURCE_LABEL, ...server?.source };
  // Date formats differ between server and browser, so dates are filled in once the browser has the page.
  const [local, setLocal] = useState(false);
  useEffect(() => setLocal(true), []);
  const [q, setQ] = useState(''); const [status, setStatus] = useState(sp.get('status') ?? ''); const [source, setSource] = useState(sp.get('source') ?? ''); const [tag, setTag] = useState(''); const [priority, setPriority] = useState(''); const [assignee, setAssignee] = useState(''); const [sort, setSort] = useState('newest');
  const [picked, setPicked] = useState<string[]>([]); const [adding, setAdding] = useState(false); const [msg, setMsg] = useState('');
  const { members, name } = useMembers(server && { data: { members: server.members }, stamp: `${server.stamp}:members` });
  const { data, error, reload } = useApi<LeadList>(`/api/crm-core/leads?q=${encodeURIComponent(q)}&tag=${encodeURIComponent(tag)}&priority=${priority}&status=${status}&source=${source}&assignee=${assignee}&sort=${sort}&limit=100`, server && { data: server.data, stamp: server.stamp });
  const filters = { q, status, source, assignee, priority, tag, sort };
  const apply = (f: Record<string, string>) => { setQ(f.q ?? ''); setStatus(f.status ?? ''); setSource(f.source ?? ''); setAssignee(f.assignee ?? ''); setPriority(f.priority ?? ''); setTag(f.tag ?? ''); setSort(f.sort || 'newest'); setPicked([]); };
  const bulk = async (patch: Record<string, unknown>) => { const r = await api<{ updated: number; skipped: number }>('/api/crm-core/leads', { method: 'PATCH', body: { ids: picked, ...patch } }); setMsg(r.ok ? `Updated ${r.j.updated}${r.j.skipped ? `, skipped ${r.j.skipped}` : ''}.` : r.error); setPicked([]); reload(); };
  const convert = async (l: Lead) => {
    if (!confirm(`Mark ${l.contact.name ?? l.contact.email ?? 'this person'} as a customer? Their history stays with them.`)) return;
    const r = await api(`/api/crm-core/leads/${l.id}`, { method: 'PATCH', body: { status: 'converted' } });
    setMsg(r.ok ? 'Marked as a customer.' : r.error); reload();
  };
  const router = useRouter();
  const sell = async (l: Lead) => { const r = await api<{ id: string }>('/api/crm-core/opportunities', { method: 'POST', body: { fromLead: l.id } }); if (r.ok) router.push(`/crm/pipeline/${r.j.id}`); else setMsg(r.error); };
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <>
      <Title title="Leads" sub="Every enquiry from every channel. One person is one contact, however often they get in touch." right={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><ImportExport entity="leads" filters={filters} onDone={reload} /><button className="acq-btn acq-btn-primary" onClick={() => setAdding((v) => !v)}>Add lead</button></div>} />
      {adding && <AddLead sources={sources} done={() => { setAdding(false); reload(); }} />}
      <div className="crm-views" role="group" aria-label="Which leads">
        {VIEWS.map(([v, l]) => <button key={v} type="button" className="app-subtab" aria-pressed={status === v} onClick={() => { setStatus(v); setPicked([]); }}>{l}{data ? <span> {data.counts[v || 'all'] ?? 0}</span> : null}</button>)}
      </div>
      <Card pad>
        <FilterBar active={[source, assignee, priority, tag].filter(Boolean).length} search={<input className="acq-input" aria-label="Search leads" placeholder="Search name, email, phone or service" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 220 }} />}>
          <select className="acq-input" aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)} style={{ width: 'auto' }}><option value="">All sources</option>{Object.entries(sources).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select className="acq-input" aria-label="Assigned to" value={assignee} onChange={(e) => setAssignee(e.target.value)} style={{ width: 'auto' }}><option value="">Anyone</option><option value="me">Mine</option><option value="none">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>
          <select className="acq-input" aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} style={{ width: 'auto' }}><option value="">Any priority</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select>
          <input className="acq-input" aria-label="Tag" placeholder="Tag" value={tag} onChange={(e) => setTag(e.target.value)} style={{ width: 120 }} />
          <select className="acq-input" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} style={{ width: 'auto' }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="recent">Recent activity</option></select>
        </FilterBar>
        <SavedFilters entity="leads" query={filters} plain={{ sort: 'newest' }} apply={apply} />
        {picked.length > 0 && (
          <div className="crm-bar" style={{ background: 'var(--brand-faint)', padding: 8, borderRadius: 10 }}>
            <b>{picked.length} selected</b>
            <select className="acq-input" aria-label="Set status" defaultValue="" onChange={(e) => e.target.value && void bulk({ status: e.target.value })} style={{ width: 'auto' }}><option value="">Set status…</option>{Object.entries(statuses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select className="acq-input" aria-label="Assign" defaultValue="" onChange={(e) => e.target.value && void bulk({ assigneeId: e.target.value === 'none' ? null : e.target.value })} style={{ width: 'auto' }}><option value="">Assign to…</option><option value="none">Unassign</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>
            <select className="acq-input" aria-label="Set priority" value="" onChange={(e) => e.target.value && void bulk({ priority: e.target.value })} style={{ width: 'auto' }}><option value="">Priority…</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select>
            <button className="acq-btn" onClick={() => { const t = prompt('Tag to add to the selected leads'); if (t?.trim()) void bulk({ addTag: t }); }}>Add tag</button>
            <button className="acq-btn" onClick={() => setPicked([])}>Clear</button>
          </div>
        )}
        {msg && <div className="crm-ok">{msg}</div>}
        <Err msg={error} />
        {!data && !error ? <Skeleton h={120} /> : data && data.leads.length === 0 ? <EmptyState title="No leads match" body="Add one, import a CSV, or wait for the next enquiry. Clear the filters if you expected to see some." /> : data && (
          <div style={{ overflowX: 'auto' }}>
            <SelectAllOnPhone checked={data.leads.every((l) => picked.includes(l.id))} onChange={(all) => setPicked(all ? data.leads.map((l) => l.id) : [])} />
            <table className="crm-table acq-rt">
              <thead><tr><th><input type="checkbox" aria-label="Select all" checked={data.leads.every((l) => picked.includes(l.id))} onChange={(e) => setPicked(e.target.checked ? data.leads.map((l) => l.id) : [])} /></th><th>Contact</th><th>Service</th><th>Source</th><th>Status</th><th>Assigned</th><th>Next action</th><th>Last activity</th><th /></tr></thead>
              <tbody>{data.leads.map((l) => (
                <tr key={l.id}>
                  <td data-check><input type="checkbox" aria-label={`Select ${l.contact.name ?? l.contact.email ?? 'lead'}`} checked={picked.includes(l.id)} onChange={() => toggle(l.id)} /></td>
                  <td data-primary><Link href={`/crm/contacts/${l.contact.id}`} style={{ fontWeight: 600 }}>{l.contact.name || l.contact.email || l.contact.phone || 'Unnamed'}</Link><div className="acq-faint" style={{ fontSize: 12.5 }}>{[l.contact.email, l.contact.phone, l.contact.companies[0]?.company.name].filter(Boolean).join(' · ')}</div>{(l.contact.tags ?? []).map((t) => <Pill key={t} tone="acq-pill-gray">{t}</Pill>)}</td>
                  <td data-label="Service">{l.service ?? '—'}</td><td data-label="Source">{sources[l.source] ?? l.source}</td>
                  <td data-label="Status"><Pill tone={statusTone(l.status)}>{statuses[l.status] ?? l.status}</Pill>{l.priority === 'high' && <Pill tone="acq-pill-red">High</Pill>}{l.qualification !== 'unknown' && <Pill tone={l.qualification === 'hot' ? 'acq-pill-amber' : 'acq-pill-gray'}>{l.qualification === 'hot' ? 'Hot' : l.qualification === 'warm' ? 'Warm' : 'Cold'}</Pill>}</td>
                  <td data-label="Assigned">{name(l.assigneeId)}</td><td data-label="Next action">{l.nextAction ?? '—'}{l.nextActionAt && <div className="acq-faint" style={{ fontSize: 12.5 }}>{local && <Ago date iso={l.nextActionAt} />}</div>}</td><td data-label="Last activity">{local && <Ago iso={l.lastInteractionAt ?? l.createdAt} />}<div className="acq-faint" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>Added {local && <Ago iso={l.createdAt} />}</div></td>
                  <td data-actions><span className="crm-reach"><Reach icons phone={l.contact.phone} email={l.contact.email} name={l.contact.name ?? ''} /></span>{l.status === 'qualified' && <><button className="acq-btn acq-btn-sm" onClick={() => void sell(l)}>Opportunity</button>{' '}</>}{['new', 'contacted', 'qualified'].includes(l.status) && <button className="acq-btn acq-btn-sm" onClick={() => void convert(l)}>Make customer</button>}</td>
                </tr>))}</tbody>
            </table>
            <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>Showing {data.leads.length} of {data.total}</p>
          </div>
        )}
      </Card>
    </>
  );
}

function AddLead({ done, sources }: { done: () => void; sources: Record<string, string> }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', company: '', service: '', source: 'manual' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => { setBusy(true); const r = await api<{ createdContact: boolean }>('/api/crm-core/leads', { method: 'POST', body: f }); setBusy(false); if (r.ok) done(); else setErr(r.error); };
  return (
    <Card title="Add a lead">
      <Err msg={err} />
      <div className="crm-form">
        <input className="acq-input" placeholder="Name" aria-label="Name" value={f.name} onChange={set('name')} />
        <input className="acq-input" placeholder="Email" aria-label="Email" value={f.email} onChange={set('email')} />
        <input className="acq-input" placeholder="Phone" aria-label="Phone" value={f.phone} onChange={set('phone')} />
        <input className="acq-input" placeholder="Company" aria-label="Company" value={f.company} onChange={set('company')} />
        <input className="acq-input" placeholder="Service or product of interest" aria-label="Service" value={f.service} onChange={set('service')} />
        <select className="acq-input" aria-label="Source" value={f.source} onChange={set('source')}>{Object.entries(sources).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <p className="acq-faint" style={{ fontSize: 12.5 }}>If this person is already in your CRM by email or phone, the enquiry is added to their existing record. No duplicate is made.</p>
        <div><button className="acq-btn acq-btn-primary" disabled={busy || (!f.email && !f.phone && !f.name)} onClick={save}>{busy ? 'Saving…' : 'Save lead'}</button></div>
      </div>
    </Card>
  );
}
