'use client';
import { useRef, useState, type ReactNode } from 'react';
import { api, SOURCE_LABEL, STATUS_LABEL } from './api';

export const Err = ({ msg }: { msg: string }) => (msg ? <div role="alert" className="crm-err">{msg}</div> : null);
export const Title = ({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16 }}>
    <div><h1 className="acq-page-title">{title}</h1>{sub && <p className="acq-sub" style={{ marginTop: 4 }}>{sub}</p>}</div>{right}
  </div>
);
export const Pill = ({ children, tone = '' }: { children: ReactNode; tone?: string }) => <span className={`acq-pill ${tone}`}>{children}</span>;
export const statusTone = (s: string) => (s === 'converted' || s === 'customer' ? 'acq-pill-green' : s === 'lost' || s === 'unqualified' ? 'acq-pill-gray' : s === 'qualified' ? 'acq-pill-blue' : 'acq-pill-amber');
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s;
export const statusLabel = (s: string) => STATUS_LABEL[s] ?? s;

/** Import (preview first, then confirm) and export, for one entity. */
export function ImportExport({ entity, onDone }: { entity: 'leads' | 'contacts'; onDone: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<{ total: number; created: number; matched: number; invalid: { row: number; reason: string }[] } | null>(null);
  const [follow, setFollow] = useState(false); const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return; setErr(''); setMsg(''); setPreview(null); setFollow(false);
    const text = await f.text(); setCsv(text);
    const r = await api<NonNullable<typeof preview>>('/api/crm-core/import', { method: 'POST', body: { csv: text, commit: false, asLeads: entity === 'leads' } });
    if (r.ok) setPreview(r.j); else setErr(r.error);
  };
  const confirm = async () => {
    setBusy(true);
    const r = await api<{ created: number; matched: number }>('/api/crm-core/import', { method: 'POST', body: { csv, commit: true, asLeads: entity === 'leads', startFollowUps: follow } });
    setBusy(false);
    if (r.ok) { setMsg(`Imported: ${r.j.created} new, ${r.j.matched} already existed.`); setPreview(null); setCsv(''); onDone(); } else setErr(r.error);
  };
  return (
    <div style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
      <button className="acq-btn" onClick={() => file.current?.click()}>Import CSV</button>
      <a className="acq-btn" href={`/api/crm-core/export?entity=${entity}`}>Export CSV</a>
      {(preview || err || msg) && (
        <div style={{ flexBasis: '100%', marginTop: 6 }}>
          <Err msg={err} />{msg && <div className="crm-ok">{msg}</div>}
          {preview && (
            <div className="acq-card acq-card-pad" style={{ maxWidth: 520 }}>
              <b>Ready to import {preview.total} rows</b>
              <p className="acq-sub" style={{ margin: '6px 0' }}>{preview.created} new · {preview.matched} already in your CRM (not duplicated) · {preview.invalid.length} skipped</p>
              {preview.invalid.slice(0, 5).map((i) => <p key={i.row} className="acq-faint" style={{ fontSize: 12.5 }}>Row {i.row}: {i.reason}</p>)}
              {entity === 'leads' && <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5 }}><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> <span>Also start my new-lead follow-ups for these people. Leave this off for old contacts.</span></label>}
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}><button className="acq-btn acq-btn-primary" disabled={busy || !preview.created} onClick={confirm}>{busy ? 'Importing…' : 'Import'}</button><button className="acq-btn" onClick={() => setPreview(null)}>Cancel</button></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
