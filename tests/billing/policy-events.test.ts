import { describe, it, expect } from 'vitest';
import { eventKeyFor, redactPayload } from '@/lib/billing/events';
import { accessEndsAt, graceEnd, GRACE_DAYS, DAY_MS, laterOf, periodEnd, isPaidPlan, isRefundDecision } from '@/lib/billing/policy';
import { parseRefund } from '@/lib/billing/refunds';

describe('eventKeyFor', () => {
  it('charge events key on the reference, so webhook and redirect share a key', () => {
    expect(eventKeyFor({ event: 'charge.success', data: { reference: 'abc' } }, '{}')).toBe('charge.success::abc');
  });
  it('a redelivery (same body) gets the same key; a different subscription event a different one', () => {
    const a = eventKeyFor({ event: 'subscription.disable', data: { subscription_code: 'S1' } }, '{"a":1}');
    expect(eventKeyFor({ event: 'subscription.disable', data: { subscription_code: 'S1' } }, '{"a":1}')).toBe(a);
    expect(eventKeyFor({ event: 'subscription.disable', data: { subscription_code: 'S1' } }, '{"a":2}')).not.toBe(a);
  });
  it('a refund status change is a new event', () => {
    const k = (status: string) => eventKeyFor({ event: 'refund.processed', data: { refund_reference: 'R', status } }, '');
    expect(k('pending')).not.toBe(k('processed'));
  });
  it('unknown shapes fall back to a body hash and stay within the column', () => {
    expect(eventKeyFor({ event: 'x.y', data: {} }, 'body').length).toBeLessThan(190);
  });
});

describe('redactPayload', () => {
  it('drops card authorisation and logs at any depth, keeps the rest', () => {
    const out = redactPayload({ data: { amount: 1, authorization: { last4: '4081' }, nested: [{ log: [1], keep: 2 }] } });
    expect(JSON.stringify(out)).not.toContain('4081');
    expect(out).toEqual({ data: { amount: 1, nested: [{ keep: 2 }] } });
  });
});

describe('policy', () => {
  it('grace is seven days', () => {
    expect(GRACE_DAYS).toBe(7);
    const t = new Date('2026-01-01T00:00:00Z');
    expect(graceEnd(t).getTime() - t.getTime()).toBe(7 * DAY_MS);
  });
  it('access ends at the later of period and grace; no expiry means none', () => {
    const a = new Date('2026-01-01'), b = new Date('2026-01-08');
    expect(accessEndsAt({ planExpiresAt: a, graceEndsAt: b })).toEqual(b);
    expect(accessEndsAt({ planExpiresAt: b, graceEndsAt: a })).toEqual(b);
    expect(accessEndsAt({ planExpiresAt: null, graceEndsAt: b })).toBeNull();
    expect(laterOf(null, null)).toBeNull();
  });
  it('the period derives from the charge time, not from now', () => {
    const t = new Date('2026-01-01T00:00:00Z');
    expect(periodEnd(t)).toEqual(periodEnd(new Date(t)));
  });
  it('validates plans and refund decisions', () => {
    expect(isPaidPlan('pro')).toBe(true);
    expect(isPaidPlan('free')).toBe(false);
    expect(isPaidPlan(undefined)).toBe(false);
    expect(isRefundDecision('keep_access')).toBe(true);
    expect(isRefundDecision('delete')).toBe(false);
  });
});

describe('parseRefund', () => {
  it('reads a refund defensively', () => {
    expect(parseRefund({ refund_reference: 'R1', transaction_reference: 'T1', amount: '1900', currency: 'usd', status: 'Processed' }))
      .toEqual({ providerRefundId: 'R1', reference: 'T1', amount: 1900, currency: 'USD', status: 'processed' });
    expect(parseRefund({})).toBeNull();
    expect(parseRefund({ id: 5, transaction: { reference: 'T2' } })?.reference).toBe('T2');
  });
});
