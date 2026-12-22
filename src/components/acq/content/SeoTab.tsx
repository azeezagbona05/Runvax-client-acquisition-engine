'use client';

import { useEffect, useState } from 'react';
import { Card, EmptyState, Pill, Skeleton } from '../ui';
import { Msg, api, useAction, useApi, useCan, when } from './shared';

interface Audit { id: string; siteUrl: string; status: string; stage: string; pagesFound: number; pagesChecked: number; pagesFailed: number; score: number | null; error: string | null; startedAt: string; finishedAt: string | null; summary: { linkOpportunities?: Array<{ from: string; to: string; reason: string }> } | null }
interface Issue { id: string; code: string; severity: 'high' | 'medium' | 'low'; url: string | null; detail: string; fix: string; lastSeenAt: string }
interface Data { audit: Audit | null; openIssues: Record<string, number>; issues: Issue[]; cannotSee: string[] }
const SEV: Record<string, { label: string; tone: string }> = { high: { label: 'Fix first', tone: 'acq-pill-red' }, medium: { label: 'Should fix', tone: 'acq-pill-amber' }, low: { label: 'Nice to fix', tone: 'acq-pill-gray' } };
const base = '/api/client-acquisition/content/seo';
const STAGE: Record<string, string> = { discover: 'finding pages', pages: 'reading pages', links: 'checking links', finalize: 'finishing up' };

