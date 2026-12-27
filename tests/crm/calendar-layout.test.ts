import { describe, expect, it } from 'vitest';
import { daysFor, lanes, step, weekday, minuteOfDay, dayKey } from '@/components/crm/calendarLayout';

describe('appointment calendar layout', () => {
  it('steps a month from the 31st without skipping February', () => {
    expect(step('2027-01-31', 'month', 1)).toBe('2027-02-01');
    expect(step('2027-01-15', 'month', -1)).toBe('2026-12-01');
  });
  it('builds Monday-first weeks and whole months', () => {
    const week = daysFor('2026-12-27', 'week'); // a Sunday
    expect([week[0], week[6]]).toEqual(['2026-12-21', '2026-12-27']);
    expect(daysFor('2027-02-10', 'month')).toHaveLength(28);
    expect(weekday('2027-02-01')).toBe(0);
  });
  it('places a time on the right day in the organization zone', () => {
    const d = new Date('2026-12-27T23:30:00Z');
    expect(dayKey(d, 'Africa/Lagos')).toBe('2026-12-28');
    expect(minuteOfDay(d, 'Africa/Lagos')).toBe(30);
  });
  it('puts overlapping bookings side by side and keeps the rest full width', () => {
    const out = lanes([{ from: 600, to: 660 }, { from: 630, to: 690 }, { from: 720, to: 750 }]);
    expect(out.map((x) => [x.lane, x.lanes])).toEqual([[0, 2], [1, 2], [0, 1]]);
  });
});
