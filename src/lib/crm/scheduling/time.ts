/** Time-zone arithmetic for scheduling, using only Intl (no dependency). Instants are UTC; "wall" times are what a clock on the wall in `tz` shows. */

export const validTz = (tz: unknown): tz is string => {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
};

const fmtCache = new Map<string, Intl.DateTimeFormat>();
const fmt = (tz: string) => {
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' }); fmtCache.set(tz, f); }
  return f;
};
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface Wall { y: number; m: number; d: number; weekday: number; minutes: number }
/** What the wall clock in `tz` shows at this instant. */
export function wallOf(instant: Date | number, tz: string): Wall {
  const p: Record<string, string> = {};
  for (const x of fmt(tz).formatToParts(new Date(instant))) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, weekday: WD[p.weekday] ?? 0, minutes: +p.hour * 60 + +p.minute };
}

/** The offset (ms, local minus UTC) in force at an instant, to the minute. */
function offsetAt(instant: number, tz: string): number {
  const w = wallOf(instant, tz);
  return Date.UTC(w.y, w.m - 1, w.d, 0, w.minutes) - Math.floor(instant / 60_000) * 60_000;
}

/** The instant at which the wall clock in `tz` shows y-m-d at `minutes` after midnight. Handles DST: an ambiguous time (clocks go back) takes the first occurrence, and a time that does not exist (clocks go forward) moves to the first real moment after the gap. */
export function wallToInstant(y: number, m: number, d: number, minutes: number, tz: string): Date {
  const naive = Date.UTC(y, m - 1, d, 0, minutes);
  const a = naive - offsetAt(naive, tz);
  const b = naive - offsetAt(a, tz);
  const ok = (t: number) => { const w = wallOf(t, tz); return w.y === y && w.m === m && w.d === d && w.minutes === minutes; };
  const candidates = [a, b].filter(ok);
  if (candidates.length) return new Date(Math.min(...candidates));
  return new Date(Math.max(a, b)); // nonexistent local time: the instant after the gap
}

/** Calendar date arithmetic on a y-m-d triple (no time zone involved). */
export function addDays(y: number, m: number, d: number, n: number): { y: number; m: number; d: number } {
  const t = new Date(Date.UTC(y, m - 1, d + n)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
export const dateKey = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export function parseDateKey(s: unknown): { y: number; m: number; d: number } | null {
  const x = typeof s === 'string' ? s.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null; if (!x) return null;
  const y = +x[1], m = +x[2], d = +x[3]; const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? { y, m, d } : null;
}
