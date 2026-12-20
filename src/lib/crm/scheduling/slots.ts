import { addDays, dateKey, wallOf, wallToInstant } from './time';

export interface Rule { kind: string; weekday: number; startMin: number; endMin: number }
export interface StaffInput { id: string; name: string; rules: Rule[] }
export interface Interval { staffId: string | null; start: Date; end: Date }
export interface SlotInput {
  now: Date; tz: string; minNoticeMinutes: number; maxAdvanceDays: number; stepMinutes: number;
  service: { durationMin: number; bufferBeforeMin: number; bufferAfterMin: number };
  staff: StaffInput[];
  /** Time off. staffId null = everybody (a closure). */
  blocked: Interval[];
  /** Time already held by appointments, including their buffers (staffId always set). */
  busy: Interval[];
  /** First local date to search, and how many days. */
  fromY: number; fromM: number; fromD: number; days: number;
}
export interface Slot { staffId: string; staffName: string; start: Date; end: Date }

const overlaps = (aS: number, aE: number, bS: number, bE: number) => aS < bE && bS < aE;

/** The genuinely free start times. A slot needs the whole service to sit inside working hours and outside breaks, and its buffered block to miss every appointment and every time off. Nothing is invented: no hours configured means no slots. */
export function computeSlots(i: SlotInput): Slot[] {
  const out: Slot[] = [];
  const earliest = i.now.getTime() + i.minNoticeMinutes * 60_000;
  const latest = i.now.getTime() + i.maxAdvanceDays * 86_400_000;
  const dur = i.service.durationMin * 60_000, bB = i.service.bufferBeforeMin * 60_000, bA = i.service.bufferAfterMin * 60_000;
  const step = Math.max(5, i.stepMinutes);
  for (let n = 0; n < Math.min(62, i.days); n++) {
    const day = addDays(i.fromY, i.fromM, i.fromD, n);
    const dayStart = wallToInstant(day.y, day.m, day.d, 0, i.tz).getTime();
    const wd = wallOf(dayStart + 12 * 3_600_000, i.tz).weekday; // noon avoids DST edge cases at midnight
    for (const s of i.staff) {
      const hours = s.rules.filter((r) => r.kind === 'hours' && r.weekday === wd && r.endMin > r.startMin);
      const breaks = s.rules.filter((r) => r.kind === 'break' && r.weekday === wd).map((r) => [wallToInstant(day.y, day.m, day.d, r.startMin, i.tz).getTime(), wallToInstant(day.y, day.m, day.d, r.endMin, i.tz).getTime()]);
      const mine = i.busy.filter((b) => b.staffId === s.id);
      const off = i.blocked.filter((b) => b.staffId === null || b.staffId === s.id);
      for (const h of hours) {
        for (let t = h.startMin; t + i.service.durationMin <= h.endMin; t += step) {
          const st = wallToInstant(day.y, day.m, day.d, t, i.tz).getTime(), en = st + dur;
          if (st < earliest || st > latest) continue;
          if (breaks.some(([bs, be]) => overlaps(st, en, bs, be))) continue;
          if (off.some((b) => overlaps(st, en, b.start.getTime(), b.end.getTime()))) continue;
          if (mine.some((b) => overlaps(st - bB, en + bA, b.start.getTime(), b.end.getTime()))) continue;
          out.push({ staffId: s.id, staffName: s.name, start: new Date(st), end: new Date(en) });
        }
      }
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || a.staffName.localeCompare(b.staffName));
}

/** Group slots by local date for display. */
export function groupByDay(slots: Slot[], tz: string): Array<{ date: string; slots: Slot[] }> {
  const m = new Map<string, Slot[]>();
  for (const s of slots) { const w = wallOf(s.start, tz); const k = dateKey(w.y, w.m, w.d); (m.get(k) ?? m.set(k, []).get(k)!).push(s); }
  return Array.from(m, ([date, slots]) => ({ date, slots }));
}
