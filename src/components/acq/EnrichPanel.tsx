'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, MailCheck, MailSearch, UserSearch } from 'lucide-react';
import { SKIP_TEXT, type EnrichKind, type SkipReason } from '@/lib/prospecting/enrichPlan';

type Estimate = { kind: EnrichKind; willProcess: number; overCap: number; skipped: Partial<Record<SkipReason, number>>; credits: number; paid?: boolean; minutes: number; basis: string };
type Job = { id: string; kind: EnrichKind; status: string; total: number; processed: number; pending: number; failed: number; found: number; notFound: number; verified: number; unverified: number; invalid: number; skipped: number; error: string | null; creditsUsed?: number | null };
const LABEL: Record<EnrichKind, string> = { find_email: 'Find missing emails', verify_email: 'Check unverified emails', apollo_email: 'Look up emails with Apollo' };
const base = (id: string) => `/api/client-acquisition/lead-lists/${id}/enrich`;

const summary = (j: Job) => j.kind === 'apollo_email'
  ? `${j.found} email${j.found === 1 ? '' : 's'} found, ${j.notFound} with none at Apollo${j.skipped ? `, ${j.skipped} skipped` : ''}${j.creditsUsed != null ? `. Apollo reports about ${j.creditsUsed} credit${j.creditsUsed === 1 ? '' : 's'} used` : ''}`
  : j.kind === 'find_email'
  ? `${j.found} found, ${j.notFound} published none${j.skipped ? `, ${j.skipped} skipped` : ''}`
  : `${j.verified} verified, ${j.unverified} still unconfirmed, ${j.invalid} invalid${j.skipped ? `, ${j.skipped} skipped` : ''}`;

/** Bulk operations on one saved list. Always shows what will happen and what it costs before anything starts; progress survives leaving the page. */
const ALL_KINDS: EnrichKind[] = ['find_email', 'verify_email', 'apollo_email'];

