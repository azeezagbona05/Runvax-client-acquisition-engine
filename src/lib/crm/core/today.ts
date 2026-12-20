import { getSettings } from '../scheduling/service';
import { addDays, wallOf, wallToInstant } from '../scheduling/time';

/** Today's first and last instant in the organization's time zone. */
export async function todayBounds(orgId: string, now = new Date()) {
  const tz = (await getSettings(orgId)).timezone;
  const w = wallOf(now, tz);
  const next = addDays(w.y, w.m, w.d, 1);
  return { tz, start: wallToInstant(w.y, w.m, w.d, 0, tz), end: wallToInstant(next.y, next.m, next.d, 0, tz) };
}

