/** Date and position maths for the appointment calendar. Days are 'YYYY-MM-DD' strings in the organization's timezone. */
export type View = 'month' | 'week' | 'day' | 'agenda';

const DAY = 86_400_000;
const at = (key: string) => new Date(`${key}T00:00:00Z`).getTime();
const keyOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (key: string, n: number) => keyOf(at(key) + n * DAY);
/** Monday = 0. */
export const weekday = (key: string) => (new Date(at(key)).getUTCDay() + 6) % 7;

/** Moving by month lands on the 1st, so 31 January steps to February and not March. */
export function step(key: string, view: View, n: number): string {
  if (view === 'month') { const [y, m] = key.split('-').map(Number); return keyOf(Date.UTC(y, m - 1 + n, 1)); }
  return addDays(key, n * (view === 'week' ? 7 : view === 'agenda' ? 30 : 1));
}

export function daysFor(key: string, view: View): string[] {
  let first = key, count = view === 'day' ? 1 : view === 'week' ? 7 : 30;
  if (view === 'week') first = addDays(key, -weekday(key));
  if (view === 'month') { const [y, m] = key.split('-').map(Number); first = keyOf(Date.UTC(y, m - 1, 1)); count = new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

export function dayKey(d: Date, tz: string): string { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d); }

export function minuteOfDay(d: Date, tz: string): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d).split(':').map(Number);
  return h * 60 + m;
}

/** Side-by-side columns for bookings that overlap. `lanes` is how many columns the overlapping group needs. */
export function lanes<T extends { from: number; to: number }>(items: T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...items].sort((a, b) => a.from - b.from || a.to - b.to);
  const out: (T & { lane: number; lanes: number })[] = [];
  let group: (T & { lane: number; lanes: number })[] = [], ends: number[] = [];
  const close = () => { group.forEach((g) => { g.lanes = ends.length; }); out.push(...group); group = []; ends = []; };
  for (const x of sorted) {
    if (ends.length && x.from >= Math.max(...ends)) close();
    let lane = ends.findIndex((e) => e <= x.from);
    if (lane < 0) lane = ends.length;
    ends[lane] = x.to;
    group.push({ ...x, lane, lanes: 1 });
  }
  close();
  return out;
}
