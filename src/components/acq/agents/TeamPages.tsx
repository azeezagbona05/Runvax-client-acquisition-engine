'use client';

/** The AI Workforce pages. All four read the same endpoint; the individual agent workspaces stay where they were. */
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { Card, EmptyState, Pill, Skeleton, fmtNum } from '../ui';
import { timeAgo } from '@/lib/acqOverview';
import type { Employee, Task, TaskState, Team } from '@/lib/agents/team';

const APP = '/client-acquisition';
const STATE: Record<TaskState, [string, string]> = { completed: ['Completed', 'acq-pill-green'], running: ['Running', 'acq-pill-blue'], failed: ['Needs attention', 'acq-pill-red'], approval: ['Waiting for you', 'acq-pill-amber'] };
const TONE: Record<Employee['status'], string> = { Working: 'acq-pill-green', Paused: 'acq-pill-amber', 'Being set up': 'acq-pill-purple', Idle: 'acq-pill-gray' };
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export const CreateEmployee = () => <Link href={`${APP}/agents/new`} className="acq-btn acq-btn-primary"><Plus size={15} /> Create AI Employee</Link>;

/** Loading and error states, the heading and the period picker shared by the pages. */
function Page({ title, body, period, action, children }: { title: string; body: string; period?: boolean; action?: ReactNode; children: (team: Team) => ReactNode }) {
  const [days, setDays] = useState(30);
  const [team, setTeam] = useState<Team | null>(null); const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    fetch(`/api/client-acquisition/agents/workforce?days=${days}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject())).then(setTeam).catch(() => setFailed(true));
  }, [days]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4, display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div><h1 className="acq-page-title">{title}</h1><p className="acq-sub" style={{ marginTop: 2, maxWidth: 720 }}>{body}</p></div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          {period && <select className="acq-input" style={{ width: 'auto' }} aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select>}
          {action}
        </div>
      </div>
      {failed ? <Card><EmptyState title="Couldn't load your workforce" action={<button type="button" className="acq-btn" onClick={load}>Try again</button>} /></Card> : !team ? <Skeleton h={160} /> : children(team)}
    </div>
  );
}

function Stat({ label, value, note, alert }: { label: string; value: number; note?: string; alert?: boolean }) {
  return (
    <div className="acq-card acq-card-pad">
      <p className="acq-sub" style={{ fontSize: 13 }}>{label}</p>
      <p style={{ fontSize: 26, fontWeight: 800, color: alert && value ? '#b91c1c' : '#0f172a' }}>{fmtNum(value)}</p>
      {note && <p className="acq-faint" style={{ fontSize: 12 }}>{note}</p>}
    </div>
  );
}

function TaskList({ tasks, names }: { tasks: Task[]; names: Map<string, string> }) {
  return (
    <div>
      {tasks.map((t) => {
        const [label, tone] = STATE[t.state];
        const row = (
          <>
            <span style={{ flex: 1, minWidth: 180 }}>
              <b style={{ display: 'block', fontSize: 14 }}>{t.title}</b>
              <span className="acq-sub" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{[names.get(t.employeeId), t.detail].filter(Boolean).join(' · ')}</span>
            </span>
            <Pill label={label} tone={tone} />
            <span className="acq-faint" style={{ fontSize: 12, width: 72, textAlign: 'right' }}>{timeAgo(t.at)}</span>
          </>
        );
        const style = { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' as const, padding: '10px 0', borderBottom: '1px solid var(--line)', color: 'inherit', textDecoration: 'none' };
        return t.href ? <Link key={t.id} href={t.href} style={style}>{row}</Link> : <div key={t.id} style={style}>{row}</div>;
      })}
    </div>
  );
}

const namesOf = (team: Team) => new Map(team.employees.map((e) => [e.id, e.name]));

export function WorkforceOverview() {
  return (
    <Page title="Workforce Overview" body="What your AI employees are doing for this workspace." period action={<CreateEmployee />}>{(team) => {
      const { totals: t, outcomes: o } = team;
      const open = team.tasks.filter((x) => x.state === 'failed' || x.state === 'approval');
      const recent = team.tasks.filter((x) => x.state === 'completed' || x.state === 'running').slice(0, 8);
      const plus = team.capped ? 'At least this many' : undefined;
      return (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Your AI employees" value={t.employees} note={`plus ${t.builtIn} campaign specialists`} />
            <Stat label="Active" value={t.active} />
            <Stat label="Tasks completed" value={t.completed} note={plus ?? `Last ${team.days} days`} />
            <Stat label="Running now" value={t.running} />
            <Stat label="Needs attention" value={t.attention} alert />
          </div>
          <Card title={`Results, last ${team.days} days`}>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" style={{ margin: 0 }}>
              {([['Leads captured', o.leads], ['Visitor conversations', o.conversations], ['Articles published', o.articles], ['Campaign replies', o.replies]] as const).map(([l, v]) => (
                <div key={l}><dt className="acq-sub" style={{ fontSize: 13 }}>{l}</dt><dd style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>{fmtNum(v)}</dd></div>
              ))}
            </dl>
          </Card>
          {open.length > 0 && <Card title="Needs you" right={<Link className="acq-link" href={`${APP}/agents/activity`}>See all</Link>}><TaskList tasks={open.slice(0, 5)} names={namesOf(team)} /></Card>}
          <Card title="Recent activity" right={<Link className="acq-link" href={`${APP}/agents/activity`}>See all</Link>}>
            {recent.length ? <TaskList tasks={recent} names={namesOf(team)} /> : <EmptyState title="No work yet" body="Create an AI employee or start a campaign. What they do will be listed here." />}
          </Card>
        </>
      );
    }}</Page>
  );
}

function Profile({ e }: { e: Employee }) {
  return (
    <Link href={e.href} className="acq-card acq-card-pad" style={{ display: 'grid', gap: 10, alignContent: 'start', color: 'inherit', textDecoration: 'none' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 15, overflowWrap: 'anywhere' }}>{e.name}</b><span className="acq-sub" style={{ fontSize: 13 }}>{e.role}</span></span>
        <Pill label={e.status} tone={TONE[e.status]} />
      </div>
      <ul className="acq-sub" style={{ margin: 0, paddingLeft: 18, listStyle: 'disc', fontSize: 13 }}>{e.responsibilities.slice(0, 4).map((r) => <li key={r}>{r}</li>)}{e.responsibilities.length > 4 && <li>and {e.responsibilities.length - 4} more</li>}</ul>
      <p style={{ fontSize: 13 }}><span className="acq-faint">Schedule: </span>{e.schedule}</p>
      <p style={{ fontSize: 13 }}><span className="acq-faint">Latest: </span>{e.last ? `${e.last.title}, ${timeAgo(e.last.at)}` : 'Nothing yet'}</p>
      <dl style={{ display: 'flex', gap: 18, flexWrap: 'wrap', margin: 0 }}>{e.performance.map((p) => <div key={p.label}><dt className="acq-faint" style={{ fontSize: 11.5 }}>{p.label} (30 days)</dt><dd style={{ margin: 0, fontWeight: 700 }}>{fmtNum(p.value)}</dd></div>)}</dl>
    </Link>
  );
}

export function MyEmployees() {
  return (
    <Page title="My AI Employees" body="Choose an employee to open their workspace." action={<CreateEmployee />}>{(team) => {
      const mine = team.employees.filter((e) => e.kind !== 'campaign'); const builtIn = team.employees.filter((e) => e.kind === 'campaign');
      const grid = 'grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3';
      return (
        <>
          {mine.length ? <div className={grid}>{mine.map((e) => <Profile key={e.id} e={e} />)}</div>
            : <Card><EmptyState title="You have not created an AI employee yet" body="Describe the job in plain English. You review the setup before anything is switched on." action={<CreateEmployee />} /></Card>}
          <h2 className="acq-title" style={{ marginTop: 8 }}>Campaign specialists</h2>
          <p className="acq-sub" style={{ marginTop: -8, fontSize: 13.5 }}>Built in. They work on the campaigns you create.</p>
          <div className={grid}>{builtIn.map((e) => <Profile key={e.id} e={e} />)}</div>
        </>
      );
    }}</Page>
  );
}

export function WorkSchedule() {
  return (
    <Page title="Work Schedule" body="What each employee does without being asked. To change something, open its settings.">{(team) => {
      const withWork = team.employees.filter((e) => team.duties.some((d) => d.employeeId === e.id));
      if (!withWork.length) return <Card><EmptyState title="Nothing is scheduled" body="Switch on an AI employee or start a campaign to see its schedule here." action={<CreateEmployee />} /></Card>;
      return (
        <>
          {withWork.map((e) => (
            <Card key={e.id} title={e.name}>
              {team.duties.filter((d) => d.employeeId === e.id).map((d) => (
                <Link key={d.id} href={d.href} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderBottom: '1px solid var(--line)', color: 'inherit', textDecoration: 'none' }}>
                  <span style={{ flex: 1, minWidth: 180 }}>
                    <b style={{ display: 'block', fontSize: 14 }}>{d.what}</b>
                    <span className="acq-sub" style={{ fontSize: 12.5 }}>{d.when}{d.next ? ` · next ${new Date(d.next) <= new Date() ? 'run due now' : `on or after ${day(d.next)}`}` : ''}</span>
                  </span>
                  <Pill label={d.on ? 'On' : 'Off'} tone={d.on ? 'acq-pill-green' : 'acq-pill-gray'} />
                </Link>
              ))}
            </Card>
          ))}
        </>
      );
    }}</Page>
  );
}

export function ActivityReports() {
  const [state, setState] = useState<TaskState | 'all'>('all'); const [who, setWho] = useState(''); const [shown, setShown] = useState(50);
  return (
    <Page title="Activity & Reports" body="Work your employees completed, are doing, could not finish, or are waiting on you for." period>{(team) => {
      const list = team.tasks.filter((t) => (state === 'all' || t.state === state) && (!who || t.employeeId === who));
      return (
        <>
          <Card title="By employee">
            <table className="acq-table acq-rt">
              <thead><tr><th>Employee</th><th>Completed</th><th>Running</th><th>Needs attention</th><th>Waiting for you</th></tr></thead>
              <tbody>{team.employees.filter((e) => team.tasks.some((t) => t.employeeId === e.id)).map((e) => {
                const n = (s: TaskState) => team.tasks.filter((t) => t.employeeId === e.id && t.state === s).length;
                return <tr key={e.id}><td data-primary><Link className="acq-link" href={e.href}>{e.name}</Link></td>{(['completed', 'running', 'failed', 'approval'] as const).map((s) => <td key={s} data-label={STATE[s][0]}>{fmtNum(n(s))}</td>)}</tr>;
              })}</tbody>
            </table>
            {!team.tasks.length && <EmptyState title="No work in this period" />}
          </Card>
          <Card title="Activity">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
              {(['all', 'completed', 'running', 'failed', 'approval'] as const).map((s) => <button key={s} type="button" className={`acq-chip${state === s ? ' on' : ''}`} aria-pressed={state === s} onClick={() => { setState(s); setShown(50); }}>{s === 'all' ? 'All' : STATE[s][0]}</button>)}
              <select className="acq-input" style={{ width: 'auto', marginLeft: 'auto' }} aria-label="Employee" value={who} onChange={(e) => { setWho(e.target.value); setShown(50); }}>
                <option value="">All employees</option>{team.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </div>
            {list.length ? <TaskList tasks={list.slice(0, shown)} names={namesOf(team)} /> : <EmptyState title="Nothing to show" />}
            {list.length > shown && <button type="button" className="acq-btn" style={{ marginTop: 10 }} onClick={() => setShown(shown + 50)}>Show more</button>}
          </Card>
        </>
      );
    }}</Page>
  );
}
