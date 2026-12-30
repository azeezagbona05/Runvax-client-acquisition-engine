/** The daily comparison with Paystack raises possible double charges and changes nothing. */
import { describe, it, expect, afterAll, vi } from 'vitest';

const live = vi.hoisted(() => ({ codes: ['SUB_a', 'SUB_b'], alerts: [] as string[] }));
vi.mock('@/lib/paystack', async (orig) => ({ ...(await orig<typeof import('@/lib/paystack')>()), activeSubscriptions: vi.fn(async () => live.codes) }));
vi.mock('@/lib/ops', () => ({ alertOps: vi.fn(async (_k: string, subject: string) => { live.alerts.push(subject); }) }));

import { prisma } from '@/lib/prisma';
import { ensureBusinessAccount } from '@/lib/business/accounts';
import { reconcileSubscriptions } from '@/lib/business/reconcile';

const U = 'u_recon';
afterAll(async () => { delete process.env.PAYSTACK_SECRET_KEY; await prisma.businessSubscription.deleteMany({}); await prisma.$disconnect(); });

describe('reconcileSubscriptions', () => {
  it('flags two renewing subscriptions, and a cancelled one still renewing; stays quiet for one healthy one', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'x';
    await prisma.businessSubscription.deleteMany({});
    await prisma.user.upsert({ where: { id: U }, create: { id: U, email: `${U}@t.test` }, update: {} });
    const accountId = await ensureBusinessAccount(U);
    const plan = await prisma.billingPlan.findUniqueOrThrow({ where: { code: 'starter' } });
    await prisma.businessSubscription.create({ data: { accountId, planId: plan.id, limits: {}, paystackCustomerCode: 'CUS_r' } });
    expect(await reconcileSubscriptions()).toEqual({ checked: 1, flagged: 1 });
    live.codes = ['SUB_a'];
    expect(await reconcileSubscriptions()).toEqual({ checked: 1, flagged: 0 });
    await prisma.businessSubscription.update({ where: { accountId }, data: { cancelAtPeriodEnd: true } });
    expect(await reconcileSubscriptions()).toEqual({ checked: 1, flagged: 1 });
    expect(live.alerts).toHaveLength(2);
  });
});
