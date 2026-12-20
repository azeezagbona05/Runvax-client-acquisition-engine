import { describe, it, expect } from 'vitest';
import { computeSlots, type SlotInput } from '@/lib/crm/scheduling/slots';
import { wallToInstant, wallOf, validTz, parseDateKey, addDays } from '@/lib/crm/scheduling/time';

const mon9to5 = [{ kind: 'hours', weekday: 1, startMin: 540, endMin: 1020 }];
const base = (over: Partial<SlotInput> = {}): SlotInput => ({
  now: new Date('2026-01-01T00:00:00Z'), tz: 'Africa/Lagos', minNoticeMinutes: 0, maxAdvanceDays: 90, stepMinutes: 30,
  service: { durationMin: 60, bufferBeforeMin: 0, bufferAfterMin: 0 }, staff: [{ id: 's1', name: 'Dr A', rules: mon9to5 }], blocked: [], busy: [],
  fromY: 2026, fromM: 1, fromD: 5, days: 1, ...over, // 2026-01-05 is a Monday
});
const hhmm = (d: Date, tz = 'Africa/Lagos') => { const w = wallOf(d, tz); return `${String(Math.floor(w.minutes / 60)).padStart(2, '0')}:${String(w.minutes % 60).padStart(2, '0')}`; };

describe('time zones', () => {
  it('converts wall time to the right instant, east and west of UTC', () => {
    expect(wallToInstant(2026, 1, 5, 540, 'Africa/Lagos').toISOString()).toBe('2026-01-05T08:00:00.000Z'); // UTC+1
    expect(wallToInstant(2026, 1, 5, 540, 'America/New_York').toISOString()).toBe('2026-01-05T14:00:00.000Z'); // UTC-5
    expect(wallToInstant(2026, 7, 5, 540, 'America/New_York').toISOString()).toBe('2026-07-05T13:00:00.000Z'); // DST
    expect(wallToInstant(2026, 1, 5, 540, 'Asia/Kolkata').toISOString()).toBe('2026-01-05T03:30:00.000Z'); // half-hour offset
  });
  it('round-trips, including across a DST change', () => {
    for (const [y, m, d] of [[2026, 3, 7], [2026, 3, 8], [2026, 3, 9], [2026, 11, 1]]) {
      const i = wallToInstant(y, m, d, 600, 'America/New_York'); const w = wallOf(i, 'America/New_York');
      expect([w.y, w.m, w.d, w.minutes]).toEqual([y, m, d, 600]);
    }
  });
  it('validates zones and dates', () => {
    expect(validTz('Africa/Lagos')).toBe(true); expect(validTz('Mars/Base')).toBe(false); expect(validTz(5)).toBe(false);
    expect(parseDateKey('2026-02-29')).toBeNull(); expect(parseDateKey('2026-02-28')).toEqual({ y: 2026, m: 2, d: 28 });
    expect(addDays(2026, 12, 31, 1)).toEqual({ y: 2027, m: 1, d: 1 });
  });
});

describe('computeSlots', () => {
  it('offers every step inside working hours and nothing outside', () => {
    const s = computeSlots(base());
    expect(hhmm(s[0].start)).toBe('09:00'); expect(hhmm(s[s.length - 1].start)).toBe('16:00'); expect(s).toHaveLength(15);
  });
  it('offers nothing on a day with no hours, and nothing when no hours exist at all (never invents availability)', () => {
    expect(computeSlots(base({ fromD: 6 }))).toEqual([]); // Tuesday
    expect(computeSlots(base({ staff: [{ id: 's1', name: 'x', rules: [] }] }))).toEqual([]);
  });
  it('respects breaks, so a service cannot straddle lunch', () => {
    const s = computeSlots(base({ staff: [{ id: 's1', name: 'A', rules: [...mon9to5, { kind: 'break', weekday: 1, startMin: 720, endMin: 780 }] }] }));
    const times = s.map((x) => hhmm(x.start));
    expect(times).not.toContain('12:00'); expect(times).not.toContain('11:30'); expect(times).toContain('11:00'); expect(times).toContain('13:00');
  });
  it('skips times held by another appointment, including its buffers', () => {
    const held = { staffId: 's1', start: new Date('2026-01-05T10:00:00Z'), end: new Date('2026-01-05T11:00:00Z') }; // 11:00-12:00 Lagos
    const plain = computeSlots(base({ busy: [held] })).map((x) => hhmm(x.start));
    expect(plain).not.toContain('11:00'); expect(plain).not.toContain('11:30'); expect(plain).not.toContain('10:30'); expect(plain).toContain('10:00'); expect(plain).toContain('12:00');
    const buf = computeSlots(base({ busy: [held], service: { durationMin: 60, bufferBeforeMin: 0, bufferAfterMin: 30 } })).map((x) => hhmm(x.start));
    expect(buf).not.toContain('10:00'); expect(buf).toContain('09:30');
  });
  it('another staff member\'s bookings do not block this one', () => {
    const s = computeSlots(base({ staff: [{ id: 's1', name: 'A', rules: mon9to5 }, { id: 's2', name: 'B', rules: mon9to5 }], busy: [{ staffId: 's1', start: new Date('2026-01-05T08:00:00Z'), end: new Date('2026-01-05T16:00:00Z') }] }));
    expect(new Set(s.map((x) => x.staffId))).toEqual(new Set(['s2']));
  });
  it('time off and closures remove slots (staff-specific and organization-wide)', () => {
    const off = { staffId: null, start: new Date('2026-01-05T08:00:00Z'), end: new Date('2026-01-05T12:00:00Z') }; // 09:00-13:00 Lagos
    const t = computeSlots(base({ blocked: [off] })).map((x) => hhmm(x.start)); expect(t[0]).toBe('13:00');
    expect(computeSlots(base({ blocked: [{ staffId: 'other', start: off.start, end: off.end }] }))).toHaveLength(15);
  });
  it('enforces minimum notice and the booking horizon', () => {
    const now = new Date('2026-01-05T08:30:00Z'); // 09:30 Lagos
    expect(hhmm(computeSlots(base({ now, minNoticeMinutes: 120 }))[0].start)).toBe('11:30');
    expect(computeSlots(base({ now: new Date('2025-12-01T00:00:00Z'), maxAdvanceDays: 10 }))).toEqual([]);
  });
  it('a long service only fits where it fully fits', () => {
    const s = computeSlots(base({ service: { durationMin: 180, bufferBeforeMin: 0, bufferAfterMin: 0 } })).map((x) => hhmm(x.start));
    expect(s[s.length - 1]).toBe('14:00');
  });
  it('works in the other direction of the globe too', () => {
    const s = computeSlots(base({ tz: 'America/New_York' }));
    expect(s[0].start.toISOString()).toBe('2026-01-05T14:00:00.000Z');
  });
});
