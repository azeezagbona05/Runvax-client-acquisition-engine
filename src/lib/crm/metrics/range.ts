import { addDays, dateKey, parseDateKey, wallOf, wallToInstant } from '../scheduling/time';
import { CrmError } from '../core/service';

export const PRESETS = ['today', 'yesterday', '7d', '30d', '90d', 'month', 'last_month', 'week', 'quarter', 'year', 'custom'] as const;
export interface Range { preset: string; from: Date; to: Date; prevFrom: Date; prevTo: Date; days: number; fromKey: string; toKey: string; tz: string }
const MAX_DAYS = 366;
type D = { y: number; m: number; d: number };
const key = (x: D) => dateKey(x.y, x.m, x.d);
const diffDays = (a: D, b: D) => Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);

/** A reporting window in the organization's own time zone: whole local days, `to` exclusive, plus the equally long period right before it (for "vs previous"). */
export function resolveRange(q: { preset?: unknown; from?: unknown; to?: unknown }, tz: string, now = new Date()): Range {
  const w = wallOf(now, tz); const today: D = { y: w.y, m: w.m, d: w.d };
  let first: D, last: D; let preset = typeof q.preset === 'string' && (PRESETS as readonly string[]).includes(q.preset) ? q.preset : '30d';
  if (q.from || q.to) preset = 'custom';
  switch (preset) {
    case 'today': first = last = today; break;
    case 'yesterday': first = last = addDays(today.y, today.m, today.d, -1); break;
    case '7d': first = addDays(today.y, today.m, today.d, -6); last = today; break;
    case '90d': first = addDays(today.y, today.m, today.d, -89); last = today; break;
    case 'month': first = { y: today.y, m: today.m, d: 1 }; last = today; break;
    case 'week': first = addDays(today.y, today.m, today.d, -((w.weekday + 6) % 7)); last = today; break; // from Monday
    case 'quarter': first = { y: today.y, m: today.m - ((today.m - 1) % 3), d: 1 }; last = today; break;
    case 'year': first = { y: today.y, m: 1, d: 1 }; last = today; break;
    case 'last_month': { const f = addDays(today.y, today.m, 1, -1); first = { y: f.y, m: f.m, d: 1 }; last = f; break; }
    case 'custom': {
      const a = parseDateKey(q.from), b = parseDateKey(q.to);
      if (!a || !b) throw new CrmError(400, 'Choose a start and an end date.');
      if (diffDays(a, b) < 0) throw new CrmError(400, 'The end date must not be before the start date.');
      if (diffDays(a, b) + 1 > MAX_DAYS) throw new CrmError(400, 'Choose a period of a year or less.');
      first = a; last = b; break;
    }
    default: first = addDays(today.y, today.m, today.d, -29); last = today; preset = '30d';
  }
  const days = diffDays(first, last) + 1;
  const after = addDays(last.y, last.m, last.d, 1), prevFirst = addDays(first.y, first.m, first.d, -days);
  const at = (x: D) => wallToInstant(x.y, x.m, x.d, 0, tz);
  return { preset, from: at(first), to: at(after), prevFrom: at(prevFirst), prevTo: at(first), days, fromKey: key(first), toKey: key(last), tz };
}

/** Every local date from fromKey to toKey. */
export function dayKeys(r: Pick<Range, 'fromKey' | 'toKey'>): string[] {
  const out: string[] = []; const a = parseDateKey(r.fromKey)!, b = parseDateKey(r.toKey)!;
  for (let i = 0, n = diffDays(a, b); i <= n; i++) { const x = addDays(a.y, a.m, a.d, i); out.push(key(x)); }
  return out;
}
export const localKey = (t: Date, tz: string) => { const w = wallOf(t, tz); return dateKey(w.y, w.m, w.d); };
/** Counts per local day, zero-filled, so a chart never skips a day that had nothing. */
export function bucketByDay(times: Date[], r: Pick<Range, 'fromKey' | 'toKey' | 'tz'>): { date: string; count: number }[] {
  const keys = dayKeys(r); const m = new Map(keys.map((k) => [k, 0]));
  for (const t of times) { const k = localKey(t, r.tz); if (m.has(k)) m.set(k, m.get(k)! + 1); }
  return keys.map((date) => ({ date, count: m.get(date)! }));
}
export const rate = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);