/** `kinds` limits which operations are offered (the Prospecting Agent offers only the Apollo lookup right after saving people). */
export default function EnrichPanel({ listId, canWrite, onChanged, kinds = ALL_KINDS, title = 'Enrich this list' }: { listId: string; canWrite: boolean; onChanged: () => void; kinds?: EnrichKind[]; title?: string }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [est, setEst] = useState<Estimate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsKey, setNeedsKey] = useState(false);
  const running = useRef(false);
  const wasActive = useRef(false);

  const refresh = useCallback(async () => {
    const res = await fetch(base(listId)); if (!res.ok) return;
    const j = await res.json() as { jobs?: Job[] }; setJobs(j.jobs ?? []);
  }, [listId]);
  useEffect(() => { setEst(null); setError(''); void refresh(); }, [refresh]);

  const active = jobs.find((j) => j.status === 'queued' || j.status === 'running');
  useEffect(() => {
    if (!active) { if (wasActive.current) { wasActive.current = false; onChanged(); } return; }
    wasActive.current = true;
    if (!canWrite) { const t = setInterval(() => void refresh(), 5000); return () => clearInterval(t); }
    let stop = false;
    const loop = async () => {
      if (running.current) return; running.current = true;
      try { while (!stop) { const res = await fetch(`${base(listId)}/${active.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'run' }) }); if (!res.ok) break; await refresh(); await new Promise((r) => setTimeout(r, 2500)); const cur = await (await fetch(`${base(listId)}/${active.id}`)).json().catch(() => null) as Job | null; if (!cur || (cur.status !== 'queued' && cur.status !== 'running')) break; } }
      finally { running.current = false; void refresh(); }
    };
    void loop();
    return () => { stop = true; };
  }, [active?.id, canWrite]); // eslint-disable-line react-hooks/exhaustive-deps

  const preview = async (kind: EnrichKind) => {
    setBusy(true); setError(''); setNeedsKey(false); setEst(null);
    try {
      const res = await fetch(base(listId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, dryRun: true }) });
      const j = await res.json().catch(() => ({})) as { estimate?: Estimate; error?: string; hasKey?: boolean };
      if (!res.ok || !j.estimate) setError(j.error ?? 'Could not check this list.'); else { setEst(j.estimate); if (j.hasKey === false) setNeedsKey(true); }
    } finally { setBusy(false); }
  };
  const start = async () => {
    if (!est) return; setBusy(true); setError('');
    try {
      const res = await fetch(base(listId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: est.kind, ...(est.paid ? { confirmCredits: est.credits } : {}) }) });
      const j = await res.json().catch(() => ({})) as { error?: string; needsKey?: boolean };
      if (!res.ok) { setError(j.error ?? 'Could not start it.'); setNeedsKey(!!j.needsKey); } else { setEst(null); await refresh(); }
    } finally { setBusy(false); }
  };
  const act = async (id: string, action: 'cancel' | 'retry') => {
    const res = await fetch(`${base(listId)}/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    if (!res.ok) setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That did not work.');
    await refresh();
  };

  const skippedText = est ? Object.entries(est.skipped).map(([r, n]) => `${n} ${SKIP_TEXT[r as SkipReason]}`).join('; ') : '';
  return (
    <div style={{ border: '1px solid #ede9fe', background: '#faf8ff', borderRadius: 10, padding: 12, margin: '0 0 12px' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <b style={{ fontSize: 13 }}>{title}</b>
        {canWrite && <>
          {kinds.includes('find_email') && <button type="button" className="acq-btn acq-btn-sm" disabled={busy} onClick={() => void preview('find_email')}><MailSearch size={14} /> {LABEL.find_email}</button>}
          {kinds.includes('verify_email') && <button type="button" className="acq-btn acq-btn-sm" disabled={busy} onClick={() => void preview('verify_email')}><MailCheck size={14} /> {LABEL.verify_email}</button>}
          {kinds.includes('apollo_email') && <button type="button" className="acq-btn acq-btn-sm" disabled={busy} onClick={() => void preview('apollo_email')}><UserSearch size={14} /> {LABEL.apollo_email}</button>}
        </>}
        <span className="acq-faint" style={{ fontSize: 12 }}>Finding and checking are separate steps. Nothing is sent to anyone.</span>
      </div>
      {error && <p role="alert" className="acq-warn" style={{ marginTop: 8 }}>{error}{needsKey && <> <Link href="/client-acquisition/integrations" style={{ textDecoration: 'underline' }}>Open Integrations</Link>.</>}</p>}
      {est && (
        <div role="region" aria-label="Estimate" style={{ marginTop: 10, background: '#fff', border: '1px solid #e9d5ff', borderRadius: 8, padding: 10, fontSize: 13 }}>
          <b>{LABEL[est.kind]}: {est.willProcess.toLocaleString('en-US')} record{est.willProcess === 1 ? '' : 's'}</b>
          <div className="acq-muted" style={{ marginTop: 4 }}>About {est.minutes} minute{est.minutes === 1 ? '' : 's'}. {est.paid ? <>Uses <b>up to {est.credits.toLocaleString('en-US')} credit{est.credits === 1 ? '' : 's'}</b> on your own Apollo account.</> : <>Credits used: <b>{est.credits}</b>.</>} {est.basis}</div>
          {est.paid && needsKey && <div className="acq-warn" style={{ marginTop: 4 }}>No Apollo key is connected yet, so this cannot start. <Link href="/client-acquisition/integrations" style={{ textDecoration: 'underline' }}>Open Integrations</Link>.</div>}
          {skippedText && <div className="acq-faint" style={{ marginTop: 4 }}>Left alone: {skippedText}.</div>}
          {est.overCap > 0 && <div className="acq-warn" style={{ marginTop: 4 }}>{est.overCap.toLocaleString('en-US')} more are over the limit for one job; run it again afterwards for those.</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" className="acq-btn acq-btn-primary acq-btn-sm" disabled={busy || est.willProcess === 0 || (!!est.paid && needsKey)} onClick={() => void start()}>{busy ? <Loader2 size={14} className="animate-spin" /> : null} {est.paid ? `Start, up to ${est.credits.toLocaleString('en-US')} credit${est.credits === 1 ? '' : 's'}` : 'Start'}</button>
            <button type="button" className="acq-btn acq-btn-sm" onClick={() => setEst(null)}>Cancel</button>
          </div>
        </div>
      )}
      {jobs.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'grid', gap: 8 }}>
          {jobs.slice(0, 3).map((j) => {
            const open = j.status === 'queued' || j.status === 'running';
            const pct = j.total ? Math.round(((j.processed + j.failed) / j.total) * 100) : 0;
            return (
              <li key={j.id} style={{ fontSize: 13 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <b>{LABEL[j.kind]}</b>
                  <span className="acq-pill">{open ? (j.status === 'running' ? 'Running' : 'Queued') : j.status === 'canceled' ? 'Canceled' : 'Finished'}</span>
                  <span className="acq-muted">{j.processed + j.failed} of {j.total}</span>
                  {open && canWrite && <button type="button" className="acq-btn acq-btn-sm" onClick={() => void act(j.id, 'cancel')}>Cancel</button>}
                  {!open && j.failed > 0 && canWrite && <button type="button" className="acq-btn acq-btn-sm" onClick={() => void act(j.id, 'retry')}>Retry {j.failed} that failed</button>}
                  {!open && j.failed > 0 && canWrite && j.kind === 'apollo_email' && <span className="acq-faint" style={{ fontSize: 12 }}>If Apollo already handled a failed one, retrying can use a credit again.</span>}
                </div>
                {open && <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progress" style={{ height: 6, background: '#ede9fe', borderRadius: 999, overflow: 'hidden', margin: '6px 0' }}><div style={{ width: `${pct}%`, height: '100%', background: '#9333ea' }} /></div>}
                <div className="acq-muted">{summary(j)}{j.failed ? `, ${j.failed} failed` : ''}{j.error && !open ? ` — ${j.error}` : ''}</div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
