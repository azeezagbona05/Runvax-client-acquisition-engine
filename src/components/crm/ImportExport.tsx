'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useOrg } from '@/context/OrgContext';
import { api } from './api';
import { Err } from './parts';

interface Problem { row: number; reason: string }
interface Preview { total: number; created: number; matched: number; invalid: Problem[]; warnings: Problem[]; columns: { header: string; target: string; sample: string }[]; targets: { id: string; label: string }[]; needs?: string }
interface Job { id: string; status: string; total: number; done: number; created: number; matched: number; newLeads: number; problemCount: number; problems: Problem[] | null; error: string | null; asLeads: boolean }

const Problems = ({ rows, total }: { rows: Problem[]; total: number }) => (rows.length === 0 ? null : (
  <details style={{ marginTop: 8 }}>
    <summary style={{ cursor: 'pointer', fontSize: 13.5, fontWeight: 600 }}>{total} thing{total === 1 ? '' : 's'} to know about</summary>
    <ul style={{ maxHeight: 200, overflowY: 'auto', margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>{rows.map((p, i) => <li key={i}>Row {p.row}: {p.reason}</li>)}</ul>
    {total > rows.length && <p className="acq-faint" style={{ fontSize: 12.5 }}>Showing the first {rows.length}.</p>}
  </details>
));

/** Import (match the columns, see what will happen, confirm, watch it go in) and export of what the list is showing. */
export default function ImportExport({ entity, filters = {}, onDone }: { entity: 'leads' | 'contacts'; filters?: Record<string, string>; onDone: () => void }) {
  const { active } = useOrg();
  const manager = !!active && ['owner', 'admin', 'manager'].includes(active.role);
  const file = useRef<HTMLInputElement>(null), asked = useRef(0), done = useRef(onDone);
  done.current = onDone;
  const [csv, setCsv] = useState(''), [preview, setPreview] = useState<Preview | null>(null), [job, setJob] = useState<Job | null>(null);
  const [follow, setFollow] = useState(false), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const asLeads = entity === 'leads';

  // A file still being brought in is picked up again when the page is reopened.
  useEffect(() => {
    if (!manager) return;
    let live = true;
    void api<{ job: Job | null }>('/api/crm-core/import').then((r) => { if (live && r.ok && r.j.job?.status === 'running') setJob(r.j.job); });
    return () => { live = false; };
  }, [manager, active?.id]);

  // Ask for the next rows until it ends. The server does the work, so closing the page only slows it down.
  const running = job?.status === 'running' ? job.id : null;
  useEffect(() => {
    if (!running) return;
    let live = true, misses = 0;
    const go = async () => {
      while (live) {
        const r = await api<{ job: Job }>(`/api/crm-core/import/${running}`, { method: 'POST', body: { action: 'continue' } });
        if (!live) return;
        if (r.ok) { misses = 0; setErr(''); setJob(r.j.job); if (r.j.job.status !== 'running') { done.current(); return; } }
        else if (++misses > 4) { setErr(`${r.error} The import carries on by itself; look again in a while.`); return; }
        await new Promise((ok) => setTimeout(ok, r.ok ? 300 : 3000));
      }
    };
    void go();
    return () => { live = false; };
  }, [running]);

  const look = useCallback(async (text: string, mapping?: string[]) => {
    const n = ++asked.current; setBusy(true);
    const r = await api<Preview>('/api/crm-core/import', { method: 'POST', body: { csv: text, mapping, asLeads } });
    if (n !== asked.current) return; // an older answer
    setBusy(false);
    if (r.ok) { setErr(''); setPreview(r.j); } else setErr(r.error);
  }, [asLeads]);
  const pick = async (f: File | undefined) => { if (!f) return; setErr(''); setJob(null); setPreview(null); setFollow(false); const text = await f.text(); setCsv(text); await look(text); };
  const match = (i: number, target: string) => {
    const columns = preview!.columns.map((c, j) => (j === i ? { ...c, target } : target && c.target === target ? { ...c, target: '' } : c));
    setPreview({ ...preview!, columns }); void look(csv, columns.map((c) => c.target));
  };
  const start = async () => {
    setBusy(true);
    const r = await api<{ job: Job }>('/api/crm-core/import', { method: 'POST', body: { csv, start: true, asLeads, startFollowUps: follow, mapping: preview!.columns.map((c) => c.target) } });
    setBusy(false);
    if (r.ok) { setErr(''); setPreview(null); setCsv(''); setJob(r.j.job); } else setErr(r.error);
  };
  const stop = async () => { if (!job || !confirm('Stop here? People already brought in stay.')) return; const r = await api<{ job: Job }>(`/api/crm-core/import/${job.id}`, { method: 'POST', body: { action: 'cancel' } }); if (r.ok) { setJob(r.j.job); onDone(); } else setErr(r.error); };

  if (!manager) return null; // both need a manager
  const used = Object.entries(filters).filter(([, v]) => v), left = preview?.columns.filter((c) => !c.target) ?? [];
  const notes = preview ? [...preview.invalid, ...preview.warnings].sort((a, b) => a.row - b.row) : [];
  return (
    <div style={{ display: 'contents' }}>{/* the buttons sit in the page's own row; the panel takes a full row under it */}
      <input ref={file} type="file" accept=".csv,.txt,.tsv,text/csv" hidden data-testid="crm-import-file" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
      <button type="button" className="acq-btn" disabled={!!running} onClick={() => file.current?.click()}>Import CSV</button>
      <a className="acq-btn" title="Downloads the list as you have it filtered now" href={`/api/crm-core/export?${new URLSearchParams([['entity', entity], ...used]).toString()}`}>Export CSV</a>
      {(preview || err || job) && (
        <div style={{ flexBasis: '100%', order: 1, marginTop: 6 }}>
          <Err msg={err} />
          {job && (
            <div className="acq-card acq-card-pad" role="status" style={{ maxWidth: 620 }}>
              <b>{job.status === 'running' ? `Importing… ${job.done} of ${job.total}` : job.status === 'done' ? 'Import finished' : job.status === 'cancelled' ? `Stopped after ${job.done} of ${job.total}` : 'The import stopped'}</b>
              {job.status === 'running' && <progress value={job.done} max={job.total || 1} aria-label="Import progress" style={{ display: 'block', width: '100%', margin: '8px 0' }} />}
              <p className="acq-sub" style={{ margin: '6px 0' }}>{job.created} new · {job.matched} already in your CRM (not duplicated){job.asLeads ? ` · ${job.newLeads} new enquiries` : ''}</p>
              {job.status === 'running' && <p className="acq-faint" style={{ fontSize: 12.5 }}>You can leave this page. It finishes by itself, more slowly.</p>}
              {job.error && <p style={{ fontSize: 13 }}>{job.error}</p>}
              <Problems rows={job.problems ?? []} total={job.problemCount} />
              <div style={{ marginTop: 10 }}>{job.status === 'running' ? <button type="button" className="acq-btn" onClick={() => void stop()}>Stop</button> : <button type="button" className="acq-btn" onClick={() => setJob(null)}>Close</button>}</div>
            </div>
          )}
          {preview && (
            <div className="acq-card acq-card-pad" style={{ maxWidth: 620 }}>
              <b>{preview.needs ? 'Match the columns' : `Ready to import ${preview.total} rows`}</b>
              {preview.needs ? <p style={{ margin: '6px 0', fontSize: 13.5 }}>{preview.needs} Choose which column holds it.</p>
                : <p className="acq-sub" style={{ margin: '6px 0' }}>{preview.created} new · {preview.matched} already in your CRM (not duplicated) · {preview.invalid.length} skipped</p>}
              <div className="crm-map" role="group" aria-label="Match the columns">
                {preview.columns.map((c, i) => (
                  <label key={i}><span><b>{c.header}</b>{c.sample && <span className="acq-faint"> e.g. {c.sample}</span>}</span>
                    <select className="acq-input" value={c.target} onChange={(e) => match(i, e.target.value)}><option value="">Leave out</option>{preview.targets.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>))}
              </div>
              {left.length > 0 && <p style={{ fontSize: 13, marginTop: 8 }}>Not imported: {left.map((c) => c.header).join(', ')}. To keep one, match it above, or add a custom field for it first.</p>}
              <Problems rows={notes.slice(0, 200)} total={notes.length} />
              {asLeads && <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5, marginTop: 8 }}><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> <span>Also start my new-lead follow-ups for these people. Leave this off for old contacts.</span></label>}
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button type="button" className="acq-btn acq-btn-primary" disabled={busy || !!preview.needs || preview.created + preview.matched === 0} onClick={() => void start()}>Import</button>
                <button type="button" className="acq-btn" onClick={() => { asked.current++; setBusy(false); setPreview(null); setErr(''); }}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
