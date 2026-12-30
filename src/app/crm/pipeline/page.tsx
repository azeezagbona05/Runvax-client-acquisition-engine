'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, useApi, useMembers, SOURCE_LABEL } from '@/components/crm/api';
import { Ago, Err, Pill, Title, sourceLabel } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { FilterBar } from '@/components/crm/Responsive';
import { money } from '@/components/crm/money';
import SavedFilters from '@/components/crm/SavedFilters';
import Forecast from '@/components/crm/Forecast';
import LostReason from '@/components/crm/LostReason';

interface Stage { id: string; name: string; kind: string }
interface Pipe { id: string; name: string; currency: string; stages: Stage[] }
interface Opp { id: string; title: string; value: number | null; stageId: string; status: string; assigneeId: string | null; expectedCloseAt: string | null; source: string; companyName: string | null; contact: { id: string; name: string | null; email: string | null; phone: string | null } }
interface Data { pipelines: Pipe[]; pipelineId: string; opportunities: Opp[]; summary: { open: { count: number; value: number }; won: { count: number; value: number }; lost: { count: number; value: number }; winRate: number | null; byStage: Record<string, { count: number; value: number }> } }
const who = (c: Opp['contact']) => c.name || c.email || c.phone || 'Unnamed';

type View = 'board' | 'list' | 'forecast';
const VIEW: Record<View, string> = { board: 'Board', list: 'List', forecast: 'Forecast' };

