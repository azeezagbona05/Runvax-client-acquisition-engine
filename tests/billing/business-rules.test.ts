import { describe, it, expect } from 'vitest';
import { addInterval, newPeriodEnd, priceFor, statusOf } from '@/lib/business/rules';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const sub = (o: Partial<Parameters<typeof statusOf>[0] & object> = {}) => ({ currentPeriodEnd: d('2027-01-31'), graceEndsAt: null, cancelAtPeriodEnd: false, suspendedAt: null, ...o });

describe('subscription status', () => {
  it('gives seven days of grace after the period, then restricts', () => {
    expect(statusOf(sub(), d('2027-01-30'))).toBe('active');
    expect(statusOf(sub(), d('2027-02-07'))).toBe('grace');
    expect(statusOf(sub(), d('2027-02-08'))).toBe('restricted');
  });
  it('keeps access until the paid end when cancelled, then expires', () => {
    expect(statusOf(sub({ cancelAtPeriodEnd: true }), d('2027-01-20'))).toBe('cancelled');
    expect(statusOf(sub({ cancelAtPeriodEnd: true }), d('2027-02-01'))).toBe('expired');
  });
  it('handles no subscription, a failed payment and suspension', () => {
    expect(statusOf(null)).toBe('pending');
    expect(statusOf(sub({ graceEndsAt: d('2027-02-07') }), d('2027-01-30'))).toBe('past_due');
    expect(statusOf(sub({ suspendedAt: d('2027-01-02') }), d('2027-01-03'))).toBe('restricted');
  });
});

describe('periods and prices', () => {
  it('clamps month ends', () => expect(addInterval(d('2027-01-31'), 'month')).toEqual(d('2027-02-28')));
  it('adds a renewal to the current end', () => {
    expect(newPeriodEnd({ paidAt: d('2027-03-01'), interval: 'month', priceKobo: 100, current: { end: d('2027-03-11'), samePlan: true, priceKobo: 100, interval: 'month' } })).toEqual(d('2027-04-11'));
  });
  it('carries unused time over by value on an upgrade', () => {
    expect(newPeriodEnd({ paidAt: d('2027-03-01'), interval: 'month', priceKobo: 200, current: { end: d('2027-03-11'), samePlan: false, priceKobo: 100, interval: 'month' } })).toEqual(d('2027-04-06'));
  });
  it('offers annual only when a price or discount is set', () => {
    const p = { priceMonthlyKobo: 1000, priceAnnualKobo: null, annualDiscountPct: null };
    expect(priceFor(p, 'year')).toBeNull();
    expect(priceFor({ ...p, annualDiscountPct: 25 }, 'year')).toBe(9000);
  });
});
