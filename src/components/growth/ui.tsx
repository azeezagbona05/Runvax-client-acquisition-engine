'use client';
// Small pieces shared by the Phase 2 growth pages.
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Section } from '@/lib/growth/metrics';

export const num = (n: number) => n.toLocaleString('en-US');
export const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`;

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="gc-card">
      <div className="gc-label">{label}</div>
      <div className="gc-value">{value}</div>
      {note && <div className="gc-note">{note}</div>}
    </div>
  );
}

export function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="gc-muted">{empty}</p>;
  return (
    <div className="gc-scroll">
      <table className="gc-table">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Change({ now, before, lowerIsBetter }: { now: number; before: number | null | undefined; lowerIsBetter?: boolean }) {
  if (before === null || before === undefined) return <>No earlier period to compare</>;
  if (!before) return <>Previous period: 0</>;
  const p = ((now - before) / before) * 100;
  if (Math.abs(p) < 0.5) return <>No change on previous period</>;
  const good = lowerIsBetter ? p < 0 : p > 0;
  return <><span className={good ? 'gc-up' : 'gc-down'}>{p > 0 ? '▲' : '▼'} {Math.abs(p).toFixed(0)}%</span> vs previous period</>;
}

/** Shows a section's data, or plainly why there is none. */
export function Data<T>({ of, name, children }: { of: Section<T>; name: string; children: (d: T) => ReactNode }) {
  if (of.status === 'ok') return <>{children(of.data)}</>;
  return (
    <div className="gc-notice">
      {of.status === 'error'
        ? <><b>{name} could not be loaded.</b> {of.message}</>
        : <><b>{name} is not connected.</b> Missing {of.missing.map((m) => <code key={m} style={{ marginRight: 4 }}>{m}</code>)}. <Link href="/growth/settings" className="gc-link">See how to connect it</Link>.</>}
    </div>
  );
}

/** Loads an admin API route; a signed-out or non-admin answer sends the person to the admin sign-in. */
export function useAdminData<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status === 401 || res.status === 403) { window.location.href = '/admin/login'; return; }
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      setData(await res.json() as T);
    } catch (e) { setData(null); setError(e instanceof Error ? e.message : 'Could not load.'); }
    finally { setLoading(false); }
  }, [url]);
  useEffect(() => { void load(); }, [load]);
  return { data, error, loading, reload: load };
}

export function RangePicker({ days, set, loading, reload, options = [7, 28, 90] }: { days: number; set: (d: number) => void; loading: boolean; reload: () => void; options?: number[] }) {
  return (
    <div style={{ display: 'flex', gap: 6 }} role="group" aria-label="Date range">
      {options.map((d) => <button key={d} type="button" className="gc-btn" aria-pressed={days === d} onClick={() => set(d)}>{d} days</button>)}
      <button type="button" className="gc-btn" onClick={reload} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
    </div>
  );
}

export const pathOnly = (u: string) => u.replace(/^https?:\/\/[^/]+/, '') || '/';

export const inputStyle = { border: '1px solid #ddd6fe', borderRadius: 10, padding: '7px 10px', fontSize: 13 } as const;

/** POSTs an action to an admin route, tracks what is running, and shows the server's own error. */
export function useAction(url: string, after: () => unknown) {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  async function act<T = { error?: string }>(key: string, body: Record<string, unknown>): Promise<T | null> {
    setBusy(key); setMsg('');
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({})) as T & { error?: string };
      if (res.status === 401 || res.status === 403) { window.location.href = '/admin/login'; return null; }
      if (!res.ok) throw new Error(j.error ?? `The server answered ${res.status}.`);
      await after();
      return j;
    } catch (e) { setMsg(e instanceof Error ? e.message : 'That did not work.'); return null; }
    finally { setBusy(''); }
  }
  return { busy, msg, setMsg, act };
}

export function Header({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'end' }}>
      <div><h1 className="gc-h1">{title}</h1><p className="gc-muted">{children}</p></div>
      {right}
    </div>
  );
}

export const Notice = ({ children }: { children: ReactNode }) => <div className="gc-notice" style={{ marginTop: 14 }}>{children}</div>;
export const TableMissing = () => <Notice><b>The Phase 4 tables are not in this database yet.</b> Apply migration <code>62_growth_phase4</code> to use this.</Notice>;