export default function PipelinePage() {
  const [pipelineId, setPipeline] = useState(''), [view, setView] = useState<View>('board'), [q, setQ] = useState(''), [assignee, setAssignee] = useState(''), [source, setSource] = useState(''), [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false), [forContact, setForContact] = useState(''), [err, setErr] = useState(''), [over, setOver] = useState('');
  const { members, name } = useMembers();
  const { data, error, reload } = useApi<Data>(`/api/crm-core/opportunities?pipelineId=${pipelineId}&q=${encodeURIComponent(q)}&assignee=${assignee}&source=${source}&status=${view === 'list' ? status : ''}`);
  useEffect(() => { const c = new URLSearchParams(window.location.search).get('contact'); if (c) { setForContact(c); setAdding(true); } }, []);
  const pipe = data?.pipelines.find((p) => p.id === data.pipelineId);
  const [losing, setLosing] = useState<{ id: string; title: string; stageId: string } | null>(null);
  const move = async (id: string, stageId: string, lostReason?: string) => {
    const o = data?.opportunities.find((x) => x.id === id);
    if (o?.stageId === stageId) return;
    if (!lostReason && pipe?.stages.find((s) => s.id === stageId)?.kind === 'lost') { setLosing({ id, title: o?.title ?? 'this opportunity', stageId }); return; }
    setLosing(null);
    const r = await api(`/api/crm-core/opportunities/${id}`, { method: 'PATCH', body: { stageId, lostReason } }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  const filters = { q, pipelineId: pipelineId || data?.pipelineId || '', view, assignee, source, status: view === 'list' ? status : '' };
  const apply = (f: Record<string, string>) => { setQ(f.q ?? ''); setPipeline(f.pipelineId ?? ''); setView(f.view in VIEW ? (f.view as View) : 'board'); setAssignee(f.assignee ?? ''); setSource(f.source ?? ''); setStatus(f.status ?? ''); };
  const cur = pipe?.currency ?? 'USD';
  const stageSelect = (o: Opp) => <select className="acq-input" aria-label={`Stage of ${o.title}`} value={o.stageId} onChange={(e) => void move(o.id, e.target.value)} style={{ height: 32, padding: '0 8px', fontSize: 12.5 }}>{pipe!.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>;
  return (
    <>
      <Title title="Sales pipeline" sub="What you might sell, to whom, and how far along it is." right={<button className="acq-btn acq-btn-primary" onClick={() => setAdding((v) => !v)}>New opportunity</button>} />
      {adding && pipe && <NewOpportunity key={forContact} pipe={pipe} contactId={forContact} done={() => { setAdding(false); setForContact(''); reload(); }} />}
      <Err msg={error || err} />
      {losing && <LostReason title={losing.title} onCancel={() => setLosing(null)} onSave={(reason) => void move(losing.id, losing.stageId, reason)} />}
      {data && <div className="crm-grid" style={{ marginBottom: 14 }}>
        <div className="crm-stat"><b>{money(data.summary.open.value, cur)}</b><span>{data.summary.open.count} open</span></div>
        <div className="crm-stat"><b>{money(data.summary.won.value, cur)}</b><span>{data.summary.won.count} won</span></div>
        <div className="crm-stat"><b>{data.summary.lost.count}</b><span>Lost</span></div>
        <div className="crm-stat"><b>{data.summary.winRate === null ? 'No data' : `${data.summary.winRate}%`}</b><span>Won, of those closed</span></div>
      </div>}
      <Card>
        <div className="crm-bar">
          {data && data.pipelines.length > 1 && <select className="acq-input" aria-label="Pipeline" value={data.pipelineId} onChange={(e) => setPipeline(e.target.value)} style={{ width: 'auto' }}>{data.pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
          <div className="crm-seg" role="group" aria-label="View">{(Object.keys(VIEW) as View[]).map((v) => <button key={v} type="button" className={`acq-btn acq-btn-sm${view === v ? ' acq-btn-primary' : ''}`} aria-pressed={view === v} onClick={() => setView(v)}>{VIEW[v]}</button>)}</div>
        </div>
        <FilterBar active={[assignee, source, view === 'list' && status].filter(Boolean).length} search={<input className="acq-input" aria-label="Search opportunities" placeholder="Search opportunity or customer" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 180 }} />}>
          <select className="acq-input" aria-label="Salesperson" value={assignee} onChange={(e) => setAssignee(e.target.value)} style={{ width: 'auto' }}><option value="">Everyone</option><option value="me">Mine</option><option value="none">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>
          <select className="acq-input" aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)} style={{ width: 'auto' }}><option value="">Any source</option>{Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          {view === 'list' && <select className="acq-input" aria-label="Result" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}><option value="">Any result</option><option value="open">Open</option><option value="won">Won</option><option value="lost">Lost</option></select>}
        </FilterBar>
        {data && <SavedFilters entity="opportunities" query={filters} plain={{ view: 'board', pipelineId: data.pipelines[0]?.id ?? '' }} apply={apply} />}
        {!data || !pipe ? (!error && <Skeleton h={160} />) : view === 'forecast' ? <Forecast query={new URLSearchParams({ pipelineId: data.pipelineId, assignee, source, q }).toString()} /> : view === 'board' ? (
          <div className="crm-board" style={{ display: 'grid', gridAutoFlow: 'column', gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
            {pipe.stages.map((s) => {
              const rows = data.opportunities.filter((o) => o.stageId === s.id), t = data.summary.byStage[s.id];
              return (
                <section key={s.id} aria-label={s.name} onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver('')} onDrop={(e) => { e.preventDefault(); setOver(''); const id = e.dataTransfer.getData('text/plain'); if (id) void move(id, s.id); }}
                  style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 8, minHeight: 160, background: over === s.id ? 'var(--brand-faint)' : undefined }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}><b>{s.name}</b><span className="acq-faint">{t?.count ?? 0}</span></div>
                  <div className="acq-faint" style={{ fontSize: 12 }}>{money(t?.value ?? 0, cur)}</div>
                  {rows.map((o) => (
                    <article key={o.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', o.id)} className="acq-card" style={{ padding: 8, marginTop: 8, cursor: 'grab' }}>
                      <Link href={`/crm/pipeline/${o.id}`} style={{ fontWeight: 600, fontSize: 13.5, overflowWrap: 'anywhere' }}>{o.title}</Link>
                      <div className="acq-sub" style={{ fontSize: 12.5 }}>{who(o.contact)}{o.companyName ? ` · ${o.companyName}` : ''}</div>
                      <div style={{ fontSize: 12.5, margin: '2px 0 6px' }}>{money(o.value, cur)}{o.expectedCloseAt && <> · <Ago date iso={o.expectedCloseAt} /></>}</div>
                      {stageSelect(o)}
                    </article>))}
                </section>);
            })}
          </div>
        ) : data.opportunities.length === 0 ? <EmptyState title="No opportunities" body="Add one when a customer is considering buying something." /> : (
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt" style={{ minWidth: 760 }}><thead><tr><th>Opportunity</th><th>Customer</th><th>Value</th><th>Stage</th><th>Salesperson</th><th>Expected close</th><th>Source</th></tr></thead>
            <tbody>{data.opportunities.map((o) => (
              <tr key={o.id}><td data-primary><Link href={`/crm/pipeline/${o.id}`} style={{ fontWeight: 600 }}>{o.title}</Link></td><td data-label="Customer"><Link href={`/crm/contacts/${o.contact.id}`}>{who(o.contact)}</Link>{o.companyName && <div className="acq-faint" style={{ fontSize: 12.5 }}>{o.companyName}</div>}</td><td data-label="Value">{money(o.value, cur)}</td>
                <td data-label="Stage">{stageSelect(o)}{o.status !== 'open' && <> <Pill tone={o.status === 'won' ? 'acq-pill-green' : 'acq-pill-gray'}>{o.status === 'won' ? 'Won' : 'Lost'}</Pill></>}</td><td data-label="Salesperson">{name(o.assigneeId)}</td><td data-label="Expected close"><Ago date iso={o.expectedCloseAt} /></td><td data-label="Source">{sourceLabel(o.source)}</td></tr>))}</tbody></table></div>
        )}
      </Card>
    </>
  );
}

type Person = { id: string; name: string | null; email: string | null; phone: string | null };
function NewOpportunity({ pipe, contactId, done }: { pipe: Pipe; contactId: string; done: () => void }) {
  const [q, setQ] = useState(''), [picked, setPicked] = useState<{ id: string; label: string } | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [f, setF] = useState({ title: '', value: '', expectedCloseAt: '', stageId: '' });
  // Opened from a customer's record: they are already chosen.
  const preset = useApi<{ contact: Person }>(contactId ? `/api/crm-core/contacts/${contactId}` : null);
  useEffect(() => { const c = preset.data?.contact; if (c) setPicked({ id: c.id, label: c.name || c.email || c.phone || 'Customer' }); }, [preset.data]);
  const found = useApi<{ contacts: Person[] }>(q.trim().length > 1 && !picked ? `/api/crm-core/contacts?q=${encodeURIComponent(q)}&limit=5` : null);
  const save = async () => {
    setBusy(true);
    const r = await api('/api/crm-core/opportunities', { method: 'POST', body: { contactId: picked!.id, pipelineId: pipe.id, title: f.title, value: f.value, stageId: f.stageId || undefined, expectedCloseAt: f.expectedCloseAt ? `${f.expectedCloseAt}T12:00:00Z` : null } });
    setBusy(false);
    if (r.ok) done(); else setErr(r.error);
  };
  return (
    <Card title={`New opportunity in ${pipe.name}`}>
      <Err msg={err} />
      {!picked ? <>
        <input className="acq-input" aria-label="Find customer" placeholder="Which customer? Type a name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', maxWidth: 420 }} />
        {q.trim().length > 1 && found.data && <ul className="crm-list">{found.data.contacts.length === 0 ? <li className="acq-sub" style={{ paddingTop: 8 }}>No customer matches. Add them under Contacts first.</li> : found.data.contacts.map((c) => { const label = c.name || c.email || c.phone || 'Unnamed'; return <li key={c.id} className="crm-row"><div className="grow">{label}</div><button type="button" className="acq-btn acq-btn-sm" onClick={() => setPicked({ id: c.id, label })}>Choose</button></li>; })}</ul>}
      </> : (
        <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <p style={{ fontSize: 14 }}>For <b>{picked.label}</b> <button type="button" className="acq-btn acq-btn-sm" onClick={() => setPicked(null)}>Change</button></p>
          <label>What are they considering?<input className="acq-input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label>Value ({pipe.currency})<input className="acq-input" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></label>
          <label>Expected close<input className="acq-input" type="date" value={f.expectedCloseAt} onChange={(e) => setF({ ...f, expectedCloseAt: e.target.value })} /></label>
          <label>Stage<select className="acq-input" value={f.stageId || pipe.stages.find((s) => s.kind === 'open')?.id || ''} onChange={(e) => setF({ ...f, stageId: e.target.value })}>{pipe.stages.filter((s) => s.kind !== 'lost').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <div><button type="submit" className="acq-btn acq-btn-primary" disabled={busy || !f.title.trim()}>Add opportunity</button></div>
        </form>
      )}
    </Card>
  );
}
