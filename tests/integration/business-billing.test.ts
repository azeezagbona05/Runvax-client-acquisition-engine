/** Business Accounts on a REAL disposable MySQL: organisation limits (including races), verified payments, replays, downgrades and isolation. */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_biz_a' }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: vi.fn(async () => ({ ok: true, userId: authed.userId })), requireUser: vi.fn() }));
vi.mock('@/lib/paystack', async (orig) => ({
  ...(await orig<typeof import('@/lib/paystack')>()),
  initializeTransaction: vi.fn(async (p: { reference: string }) => ({ authorization_url: 'https://pay.test/x', access_code: 'x', reference: p.reference })),
  disableSubscription: vi.fn(async () => ({ message: 'ok' })),
}));

import { prisma } from '@/lib/prisma';
import { ensureBusinessAccount } from '@/lib/business/accounts';
import { createAccountOrg, updateAccountOrg } from '@/lib/business/orgs';
import { scheduleDowngrade, startCheckout } from '@/lib/business/subscriptions';
import { adminAct } from '@/lib/business/admin';
import { ensurePersonalOrg } from '@/lib/org/personal';
import { requireOrg } from '@/lib/org/context';
import { GET as overview } from '@/app/api/billing/business/route';
import { POST as webhook } from '@/app/api/payments/webhook/route';

const A = 'u_biz_a', B = 'u_biz_b';
const SECRET = 'test-paystack-secret-not-real';
const post = (ev: unknown) => {
  const body = JSON.stringify(ev);
  return webhook(new NextRequest('http://localhost/api/payments/webhook', { method: 'POST', body, headers: { 'x-paystack-signature': crypto.createHmac('sha512', SECRET).update(body).digest('hex') } }));
};
const charge = (reference: string, amount: number, currency = 'NGN') => ({ event: 'charge.success', data: { reference, status: 'success', amount, currency, paid_at: new Date().toISOString(), customer: { customer_code: 'CUS_biz' }, metadata: { kind: 'business' } } });

async function wipe() {
  for (const t of ['BillingEvent', 'BillingInvoice', 'BusinessSubscription', 'BusinessAccountMember', 'BusinessAccount', 'PaymentEvent', 'OrgAuditLog', 'Invitation', 'OrganizationSettings', 'Membership', 'Organization']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``);
  await prisma.user.deleteMany({ where: { id: { in: [A, B] } } });
}
// The plans are rows inserted by migration 65. A database built with `prisma db push` has the tables but not the rows.
const seedPlans = readFileSync('prisma/migrations/65_business_billing/migration.sql', 'utf8').match(/INSERT INTO `BillingPlan`[^;]*;/)![0].replace('INSERT', 'INSERT IGNORE');
beforeAll(async () => { await prisma.$executeRawUnsafe(seedPlans); });
beforeEach(async () => {
  process.env.BUSINESS_BILLING = '1';
  process.env.PAYSTACK_SECRET_KEY = SECRET;
  delete process.env.SMTP_HOST; delete process.env.RESEND_API_KEY;
  await wipe();
  for (const id of [A, B]) { await prisma.user.create({ data: { id, email: `${id}@biz.test`, name: id, emailVerified: new Date() } }); await ensurePersonalOrg(id); }
  authed.userId = A;
});
afterAll(async () => { await wipe(); delete process.env.BUSINESS_BILLING; await prisma.$disconnect(); });

async function subscribe(userId: string, planCode: string) {
  const accountId = await ensureBusinessAccount(userId);
  const { reference } = await startCheckout({ accountId, userId, email: `${userId}@biz.test`, planCode, interval: 'month', callbackBase: 'http://localhost' });
  const inv = await prisma.billingInvoice.findUniqueOrThrow({ where: { reference } });
  await post(charge(reference, inv.amountKobo));
  return { accountId, reference, amount: inv.amountKobo };
}
const orgCount = (accountId: string) => prisma.organization.count({ where: { businessAccountId: accountId, status: { not: 'closed' } } });
const end = async (accountId: string) => (await prisma.businessSubscription.findUniqueOrThrow({ where: { accountId } })).currentPeriodEnd!.getTime();

describe('organisation allowance', () => {
  it.each([['starter', 1], ['growth', 2], ['business', 5]])('%s allows %i and no more', async (plan, max) => {
    const { accountId } = await subscribe(A, plan);
    for (let i = 1; i < max; i++) expect((await createAccountOrg(A, `Org ${i}`)).ok).toBe(true);
    const over = await createAccountOrg(A, 'One too many');
    expect(over).toMatchObject({ ok: false, code: 'ORG_LIMIT', limit: max, used: max });
    expect(await orgCount(accountId)).toBe(max);
  });
  it('cannot be exceeded by simultaneous requests', async () => {
    const { accountId } = await subscribe(A, 'growth');
    const results = await Promise.all([1, 2, 3, 4].map((i) => createAccountOrg(A, `Race ${i}`)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await orgCount(accountId)).toBe(2);
  });
  it('needs a paid subscription', async () => expect(await createAccountOrg(A, 'Free')).toMatchObject({ ok: false, code: 'NO_SUBSCRIPTION' }));
});

describe('payments', () => {
  it('applies one charge once, however often it arrives', async () => {
    const { accountId, reference, amount } = await subscribe(A, 'starter');
    const first = await end(accountId);
    await post(charge(reference, amount)); await post(charge(reference, amount));
    expect(await end(accountId)).toBe(first);
    expect(await prisma.billingInvoice.count({ where: { accountId, status: 'paid' } })).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: A } })).plan).toBe('pro');
  });
  it.each([['short amount', 100, 'NGN'], ['wrong currency', 2900000, 'USD']])('refuses a %s', async (_n, amount, currency) => {
    const accountId = await ensureBusinessAccount(A);
    const { reference } = await startCheckout({ accountId, userId: A, email: 'a@biz.test', planCode: 'starter', interval: 'month', callbackBase: 'http://localhost' });
    await post(charge(reference, amount, currency));
    expect(await prisma.businessSubscription.count({ where: { accountId } })).toBe(0);
  });
  it('does nothing for a business reference it never issued', async () => {
    await post(charge('rvxb_forged_reference', 19900000));
    expect(await prisma.businessSubscription.count()).toBe(0);
  });
});

