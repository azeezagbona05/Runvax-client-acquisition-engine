import { describe, it, expect } from 'vitest';
import { resolveRange, dayKeys, bucketByDay, rate, localKey } from '@/lib/crm/metrics/range';
import { termsFor } from '@/lib/crm/metrics/terms';

const TZ = 'Africa/Lagos'; // UTC+1, no DST
const NOW = new Date('2027-03-10T23:30:00Z'); // 00:30 on 11 March in Lagos

describe('reporting ranges are whole local days in the organization time zone', () => {
  it('"today" starts at local midnight, even when UTC is still on the previous day', () => {
    const r = resolveRange({ preset: 'today' }, TZ, NOW);
    expect(r.fromKey).toBe('2027-03-11'); expect(r.toKey).toBe('2027-03-11'); expect(r.days).toBe(1);
    expect(r.from.toISOString()).toBe('2027-03-10T23:00:00.000Z'); expect(r.to.toISOString()).toBe('2027-03-11T23:00:00.000Z');
  });
  it('7d and 30d include today, and the previous period is the same length directly before', () => {
    const r = resolveRange({ preset: '7d' }, TZ, NOW);
    expect(r.days).toBe(7); expect(r.fromKey).toBe('2027-03-05');
    expect(r.prevTo.getTime()).toBe(r.from.getTime()); expect(r.to.getTime() - r.from.getTime()).toBe(r.from.getTime() - r.prevFrom.getTime());
    expect(resolveRange({ preset: '30d' }, TZ, NOW).days).toBe(30);
    expect(resolveRange({}, TZ, NOW).preset).toBe('30d');
  });
  it('month and last month', () => {
    expect(resolveRange({ preset: 'month' }, TZ, NOW)).toMatchObject({ fromKey: '2027-03-01', toKey: '2027-03-11', days: 11 });
    expect(resolveRange({ preset: 'last_month' }, TZ, NOW)).toMatchObject({ fromKey: '2027-02-01', toKey: '2027-02-28', days: 28 });
  });
  it('custom ranges are validated', () => {
    expect(resolveRange({ from: '2027-01-01', to: '2027-01-31' }, TZ, NOW)).toMatchObject({ preset: 'custom', days: 31 });
    expect(() => resolveRange({ from: '2027-02-01', to: '2027-01-01' }, TZ, NOW)).toThrow(/not be before/);
    expect(() => resolveRange({ from: '2027-01-01', to: 'nonsense' }, TZ, NOW)).toThrow(/start and an end/);
    expect(() => resolveRange({ from: '2025-01-01', to: '2027-01-01' }, TZ, NOW)).toThrow(/a year or less/);
  });
  it('days that are not 24 hours long (daylight saving) still count as one day', () => {
    const r = resolveRange({ from: '2027-03-13', to: '2027-03-15' }, 'America/New_York', new Date('2027-03-20T12:00:00Z'));
    expect(r.days).toBe(3); expect((r.to.getTime() - r.from.getTime()) / 3_600_000).toBe(71); // 11 March 2027 is the spring-forward weekend: 14 March has 23 hours
  });
});

describe('bucketing and rates', () => {
  it('fills every day with zero, counts in local days, and ignores times outside the range', () => {
    const r = resolveRange({ from: '2027-03-10', to: '2027-03-12' }, TZ, NOW);
    expect(dayKeys(r)).toEqual(['2027-03-10', '2027-03-11', '2027-03-12']);
    const out = bucketByDay([new Date('2027-03-10T22:59:00Z'), new Date('2027-03-10T23:00:00Z'), new Date('2027-03-12T10:00:00Z'), new Date('2027-03-20T10:00:00Z')], r);
    expect(out).toEqual([{ date: '2027-03-10', count: 1 }, { date: '2027-03-11', count: 1 }, { date: '2027-03-12', count: 1 }]);
    expect(localKey(new Date('2027-03-10T23:30:00Z'), TZ)).toBe('2027-03-11');
  });
  it('a rate with nothing to divide by is null, never 0', () => {
    expect(rate(0, 0)).toBeNull(); expect(rate(1, 3)).toBe(33.3); expect(rate(0, 5)).toBe(0);
  });
  it('wording follows the business type, with owner overrides', () => {
    expect(termsFor('healthcare').customers).toBe('Patients'); expect(termsFor('real_estate').appointment).toBe('Viewing');
    expect(termsFor('nonsense').customer).toBe('Customer'); expect(termsFor('general', { customer: 'Member', customers: 'Members' }).customers).toBe('Members');
  });
});
