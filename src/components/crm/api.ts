'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ORG_CHANGED_EVENT } from '@/context/OrgContext';

export async function api<T = Record<string, unknown>>(url: string, init?: { method: string; body?: unknown }): Promise<{ ok: true; j: T } | { ok: false; error: string; code?: string }> {
  try {
    const r = await fetch(url, init ? { method: init.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body ?? {}) } : { cache: 'no-store' });
    const j = (await r.json().catch(() => ({}))) as T & { error?: string; code?: string };
    if (r.status === 401) return { ok: false, error: 'Please sign in to use the CRM.' };
    if (r.status === 404 && (j as { error?: string }).error === 'Not found') return { ok: false, error: 'The CRM is not switched on for this account yet.' };
    return r.ok ? { ok: true, j } : { ok: false, error: j.error ?? 'That did not work.', code: j.code };
  } catch { return { ok: false, error: 'Could not reach the server.' }; }
}

/** False while the organization's own wording is still loading. Screens fetch meanwhile but are handed nothing until it is here. */
export const LabelsReady = createContext(true);

/** Server copies already shown. Seeing one again (a cached navigation) means it may be out of date. */
const shown = new Set<string>();

/** Fetch `url` (debounced by the caller via the key), refetch when the organization changes or reload() is called. */
export function useApi<T>(url: string | null, initial?: { data: T; stamp: string }) {
  const [data, setData] = useState<T | null>(initial?.data ?? null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const ready = useContext(LabelsReady);
  const asked = useRef(false); // the first request goes at once; only later changes (typing, filters) wait
  // A fresh server copy answers the first request for this address.
  const served = useRef(initial && !shown.has(initial.stamp) ? { url, stamp: initial.stamp } : null);
  useEffect(() => {
    if (!url) return;
    if (served.current) {
      shown.add(served.current.stamp);
      if (served.current.url === url && tick === 0) return;
      served.current = null; asked.current = true;
    }
    let live = true;
    const t = setTimeout(() => { asked.current = true; void api<T>(url).then((r) => { if (!live) return; if (r.ok) { setData(r.j); setError(''); } else setError(r.error); }); }, asked.current ? 200 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [url, tick]);
  useEffect(() => { const f = () => { setData(null); setTick((n) => n + 1); }; window.addEventListener(ORG_CHANGED_EVENT, f); return () => window.removeEventListener(ORG_CHANGED_EVENT, f); }, []);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data: ready ? data : null, error, reload, loading: (!ready || !data) && !error };
}

export const SOURCE_LABEL: Record<string, string> = { ai_receptionist: 'AI Receptionist', website_form: 'Website form', website_chat: 'Website chat', prospecting: 'Prospecting', campaign: 'Campaign', whatsapp: 'WhatsApp', telegram: 'Telegram', manual: 'Manual', referral: 'Referral', integration: 'Integration' };
export const STATUS_LABEL: Record<string, string> = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', unqualified: 'Unqualified', converted: 'Converted', lost: 'Lost' };
export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export function short(iso: string, o: { date?: boolean; now?: Date } = {}): string {
  const d = new Date(iso), now = o.now ?? new Date();
  if (d.toDateString() === now.toDateString()) return o.date ? 'Today' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

export interface Member { userId: string; role: string; status: string; user: { name: string | null; email: string | null } }
/** Active members of the organization, for "assign to" menus. Agents and above can read it; viewers get an empty list. */
export function useMembers(initial?: { data: { members: Member[] }; stamp: string }) {
  const { data } = useApi<{ members: Member[] }>('/api/orgs/members', initial);
  const list = (data?.members ?? []).filter((m) => m.status === 'active');
  const name = (id: string | null | undefined) => { if (!id) return 'Unassigned'; const m = list.find((x) => x.userId === id); return m?.user.name || m?.user.email || 'Former member'; };
  return { members: list, name };
}

export interface SchedConfig {
  settings: { timezone: string; minNoticeMinutes: number; maxAdvanceDays: number; slotStepMinutes: number; confirmationPolicy: string; cancelNoticeHours: number; reminderHoursBefore: number; gcalSync: boolean; gcalInvite: boolean };
  services: { id: string; name: string; description: string | null; durationMin: number; bufferBeforeMin: number; bufferAfterMin: number; active: boolean; online: boolean; staff: { staffId: string }[] }[];
  staff: { id: string; name: string; email: string | null; userId: string | null; gcalCalendarId: string | null; active: boolean; rules: { id: string; kind: string; weekday: number; startMin: number; endMin: number }[]; services: { serviceId: string }[] }[];
  locations: { id: string; name: string }[];
  blocked: { id: string; staffId: string | null; startsAt: string; endsAt: string; reason: string | null }[];
  page: { on: boolean; slug: string; suggested: string; intro: string; url: string | null; ready: boolean };
  gcal: { connected: boolean; error: string | null; email: string | null; failedPushes: number };
}
export const useSchedConfig = () => useApi<SchedConfig>('/api/crm-core/scheduling/config');
export interface Appt { /** False for a colleague's appointment an agent may only look at. */ canChange?: boolean; id: string; status: string; startsAt: string | null; endsAt: string | null; serviceName: string | null; staffId: string | null; staffName: string | null; source: string; notes: string | null; gcalSyncState?: string | null; contactId: string; contact: { id: string; name: string | null; email: string | null; phone: string | null } | null }
export const APPT_LABEL: Record<string, string> = { requested: 'Requested', pending_confirmation: 'Awaiting confirmation', confirmed: 'Confirmed', cancelled: 'Cancelled', completed: 'Completed', no_show: 'No-show' };
export const apptTone = (s: string) => (s === 'confirmed' ? 'acq-pill-green' : s === 'completed' ? 'acq-pill-blue' : s === 'cancelled' || s === 'no_show' ? 'acq-pill-gray' : 'acq-pill-amber');
export const fmtIn = (iso: string | null | undefined, tz: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) => (iso ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(new Date(iso)) : '—');
export const minToTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const timeToMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
