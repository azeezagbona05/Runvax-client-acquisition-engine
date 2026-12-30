'use client';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, useApi, useMembers } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { AddTask, TaskRows, type Task } from '@/components/crm/TaskList';
import Scheduled from '@/components/crm/Scheduled';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import SavedFilters from '@/components/crm/SavedFilters';
import { FilterBar } from '@/components/crm/Responsive';

const VIEWS = [['due', 'Due today'], ['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['done', 'Completed']] as const;
type View = (typeof VIEWS)[number][0];

function Tasks() {
  const sp = useSearchParams();
  const [view, setView] = useState<View>((VIEWS.find(([v]) => v === sp.get('view'))?.[0]) ?? 'due');
  const [scheduled, setScheduled] = useState(sp.get('view') === 'scheduled'), [priority, setPriority] = useState(''), [q, setQ] = useState('');
  const [assignee, setAssignee] = useState(''), [err, setErr] = useState(''), [adding, setAdding] = useState(false);
  const { members, name } = useMembers();
  const { data, error, reload } = useApi<{ view: View; tasks: Task[]; counts: Record<View, number> }>(`/api/crm-core/tasks?view=${view}&assignee=${assignee}&priority=${priority}&q=${encodeURIComponent(q)}`);
  const apply = (f: Record<string, string>) => { setQ(f.q ?? ''); setView((VIEWS.find(([v]) => v === f.view)?.[0]) ?? 'due'); setAssignee(f.assignee ?? ''); setPriority(f.priority ?? ''); };
  return (
    <>
      <Title title="Tasks & follow-ups" sub="What you promised to do for your customers, and when." right={<button className="acq-btn acq-btn-primary" onClick={() => setAdding((v) => !v)}>New task</button>} />
      {adding && <NewTask members={members} name={name} done={() => { setAdding(false); reload(); }} />}
      <Card>
        <div className="crm-bar">
          <div className="crm-seg" role="group" aria-label="Which tasks">{VIEWS.map(([v, l]) => <button key={v} type="button" className={`acq-btn acq-btn-sm${!scheduled && view === v ? ' acq-btn-primary' : ''}`} aria-pressed={!scheduled && view === v} onClick={() => { setView(v); setScheduled(false); }}>{l}{data ? ` (${data.counts[v]})` : ''}</button>)}<button type="button" className={`acq-btn acq-btn-sm${scheduled ? ' acq-btn-primary' : ''}`} aria-pressed={scheduled} onClick={() => setScheduled(true)}>Scheduled follow-ups</button></div>
        </div>
        {!scheduled && (
          <FilterBar active={[assignee, priority].filter(Boolean).length} search={<input className="acq-input" aria-label="Search tasks" placeholder="Search tasks or customer" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 180 }} />}>
          <select className="acq-input" aria-label="Owner" value={assignee} onChange={(e) => setAssignee(e.target.value)} style={{ width: 'auto' }}><option value="">Everyone</option><option value="me">Mine</option><option value="none">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>
            <select className="acq-input" aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} style={{ width: 'auto' }}><option value="">Any priority</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select>
          </FilterBar>
        )}
        {!scheduled && <SavedFilters entity="tasks" query={{ q, view, assignee, priority }} plain={{ view: 'due' }} apply={apply} />}
        {scheduled ? <Scheduled name={name} /> : <>
        <Err msg={error || err} />
        {!data && !error ? <Skeleton h={100} /> : data && data.tasks.length === 0 ? <EmptyState title={view === 'overdue' ? 'Nothing is overdue' : view === 'done' ? 'No completed tasks yet' : 'No tasks here'} body="Add a task here or from a customer's profile." />
          : data && <TaskRows tasks={data.tasks} name={name} onChange={reload} onError={setErr} />}
        </>}
      </Card>
    </>
  );
}

/** A task always belongs to a customer: find them first. */
function NewTask({ members, name, done }: { members: { userId: string }[]; name: (id: string) => string; done: () => void }) {
  const [q, setQ] = useState(''), [picked, setPicked] = useState<{ id: string; label: string } | null>(null);
  const { data } = useApi<{ contacts: { id: string; name: string | null; email: string | null; phone: string | null }[] }>(q.trim().length > 1 && !picked ? `/api/crm-core/contacts?q=${encodeURIComponent(q)}&limit=5` : null);
  return (
    <Card title="New task">
      {picked ? (<>
        <p style={{ fontSize: 14, marginBottom: 8 }}>For <b>{picked.label}</b> <button type="button" className="acq-btn acq-btn-sm" onClick={() => setPicked(null)}>Change</button></p>
        <AddTask contactId={picked.id} members={members} name={name} done={done} />
      </>) : (<>
        <input className="acq-input" aria-label="Find customer" placeholder="Which customer? Type a name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', maxWidth: 420 }} />
        {q.trim().length > 1 && data && <ul className="crm-list">{data.contacts.length === 0 ? <li className="acq-sub" style={{ paddingTop: 8 }}>No customer matches.</li> : data.contacts.map((c) => { const label = c.name || c.email || c.phone || 'Unnamed'; return <li key={c.id} className="crm-row"><div className="grow">{label}</div><button type="button" className="acq-btn acq-btn-sm" onClick={() => setPicked({ id: c.id, label })}>Choose</button></li>; })}</ul>}
      </>)}
    </Card>
  );
}

export default function Page() { return <Suspense fallback={<Skeleton h={120} />}><Tasks /></Suspense>; }
