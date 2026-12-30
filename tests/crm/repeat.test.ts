import { describe, it, expect } from 'vitest';
import { asRule, nextDue } from '@/lib/crm/core/repeat';

const d = (s: string) => new Date(s), TZ = 'Africa/Lagos'; // UTC+1 all year
const next = (rule: Parameters<typeof nextDue>[0], due: string, now = due, tz = TZ) => nextDue(rule, d(due), d(now), tz).toISOString();
describe('when a repeating task is due again', () => {
  it('steps by day, week and month, at the same time of day', () => {
    expect(next({ unit: 'day', every: 1 }, '2026-03-02T16:00:00Z')).toBe('2026-03-03T16:00:00.000Z');
    expect(next({ unit: 'week', every: 2 }, '2026-03-02T16:00:00Z')).toBe('2026-03-16T16:00:00.000Z');
    expect(next({ unit: 'month', every: 12 }, '2026-03-02T16:00:00Z')).toBe('2027-03-02T16:00:00.000Z');
  });
  it('passes over the weekend', () => expect(next({ unit: 'weekday', every: 1 }, '2026-03-06T16:00:00Z')).toBe('2026-03-09T16:00:00.000Z'));
  it('keeps the 31st after a short month', () => {
    expect(next({ unit: 'month', every: 1, day: 31 }, '2026-01-31T16:00:00Z')).toBe('2026-02-28T16:00:00.000Z');
    expect(next({ unit: 'month', every: 1, day: 31 }, '2026-02-28T16:00:00Z')).toBe('2026-03-31T16:00:00.000Z');
  });
  it('finished late, it moves to the next turn that is still ahead', () => expect(next({ unit: 'day', every: 1 }, '2026-03-02T16:00:00Z', '2026-03-10T18:00:00Z')).toBe('2026-03-11T16:00:00.000Z'));
  it('keeps the clock time when the clocks change', () => expect(next({ unit: 'week', every: 1 }, '2026-03-26T17:00:00Z', undefined, 'Europe/London')).toBe('2026-04-02T16:00:00.000Z'));
  it('refuses nonsense', () => { for (const x of [null, {}, { unit: 'year' }, { unit: 'day', every: 0 }, { unit: 'day', every: 1.5 }, { unit: 'day', every: 99 }]) expect(asRule(x)).toBeNull(); });
});