export default function SeoTab() {
  const { data, error, reload } = useApi<Data>(base); const can = useCan(); const act = useAction(); const [sev, setSev] = useState('');
  const running = data?.audit?.status === 'running';
  useEffect(() => { if (!running) return; const t = setInterval(() => void reload(), 5000); return () => clearInterval(t); }, [running, reload]);
  const start = () => act.run('start', async () => { const r = await api<{ started: boolean }>(`${base}/audit`, 'POST'); await reload(); return r.started ? 'The check has started.' : 'A check ran recently, so its results are shown. You can run another in 15 minutes.'; });
  const dismiss = (i: Issue, dismissed: boolean) => act.run(i.id, async () => { await api(`${base}/issues/${i.id}`, 'PATCH', { dismissed }); await reload(); });
  if (error) return <Card><EmptyState title="Couldn’t load the website check" body={error} action={<button type="button" className="acq-btn" onClick={() => void reload()}>Try again</button>} /></Card>;
  if (!data) return <Skeleton h={200} />;
  const a = data.audit; const issues = data.issues.filter((i) => !sev || i.severity === sev);
  return (
    <div className="acq-stack">
      <Msg error={act.error} ok={act.ok} onClose={act.clear} />
      <Card title="Website check" right={can('content.edit') && <button type="button" className="acq-btn acq-btn-primary acq-btn-sm" disabled={!!act.busy || running} onClick={() => void start()}>{act.busy === 'start' ? 'Starting…' : running ? 'Checking…' : a ? 'Check again' : 'Check my website'}</button>}>
        {!a ? <EmptyState title="Your website has not been checked yet" body="RUNVAX reads your public pages the way a search engine does and lists what to fix, in plain words. It follows your robots.txt, goes slowly, and changes nothing on your site." />
          : a.status === 'running' ? <p className="acq-sub" style={{ fontSize: 14 }}>Checking {a.siteUrl}: {STAGE[a.stage] ?? a.stage}… {a.pagesChecked} of {a.pagesFound || '?'} pages read. This page updates by itself.</p>
          : a.status === 'failed' ? <div className="acq-warn">The check could not finish. {a.error}</div>
          : (
            <div style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap' }}>
              <div><div style={{ fontSize: 40, fontWeight: 800, color: '#7e22ce', lineHeight: 1 }}>{a.score ?? '–'}<span style={{ fontSize: 16, color: '#64748b' }}>/100</span></div><div className="acq-faint" style={{ fontSize: 12.5 }}>Site health</div></div>
              <div className="acq-sub" style={{ fontSize: 13.5 }}>{a.siteUrl}<br />{a.pagesChecked} pages read{a.pagesFailed ? `, ${a.pagesFailed} could not be read` : ''} · checked {when(a.finishedAt)}<br /><b>{data.openIssues.high ?? 0}</b> to fix first · <b>{data.openIssues.medium ?? 0}</b> should fix · <b>{data.openIssues.low ?? 0}</b> nice to fix</div>
            </div>)}
        <p className="acq-faint" style={{ fontSize: 12, marginTop: 12 }}>{data.cannotSee.join(' ')}</p>
      </Card>
      {a && (
        <Card title="What to fix" right={<div style={{ display: 'flex', gap: 6 }}>{['', 'high', 'medium', 'low'].map((s) => <button key={s} type="button" className={`acq-tab ${sev === s ? 'active' : ''}`} onClick={() => setSev(s)}>{s ? SEV[s].label : 'All'}</button>)}</div>}>
          {!issues.length ? <EmptyState title={data.issues.length ? 'Nothing at this level' : a.status === 'running' ? 'Waiting for the check' : 'No open problems found'} body={data.issues.length ? undefined : 'Nothing was found in what could be read. This is not a ranking guarantee.'} /> : (
            <div style={{ display: 'grid' }}>{issues.map((i) => (
              <div key={i.id} style={{ padding: '12px 0', borderTop: '1px solid var(--line)', display: 'grid', gap: 4 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Pill label={SEV[i.severity].label} tone={SEV[i.severity].tone} /><b style={{ fontSize: 14 }}>{i.detail}</b></div>
                {i.url && <a className="acq-link" style={{ fontSize: 12.5, wordBreak: 'break-all' }} href={i.url} target="_blank" rel="noreferrer">{i.url}</a>}
                <p className="acq-sub" style={{ fontSize: 13.5 }}><b>How to fix:</b> {i.fix}</p>
                {can('content.edit') && <div><button type="button" className="acq-btn acq-btn-sm" disabled={!!act.busy} onClick={() => void dismiss(i, true)}>Ignore this</button></div>}
              </div>))}</div>)}
        </Card>)}
      {a?.summary?.linkOpportunities?.length ? (
        <Card title="Pages that should link to each other">
          <p className="acq-sub" style={{ fontSize: 13, marginBottom: 8 }}>Internal links help visitors and search engines find your pages. These are suggestions based on shared topics.</p>
          {a.summary.linkOpportunities.slice(0, 10).map((o, n) => <p key={n} style={{ fontSize: 13.5, padding: '6px 0', borderTop: '1px solid var(--line)' }}>From <code>{o.from}</code> to <code>{o.to}</code><span className="acq-faint"> · {o.reason}</span></p>)}
        </Card>) : null}
      <DismissedIssues onRestore={async (id) => { await api(`${base}/issues/${id}`, 'PATCH', { dismissed: false }); await reload(); }} canEdit={can('content.edit')} version={data.issues.length} />
    </div>
  );
}

function DismissedIssues({ onRestore, canEdit, version }: { onRestore: (id: string) => Promise<void>; canEdit: boolean; version: number }) {
  const [open, setOpen] = useState(false); const { data, reload } = useApi<{ issues: Issue[] }>(`${base}/issues?status=dismissed`);
  useEffect(() => { void reload(); }, [version, reload]);
  if (!data?.issues.length) return null;
  return (
    <Card title={`Ignored (${data.issues.length})`} right={<button type="button" className="acq-btn acq-btn-sm" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button>}>
      {open && data.issues.map((i) => <div key={i.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--line)', fontSize: 13.5 }}><span style={{ flex: 1 }}>{i.detail}{i.url ? ` · ${i.url}` : ''}</span>{canEdit && <button type="button" className="acq-btn acq-btn-sm" onClick={() => void onRestore(i.id).then(() => reload())}>Show again</button>}</div>)}
    </Card>
  );
}
