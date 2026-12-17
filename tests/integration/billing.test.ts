/**
 * Payment safety on a REAL disposable MySQL: the webhook and the checkout redirect go through one event inbox, so replays and
 * concurrent deliveries apply a charge exactly once, failures are retried, a failed renewal starts a 7-day grace window instead of
 * an immediate downgrade, and a refund opens a review that never changes access by itself.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

vi.mock('@/lib/paystack', async (orig) => ({
  ...(await orig<typeof import('@/lib/paystack')>()),
  amountForPlan: vi.fn(async (plan: string) => ({ amount: plan === 'agency' ? 4900 : 1900, currency: 'USD' })),
  verifyTransaction: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { verifyTransaction } from '@/lib/paystack';
import { POST as webhook } from '@/app/api/payments/webhook/route';
import { GET as verify } from '@/app/api/payments/verify/route';
import { GET as expireCron } from '@/app/api/cron/expire-plans/route';
import { processPaymentEvent } from '@/lib/billing/process';
import { decideRefund } from '@/lib/billing/refunds';
import { DAY_MS, GRACE_DAYS } from '@/lib/billing/policy';

const SECRET = 'test-paystack-secret-not-real';
const U = 'u_bill_1';
const OTHER = 'u_bill_2';
let seq = 0;

const sign = (body: string) => crypto.createHmac('sha512', SECRET).update(body).digest('hex');
const post = (ev: unknown, sig?: string) => {
  const body = JSON.stringify(ev);
  return webhook(new NextRequest('http://localhost/api/payments/webhook', { method: 'POST', body, headers: { 'x-paystack-signature': sig ?? sign(body) } }));
};
const charge = (ref: string, o: { userId?: string; plan?: string; amount?: number; currency?: string; meta?: boolean } = {}) => ({
  event: 'charge.success',
  data: { reference: ref, status: 'success', amount: o.amount ?? 1900, currency: o.currency ?? 'USD', paid_at: new Date().toISOString(), customer: { customer_code: 'CUS_x', email: 'a@b.test' },
    metadata: o.meta === false ? {} : { userId: o.userId ?? U, plan: o.plan ?? 'pro' } },
});
const user = () => prisma.user.findUniqueOrThrow({ where: { id: U } });
const refCount = (ref: string) => prisma.payment.count({ where: { reference: ref } });

beforeAll(async () => {
  process.env.PAYSTACK_SECRET_KEY = SECRET;
  process.env.CRON_SECRET = 'cron-test-secret';
  delete process.env.SMTP_HOST; delete process.env.RESEND_API_KEY;
});
beforeEach(async () => {
  await prisma.$executeRawUnsafe('DELETE FROM `PaymentRefund`');
  await prisma.$executeRawUnsafe('DELETE FROM `SubscriptionHistory`');
  await prisma.$executeRawUnsafe('DELETE FROM `PaymentEvent`');
  await prisma.$executeRawUnsafe('DELETE FROM `Payment` WHERE userId IN (?, ?)', U, OTHER);
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id IN (?, ?)', U, OTHER);
  await prisma.user.create({ data: { id: U, email: 'bill1@integration.test', plan: 'free' } });
  await prisma.user.create({ data: { id: OTHER, email: 'bill2@integration.test', plan: 'free' } });
  vi.mocked(verifyTransaction).mockReset();
});
afterAll(async () => { await prisma.$disconnect(); });

describe('webhook: signature and shape', () => {
  it('rejects a bad signature and changes nothing', async () => {
    const r = await post(charge('ref_sig_1'), 'deadbeef');
    expect(r.status).toBe(401);
    expect(await refCount('ref_sig_1')).toBe(0);
    expect(await prisma.paymentEvent.count()).toBe(0);
  });
  it('rejects a malformed body with 400', async () => {
    const body = '{not json';
    const r = await webhook(new NextRequest('http://localhost/api/payments/webhook', { method: 'POST', body, headers: { 'x-paystack-signature': sign(body) } }));
    expect(r.status).toBe(400);
  });
});

describe('charge.success applies exactly once', () => {
  it('activates the plan, records the payment, history and the event', async () => {
    const r = await post(charge(`ref_ok_${++seq}`));
    expect(r.status).toBe(200);
    const u = await user();
    expect(u.plan).toBe('pro');
    expect(u.planExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 30 * DAY_MS);
    const hist = await prisma.subscriptionHistory.findMany({ where: { userId: U } });
    expect(hist.map((h) => h.kind)).toEqual(['activated']);
    expect((await prisma.paymentEvent.findFirstOrThrow()).status).toBe('processed');
  });

  it('replaying the same webhook 10 times changes nothing after the first', async () => {
    const ev = charge(`ref_replay_${++seq}`);
    await post(ev);
    const first = await user();
    for (let i = 0; i < 9; i++) expect((await post(ev)).status).toBe(200);
    const after = await user();
    expect(after.planExpiresAt!.getTime()).toBe(first.planExpiresAt!.getTime());
    expect(await refCount(ev.data.reference)).toBe(1);
    expect(await prisma.subscriptionHistory.count({ where: { userId: U } })).toBe(1);
    expect(await prisma.paymentEvent.count()).toBe(1);
  });

  it('concurrent deliveries of one charge apply it once', async () => {
    const ev = charge(`ref_conc_${++seq}`);
    const rs = await Promise.all(Array.from({ length: 6 }, () => post(ev)));
    expect(rs.every((r) => r.status === 200 || r.status === 500)).toBe(true);
    // Make sure a loser that saw "busy" is settled, then check the end state.
    const row = await prisma.paymentEvent.findFirstOrThrow();
    await processPaymentEvent(row.id);
    expect(await refCount(ev.data.reference)).toBe(1);
    expect(await prisma.subscriptionHistory.count({ where: { userId: U } })).toBe(1);
  });

  it('a renewal without our metadata is matched by customer code and keeps the current plan', async () => {
    await prisma.user.update({ where: { id: U }, data: { plan: 'agency', planExpiresAt: new Date(Date.now() + 2 * DAY_MS), paystackCustomerCode: 'CUS_x' } });
    await post(charge(`ref_ren_${++seq}`, { meta: false, amount: 4900 }));
    const u = await user();
    expect(u.plan).toBe('agency');
    expect(u.planExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 30 * DAY_MS);
    expect((await prisma.subscriptionHistory.findFirstOrThrow({ where: { userId: U } })).kind).toBe('renewed');
  });

  it('holds an underpaid charge for review and applies it only on an admin override', async () => {
    await post(charge(`ref_low_${++seq}`, { amount: 100 }));
    expect((await user()).plan).toBe('free');
    const ev = await prisma.paymentEvent.findFirstOrThrow();
    expect(ev.status).toBe('ignored');
    expect(ev.note).toBe('amount_mismatch');
    await prisma.paymentEvent.update({ where: { id: ev.id }, data: { status: 'failed', attempts: 0 } });
    await processPaymentEvent(ev.id, { override: true });
    expect((await user()).plan).toBe('pro');
  });

  it('never defaults an unknown plan to pro, and ignores an unresolvable user', async () => {
    await post(charge(`ref_plan_${++seq}`, { plan: 'enterprise-free' }));
    expect((await user()).plan).toBe('free');
    await post(charge(`ref_nouser_${++seq}`, { userId: 'nobody' }));
    expect(await prisma.payment.count({ where: { userId: 'nobody' } })).toBe(0);
  });

  it('a reference already owned by another user is not re-applied to someone else', async () => {
    const ref = `ref_own_${++seq}`;
    await post(charge(ref, { userId: U }));
    await post({ ...charge(ref, { userId: OTHER }), event: 'charge.success', data: { ...charge(ref, { userId: OTHER }).data, status: 'success' } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: OTHER } })).plan).toBe('free');
  });
});

describe('payments/verify redirect', () => {
  const call = (ref: string) => verify(new NextRequest(`http://localhost/api/payments/verify?reference=${ref}`));
  const txFor = (ref: string, amount = 1900) => ({ status: 'success', reference: ref, amount, currency: 'USD', paid_at: new Date().toISOString(), customer: { email: 'a@b.test', customer_code: 'CUS_x' }, metadata: { userId: U, plan: 'pro' } });

  it('replaying the redirect URL does not extend the plan', async () => {
    const ref = `ref_vfy_${++seq}`;
    vi.mocked(verifyTransaction).mockResolvedValue(txFor(ref) as never);
    expect((await call(ref)).headers.get('location')).toContain('/dashboard?upgraded=1');
    const first = (await user()).planExpiresAt!.getTime();
    await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 4; i++) await call(ref);
    expect((await user()).planExpiresAt!.getTime()).toBe(first);
    expect(await prisma.subscriptionHistory.count({ where: { userId: U } })).toBe(1);
  });

  it('the webhook and the redirect for one charge apply it once', async () => {
    const ref = `ref_both_${++seq}`;
    vi.mocked(verifyTransaction).mockResolvedValue(txFor(ref) as never);
    await Promise.all([call(ref), post(charge(ref))]);
    await call(ref);
    expect(await refCount(ref)).toBe(1);
    expect(await prisma.subscriptionHistory.count({ where: { userId: U } })).toBe(1);
  });

  it('rejects a malformed reference and an unsuccessful charge', async () => {
    expect((await call('x%20y')).headers.get('location')).toContain('error=invalid_reference');
    vi.mocked(verifyTransaction).mockResolvedValue({ ...txFor('ref_bad_1'), status: 'failed' } as never);
    expect((await call('ref_bad_1')).headers.get('location')).toContain('error=payment_failed');
    expect((await user()).plan).toBe('free');
  });

  it('does not upgrade for an underpaid charge', async () => {
    vi.mocked(verifyTransaction).mockResolvedValue(txFor('ref_cheap_1', 100) as never);
    expect((await call('ref_cheap_1')).headers.get('location')).toContain('error=amount_mismatch');
    expect((await user()).plan).toBe('free');
  });
});

describe('failure, retry and grace', () => {
  it('a processing failure returns 500, keeps the event, and a retry succeeds', async () => {
    const ref = `ref_retry_${++seq}`;
    const spy = vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('db blip') as never);
    const r1 = await post(charge(ref));
    expect(r1.status).toBe(500);
    spy.mockRestore();
    expect((await prisma.paymentEvent.findFirstOrThrow()).status).toBe('failed');
    expect((await user()).plan).toBe('free');
    const r2 = await post(charge(ref)); // Paystack's redelivery
    expect(r2.status).toBe(200);
    expect((await user()).plan).toBe('pro');
  });

  it('a failed renewal starts a grace window and does not downgrade', async () => {
    await prisma.user.update({ where: { id: U }, data: { plan: 'pro', planExpiresAt: new Date(Date.now() + DAY_MS), paystackSubscriptionCode: 'SUB_g1' } });
    await post({ event: 'invoice.payment_failed', data: { invoice_code: 'INV_1', subscription_code: 'SUB_g1' } });
    const u = await user();
    expect(u.plan).toBe('pro');
    expect(u.graceEndsAt!.getTime()).toBeGreaterThan(Date.now() + (GRACE_DAYS - 0.1) * DAY_MS);
    const kinds = (await prisma.subscriptionHistory.findMany({ where: { userId: U } })).map((h) => h.kind).sort();
    expect(kinds).toEqual(['grace_started', 'payment_failed']);
  });

  it('a successful charge during grace clears it', async () => {
    await prisma.user.update({ where: { id: U }, data: { plan: 'pro', planExpiresAt: new Date(Date.now() - DAY_MS), graceEndsAt: new Date(Date.now() + 3 * DAY_MS) } });
    await post(charge(`ref_grace_${++seq}`));
    const u = await user();
    expect(u.graceEndsAt).toBeNull();
    expect(u.planExpiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  const cron = () => expireCron(new NextRequest('http://localhost/api/cron/expire-plans', { headers: { authorization: 'Bearer cron-test-secret' } }));

  it('the cron keeps a user in grace, and downgrades only when grace has run out', async () => {
    await prisma.user.update({ where: { id: U }, data: { plan: 'pro', planExpiresAt: new Date(Date.now() - 2 * DAY_MS), graceEndsAt: new Date(Date.now() + 2 * DAY_MS) } });
    await cron();
    expect((await user()).plan).toBe('pro');
    await prisma.user.update({ where: { id: U }, data: { graceEndsAt: new Date(Date.now() - 1000) } });
    await cron();
    const u = await user();
    expect(u.plan).toBe('free');
    expect(u.graceEndsAt).toBeNull();
    expect((await prisma.subscriptionHistory.findMany({ where: { userId: U, kind: 'expired' } })).length).toBe(1);
  });

  it('a user with no grace and an expired period is downgraded as before', async () => {
    await prisma.user.update({ where: { id: U }, data: { plan: 'pro', planExpiresAt: new Date(Date.now() - DAY_MS) } });
    await cron();
    expect((await user()).plan).toBe('free');
  });
});

describe('refunds are reviewed, never automatic', () => {
  const refundEvent = (id: string, status = 'pending') => ({ event: 'refund.processed', data: { refund_reference: id, transaction_reference: 'ref_rf_1', amount: 1900, currency: 'USD', status } });
  beforeEach(async () => {
    await post(charge('ref_rf_1'));
  });

  it('a refund event opens a review and leaves access untouched', async () => {
    await post(refundEvent('RF_1'));
    expect((await user()).plan).toBe('pro');
    const r = await prisma.paymentRefund.findFirstOrThrow();
    expect(r.reviewStatus).toBe('pending_review');
    expect(r.userId).toBe(U);
    // Redelivery and a later status do not create a second review or decide anything.
    await post(refundEvent('RF_1'));
    await post(refundEvent('RF_1', 'processed'));
    expect(await prisma.paymentRefund.count()).toBe(1);
    expect((await prisma.paymentRefund.findFirstOrThrow()).providerStatus).toBe('processed');
    expect((await user()).plan).toBe('pro');
  });

  it('keep_access records the decision and changes nothing', async () => {
    await post(refundEvent('RF_2'));
    const r = await prisma.paymentRefund.findFirstOrThrow();
    const d = await decideRefund(r.id, { decision: 'keep_access', adminEmail: 'admin@test', note: 'goodwill' });
    expect(d.ok).toBe(true);
    expect((await user()).plan).toBe('pro');
  });

  it('revoke_access downgrades once; repeating is a no-op; the opposite decision is refused', async () => {
    await post(refundEvent('RF_3'));
    const r = await prisma.paymentRefund.findFirstOrThrow();
    const d1 = await decideRefund(r.id, { decision: 'revoke_access', adminEmail: 'admin@test' });
    expect(d1).toMatchObject({ ok: true, repeated: false });
    expect((await user()).plan).toBe('free');
    const d2 = await decideRefund(r.id, { decision: 'revoke_access', adminEmail: 'admin@test' });
    expect(d2).toMatchObject({ ok: true, repeated: true });
    const d3 = await decideRefund(r.id, { decision: 'keep_access', adminEmail: 'admin@test' });
    expect(d3).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await prisma.subscriptionHistory.count({ where: { userId: U, kind: 'access_revoked_after_refund' } })).toBe(1);
  });

  it('concurrent opposing decisions: exactly one wins', async () => {
    await post(refundEvent('RF_4'));
    const r = await prisma.paymentRefund.findFirstOrThrow();
    const [a, b] = await Promise.all([
      decideRefund(r.id, { decision: 'keep_access', adminEmail: 'a@test' }),
      decideRefund(r.id, { decision: 'revoke_access', adminEmail: 'b@test' }),
    ]);
    expect([a.ok, b.ok].filter(Boolean).length).toBe(1);
  });
});
