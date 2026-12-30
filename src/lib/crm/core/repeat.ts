/** When a repeating task is due again. Pure: dates in, date out. */
import { addDays, wallOf, wallToInstant } from '../scheduling/time';

export const REPEAT_UNITS = ['day', 'weekday', 'week', 'month'] as const;
/** day: the day of the month it was first due, so the 31st stays the 31st after a short month. */
export interface RepeatRule { unit: (typeof REPEAT_UNITS)[number]; every: number; day?: number }

export function asRule(v: unknown): RepeatRule | null {
  const r = v as Partial<RepeatRule> | null, unit = REPEAT_UNITS.find((u) => u === r?.unit), every = Number(r?.every ?? 1);
  if (!unit || !Number.isInteger(every) || every < 1 || every > 52) return null;
  return { unit, every: unit === 'weekday' ? 1 : every, ...(unit === 'month' && Number.isInteger(r?.day) && r!.day! >= 1 && r!.day! <= 31 ? { day: r!.day } : {}) };
}

/** The first time after both the last due time and now, at the same time of day in the organization's zone. Missed turns are not piled up. */
export function nextDue(rule: RepeatRule, due: Date, now: Date, tz: string): Date {
  const start = wallOf(due, tz), day = rule.day ?? start.d;
  let at = due;
  for (let n = 1; n <= 20_000; n++) {
    let y: number, m: number, d: number;
    if (rule.unit === 'month') {
      const k = start.m - 1 + n * rule.every; y = start.y + Math.floor(k / 12); m = (k % 12) + 1;
      d = Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate());
    } else ({ y, m, d } = addDays(start.y, start.m, start.d, n * (rule.unit === 'week' ? 7 * rule.every : rule.every)));
    if (rule.unit === 'weekday' && [0, 6].includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay())) continue;
    at = wallToInstant(y, m, d, start.minutes, tz);
    if (at > due && at > now) return at;
  }
  return at;
}
