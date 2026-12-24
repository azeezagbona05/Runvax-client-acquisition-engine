'use client';

import { useEffect, useState } from 'react';
import { Card, EmptyState, Pill, Skeleton } from '../ui';
import { Field, Msg, api, dayOf, useAction, useApi, useCan, when } from './shared';

interface Opp { id: string; topic: string; keyword: string; intent: string; rationale: string; source: string; status: string; postId: string | null; hasBrief: boolean; createdAt: string; queued: boolean }
interface Job { id: string; type: string; status: string; attempts: number; error: string | null; note: string | null; createdAt: string; updatedAt: string }
const OPP_STATUS: Record<string, string> = { new: 'Ready to write', briefed: 'Planned', writing: 'Being written', queued: 'Being written', written: 'Written', failed: 'Failed' };
const JOB_TYPE: Record<string, string> = { discover: 'Finding topics', generate: 'Writing an article', seo_audit: 'Website check', keywords: 'Finding keywords' };
const JOB_TONE: Record<string, string> = { done: 'acq-pill-green', failed: 'acq-pill-red', running: 'acq-pill-purple', queued: 'acq-pill-gray' };
const base = '/api/client-acquisition/content';
const MAX_BATCH = 10; // the server enforces the same limit
const writable = (o: Opp) => !o.queued && ['new', 'briefed'].includes(o.status);

