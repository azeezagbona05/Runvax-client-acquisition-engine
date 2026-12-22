'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useOrg } from '@/context/OrgContext';
import { can, isRole, type Action } from '@/lib/org/roles';

/** Calls a Content Studio API. Throws an Error whose message is the server's own sentence, so it can be shown as is. */
export async function api<T = unknown>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch(url, { method, cache: 'no-store', headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof (j as { error?: unknown }).error === 'string' ? (j as { error: string }).error : `Something went wrong (${r.status}).`);
  return j as T;
}

/** Loads a URL for the selected workspace, and again whenever the workspace changes. */
export function useApi<T>(url: string) {
  const { version } = useOrg();
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState('');
  const load = useCallback(async () => { try { setData(await api<T>(url)); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.'); } }, [url]);
  useEffect(() => { setData(null); void load(); }, [load, version]);
  return { data, error, reload: load };
}

/** What the signed-in person may do in this workspace. The server decides for real; this only hides buttons that would be refused. */
export function useCan() {
  const { active } = useOrg(); const role = active?.role;
  return (a: Action) => (active ? (isRole(role) ? can(role, a) : false) : true); // no organization service: the server still decides
}

export function Msg({ error, ok, onClose }: { error?: string; ok?: string; onClose?: () => void }) {
  if (!error && !ok) return null;
  return <div role={error ? 'alert' : 'status'} className={error ? 'acq-warn' : 'acq-notice'} style={{ display: 'flex', gap: 10, justifyContent: 'space-between' }}><span>{error || ok}</span>{onClose && <button type="button" className="acq-link" onClick={onClose}>Dismiss</button>}</div>;
}

/** Runs an action with a busy flag and shows the server's sentence if it fails. */
export function useAction() {
  const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [ok, setOk] = useState('');
  const run = async (key: string, fn: () => Promise<string | void>) => { setBusy(key); setError(''); setOk(''); try { const m = await fn(); if (m) setOk(m); return true; } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); return false; } finally { setBusy(''); } };
  return { busy, error, ok, run, clear: () => { setError(''); setOk(''); } };
}

export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '–');
export const dayOf = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : '–');

export const STATUS_LABEL: Record<string, string> = { researching: 'Researching', generating: 'Writing', draft: 'Draft', in_review: 'In review', approved: 'Approved', scheduled: 'Scheduled', published: 'Published', failed: 'Failed', archived: 'Archived' };
export const STATUS_TONE: Record<string, string> = { published: 'acq-pill-green', approved: 'acq-pill-blue', scheduled: 'acq-pill-blue', in_review: 'acq-pill-amber', draft: 'acq-pill-gray', failed: 'acq-pill-red', archived: 'acq-pill-gray', researching: 'acq-pill-purple', generating: 'acq-pill-purple' };

export const lbl = { display: 'block', fontSize: 12.5, fontWeight: 600, marginBottom: 4 } as const;

export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return <div><label htmlFor={id} style={lbl}>{label}</label>{children}{hint && <p className="acq-faint" style={{ fontSize: 12, marginTop: 3 }}>{hint}</p>}</div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="acq-modal-scrim" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="acq-modal" style={{ maxWidth: wide ? 920 : 560, padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}><h2 className="acq-title" style={{ fontSize: 18 }}>{title}</h2><button type="button" className="acq-btn acq-btn-sm" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

export const CopyButton = ({ text, label = 'Copy' }: { text: string; label?: string }) => {
  const [done, setDone] = useState(false);
  return <button type="button" className="acq-btn acq-btn-sm" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1800); }); }}>{done ? 'Copied' : label}</button>;
};
