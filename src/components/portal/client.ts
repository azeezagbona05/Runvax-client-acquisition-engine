'use client';
import { useCallback, useEffect, useState } from 'react';

export type Got<T> = { ok: true; j: T } | { ok: false; status: number; error: string; code?: string };
export async function ask<T>(url: string, init?: { method: string; body?: unknown }): Promise<Got<T>> {
  try {
    const r = await fetch(url, init ? { method: init.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body ?? {}) } : { cache: 'no-store' });
    const j = (await r.json().catch(() => ({}))) as T & { error?: string; code?: string };
    return r.ok ? { ok: true, j } : { ok: false, status: r.status, error: r.status === 401 ? 'Please sign in to see this page.' : j.error ?? 'Something went wrong. Please try again.', code: j.code };
  } catch { return { ok: false, status: 0, error: 'Could not reach the server. Check your connection and try again.' }; }
}
export function useAsk<T>(url: string | null) {
  const [got, setGot] = useState<Got<T> | null>(null), [tick, setTick] = useState(0);
  useEffect(() => { if (!url) return; let live = true; void ask<T>(url).then((r) => { if (live) setGot(r); }); return () => { live = false; }; }, [url, tick]);
  return { data: got?.ok ? got.j : null, error: got && !got.ok ? got.error : '', status: got && !got.ok ? got.status : 0, reload: useCallback(() => setTick((n) => n + 1), []) };
}
export const on = (iso: string | null, tz?: string) => (iso ? new Intl.DateTimeFormat('en-GB', { ...(tz ? { timeZone: tz } : {}), day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)) : '');
export const at = (iso: string | null, tz?: string) => (iso ? new Intl.DateTimeFormat('en-GB', { ...(tz ? { timeZone: tz } : {}), weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : 'Time to be agreed');