export default function TopicsTab() {
  const opps = useApi<{ opportunities: Opp[] }>(`${base}/opportunities`); const jobs = useApi<{ jobs: Job[] }>(`${base}/jobs`);
  const can = useCan(); const act = useAction(); const [topic, setTopic] = useState(''); const [keyword, setKeyword] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const free = (opps.data?.opportunities ?? []).filter(writable).map((o) => o.id);
  const chosen = picked.filter((id) => free.includes(id));
  const allPicked = !!free.length && chosen.length === Math.min(free.length, MAX_BATCH);
  const refresh = () => { void opps.reload(); void jobs.reload(); };
  const active = (jobs.data?.jobs ?? []).some((j) => j.status === 'queued' || j.status === 'running');
  useEffect(() => { if (!active) return; const t = setInterval(refresh, 6000); return () => clearInterval(t); }); // eslint-disable-line react-hooks/exhaustive-deps
  const add = () => act.run('add', async () => { await api(`${base}/opportunities`, 'POST', { topic, keyword: keyword || undefined }); setTopic(''); setKeyword(''); refresh(); return 'Topic added.'; });
  const find = () => act.run('find', async () => { const r = await api<{ alreadyQueued: boolean }>(`${base}/opportunities/discover`, 'POST'); refresh(); return r.alreadyQueued ? 'The agent is already looking for topics.' : 'The agent is looking for topics. This usually takes a minute.'; });
  const write = (o: Opp) => act.run(o.id, async () => { await api(`${base}/opportunities/${o.id}/write`, 'POST'); refresh(); return 'The agent is writing it. The draft will appear under Articles for you to review.'; });
  const writeMany = () => act.run('many', async () => { const r = await api<{ queued: number }>(`${base}/opportunities/write`, 'POST', { ids: chosen }); setPicked([]); refresh(); return `${r.queued} ${r.queued === 1 ? 'topic is' : 'topics are'} queued. They are written in the background, one after another, so you can leave this page.`; });
  const drop = (o: Opp) => act.run(o.id, async () => { await api(`${base}/opportunities/${o.id}`, 'PATCH', { dismiss: true }); refresh(); });
  const runNow = () => act.run('run', async () => { const r = await api<{ ran: number }>(`${base}/jobs/run`, 'POST'); refresh(); return r.ran ? `Ran ${r.ran} waiting ${r.ran === 1 ? 'job' : 'jobs'}.` : 'Nothing was waiting.'; });
  const retry = (j: Job) => act.run(j.id, async () => { await api(`${base}/jobs/${j.id}/retry`, 'POST'); refresh(); return 'Queued again.'; });
  return (
    <div className="acq-stack">
      <Msg error={act.error} ok={act.ok} onClose={act.clear} />
      <Card title="Topics" right={can('content.edit') && <button type="button" className="acq-btn acq-btn-primary acq-btn-sm" disabled={!!act.busy} onClick={() => void find()}>{act.busy === 'find' ? 'Asking…' : 'Find topics'}</button>}>
        <p className="acq-sub" style={{ fontSize: 13.5, marginBottom: 12 }}>Ideas for articles, drawn from your website and the topics you gave the agent. The agent only writes a topic when you ask, or when your publishing mode lets it, and never more than a few drafts at a time.</p>
        {can('content.edit') && (
          <form style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }} onSubmit={(e) => { e.preventDefault(); void add(); }}>
            <div style={{ flex: '2 1 280px' }}><Field id="tp-topic" label="Add your own topic"><input id="tp-topic" className="acq-input" maxLength={190} placeholder="e.g. How to care for a new dental implant" value={topic} onChange={(e) => setTopic(e.target.value)} /></Field></div>
            <div style={{ flex: '1 1 180px' }}><Field id="tp-kw" label="Main keyword (optional)"><input id="tp-kw" className="acq-input" maxLength={100} value={keyword} onChange={(e) => setKeyword(e.target.value)} /></Field></div>
            <button type="submit" className="acq-btn" disabled={!!act.busy || topic.trim().length < 8}>Add topic</button>
          </form>)}
        {opps.error ? <EmptyState title="Couldn’t load topics" body={opps.error} /> : !opps.data ? <Skeleton h={100} />
          : !opps.data.opportunities.length ? <EmptyState title="No topics yet" body="Choose Find topics, or add your own above." />
          : <div style={{ display: 'grid' }}>
          {can('content.edit') && !!free.length && (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', paddingBottom: 10 }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}><input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? [] : free.slice(0, MAX_BATCH))} />{free.length > MAX_BATCH ? `Select ${MAX_BATCH} topics` : 'Select all'}</label>
              <button type="button" className="acq-btn acq-btn-sm acq-btn-primary" disabled={!!act.busy || !chosen.length} onClick={() => void writeMany()}>{act.busy === 'many' ? 'Queuing…' : `Write selected (${chosen.length})`}</button>
              <span className="acq-faint" style={{ fontSize: 12.5 }}>Up to {MAX_BATCH} at a time.</span>
            </div>)}
          {opps.data.opportunities.map((o) => (
            <div key={o.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--line)' }}>
              {can('content.edit') && writable(o) && <input type="checkbox" aria-label={`Select ${o.topic}`} checked={chosen.includes(o.id)} disabled={!chosen.includes(o.id) && chosen.length >= MAX_BATCH} onChange={(e) => setPicked(e.target.checked ? [...chosen, o.id] : chosen.filter((id) => id !== o.id))} />}
              <div style={{ flex: '1 1 320px', minWidth: 0 }}><b style={{ fontSize: 14 }}>{o.topic}</b><div className="acq-faint" style={{ fontSize: 12.5 }}>{o.keyword && <>Keyword: {o.keyword} · </>}{o.intent} · {o.source === 'ai' ? 'Suggested by the agent' : o.source === 'rules' ? 'From your topic list' : 'Added by your team'}</div><div className="acq-sub" style={{ fontSize: 12.5 }}>{o.rationale}</div></div>
              <Pill label={o.queued ? 'Queued for writing' : OPP_STATUS[o.status] ?? o.status} tone={o.queued ? 'acq-pill-purple' : o.status === 'failed' ? 'acq-pill-red' : o.status === 'written' ? 'acq-pill-green' : o.status === 'writing' ? 'acq-pill-purple' : 'acq-pill-gray'} />
              {can('content.edit') && writable(o) && <><button type="button" className="acq-btn acq-btn-sm acq-btn-primary" disabled={!!act.busy} onClick={() => void write(o)}>{act.busy === o.id ? 'Queuing…' : 'Write it'}</button><button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void drop(o)}>Not interested</button></>}
            </div>))}
          </div>}
      </Card>
      <Card title="Background work" right={can('content.edit') && <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void runNow()}>{act.busy === 'run' ? 'Running…' : 'Run waiting jobs now'}</button>}>
        <p className="acq-sub" style={{ fontSize: 13.5, marginBottom: 8 }}>Writing, topic research and website checks run in the background. A failed job is tried up to three times, then waits for you.</p>
        {jobs.error ? <EmptyState title="Couldn’t load the job list" body={jobs.error} /> : !jobs.data ? <Skeleton h={60} />
          : !jobs.data.jobs.length ? <p className="acq-faint" style={{ fontSize: 13 }}>Nothing has run yet.</p>
          : <table className="acq-table"><thead><tr><th>Job</th><th>Status</th><th>When</th><th>Details</th><th /></tr></thead><tbody>{jobs.data.jobs.map((j) => (
            <tr key={j.id}><td>{JOB_TYPE[j.type] ?? j.type}</td><td><Pill label={j.status === 'queued' ? 'Waiting' : j.status === 'running' ? 'Running' : j.status === 'done' ? 'Done' : 'Failed'} tone={JOB_TONE[j.status]} /></td><td className="acq-faint" style={{ fontSize: 12.5 }}>{dayOf(j.createdAt)} {when(j.updatedAt).split(', ').pop()}</td><td style={{ fontSize: 12.5 }}>{j.error || j.note || ''}</td>
              <td>{can('content.edit') && j.status === 'failed' && <button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void retry(j)}>Try again</button>}</td></tr>))}</tbody></table>}
      </Card>
    </div>
  );
}