describe('auto-renewal', () => {
  const created = { event: 'subscription.create', data: { subscription_code: 'SUB_new', email_token: 'tok', plan: { plan_code: 'PLN_test_starter' }, customer: { customer_code: 'CUS_biz' } } };
  it('keeps the subscription for the account even when it is reported before the first charge', async () => {
    await prisma.billingPlan.update({ where: { code: 'starter' }, data: { paystackPlanMonthly: 'PLN_test_starter' } });
    try {
      expect((await post(created)).status).toBe(500);
      const { accountId } = await subscribe(A, 'starter');
      expect((await post(created)).status).toBe(200);
      expect((await prisma.businessSubscription.findUniqueOrThrow({ where: { accountId } })).paystackSubscriptionCode).toBe('SUB_new');
      expect((await prisma.user.findUniqueOrThrow({ where: { id: A } })).paystackSubscriptionCode).toBeNull();
      await expect(startCheckout({ accountId, userId: A, email: 'a@biz.test', planCode: 'starter', interval: 'month', callbackBase: 'http://localhost' })).rejects.toMatchObject({ status: 409 });
    } finally { await prisma.billingPlan.update({ where: { code: 'starter' }, data: { paystackPlanMonthly: null } }); }
  });
});

describe('downgrade and restriction', () => {
  it('asks which to keep, changes nothing until paid, then makes the rest read-only without deleting', async () => {
    const { accountId } = await subscribe(A, 'business');
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) { const r = await createAccountOrg(A, `O${i}`); if (r.ok) ids.push(r.organization.id); }
    await expect(scheduleDowngrade(accountId, A, 'growth', [])).rejects.toMatchObject({ code: 'CHOOSE_ORGS' });
    const personal = (await prisma.organization.findUniqueOrThrow({ where: { legacyOwnerUserId: A } })).id;
    await scheduleDowngrade(accountId, A, 'growth', [personal, ids[0]]);
    expect(await prisma.organization.count({ where: { planRestricted: true } })).toBe(0);
    await prisma.businessSubscription.update({ where: { accountId }, data: { currentPeriodEnd: new Date(Date.now() + 86_400_000) } });
    const { reference } = await startCheckout({ accountId, userId: A, email: 'a@biz.test', planCode: 'growth', interval: 'month', callbackBase: 'http://localhost' });
    await post(charge(reference, 7900000));
    expect(await prisma.organization.count({ where: { businessAccountId: accountId } })).toBe(4);
    expect((await prisma.organization.findMany({ where: { planRestricted: true }, select: { id: true } })).map((o) => o.id).sort()).toEqual(ids.slice(1).sort());
    const write = await requireOrg(new NextRequest('http://localhost/x', { method: 'POST', headers: { 'x-org-id': ids[1] } }));
    expect(write.ok ? 200 : write.response.status).toBe(402);
    expect((await requireOrg(new NextRequest('http://localhost/x', { headers: { 'x-org-id': ids[1] } }))).ok).toBe(true);
    await subscribe(A, 'business');
    expect(await prisma.organization.count({ where: { planRestricted: true } })).toBe(0);
  });
});

describe('access and administration', () => {
  it('does not show or change another account', async () => {
    const { accountId } = await subscribe(A, 'growth');
    authed.userId = B;
    const res = await overview(new NextRequest(`http://localhost/api/billing/business?accountId=${accountId}`)) as NextResponse;
    expect(res.status).toBe(403);
    const orgA = (await prisma.organization.findUniqueOrThrow({ where: { legacyOwnerUserId: A } })).id;
    expect(await updateAccountOrg(await ensureBusinessAccount(B), B, orgA, { name: 'Taken' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
  it('records a grant as an adjustment, never as a payment', async () => {
    const accountId = await ensureBusinessAccount(B);
    await expect(adminAct({ accountId, action: 'assign_plan', planCode: 'growth', days: 30, reason: '', adminEmail: 'admin@x.test' })).rejects.toThrow();
    await adminAct({ accountId, action: 'assign_plan', planCode: 'growth', days: 30, reason: 'Pilot partner', adminEmail: 'admin@x.test' });
    expect(await prisma.billingInvoice.count({ where: { accountId } })).toBe(0);
    expect(await prisma.billingEvent.count({ where: { accountId, action: 'admin.assign_plan' } })).toBe(1);
    expect((await createAccountOrg(B, 'Second')).ok).toBe(true);
  });
});
