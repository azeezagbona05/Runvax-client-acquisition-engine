/** Launch hardening: each test reproduces a defect found in the 2026-12-29 readiness audit and asserts the safe behaviour. */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const paystack = vi.hoisted(() => ({ disabled: [] as string[] }));
vi.mock('@/lib/paystack', async (orig) => ({
  ...(await orig<typeof import('@/lib/paystack')>()),
  initializeTransaction: vi.fn(async (p: { reference: string }) => ({ authorization_url: 'https://pay.test/x', access_code: 'x', reference: p.reference })),
  disableSubscription: vi.fn(async (code: string) => { paystack.disabled.push(code); return { message: 'ok' }; }),
}));

import { prisma } from '@/lib/prisma';
import { ensurePersonalOrg } from '@/lib/org/personal';
import { sendBatch } from '@/lib/outreachSender';
import { POST as unsubscribe } from '@/app/api/oc/unsubscribe/route';
import { GET as cron } from '@/app/api/cron/run-outreach-campaigns/route';
import { ensureBusinessAccount } from '@/lib/business/accounts';
import { startCheckout, handleBusinessEvent } from '@/lib/business/subscriptions';

import { isOptedOut } from '@/lib/optOut';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { setEmailOptOut } from '@/lib/crm/automation/optout';
import { sharedRateLimit } from '@/lib/sharedLimit';
import { sessionEnded, forgetSessionCache } from '@/lib/session';

const A = 'u_aud_a', B = 'u_aud_b';
const mailbox = (out: string[]) => ({ fromAddress: 'me@x.test', sender: { name: 'Me' }, transport: { sendMail: async (m: { to: string }) => { out.push(m.to); return { messageId: '1' }; } } }) as never;
const mkCampaign = (userId: string, orgId: string | null, extra: object = {}) => prisma.outreachCampaign.create({ data: { userId, orgId, name: 'C', subject: 's', body: 'b', status: 'running', startedAt: new Date(), ...extra } });
const mkLead = (campaignId: string, userId: string, email: string) => prisma.outreachLead.create({ data: { campaignId, userId, email, token: `tok_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(0, 32) } });

/** Removes only what this file made: the database is shared with the other suites. The cron test needs no other campaigns. */
async function clean() {
  const mine = { in: [A, B] };
  await prisma.outreachCampaign.deleteMany({});
  const accounts = (await prisma.businessAccount.findMany({ where: { ownerUserId: mine }, select: { id: true } })).map((a) => a.id);
  await prisma.billingEvent.deleteMany({ where: { accountId: { in: accounts } } });
  await prisma.billingInvoice.deleteMany({ where: { accountId: { in: accounts } } });
  await prisma.businessSubscription.deleteMany({ where: { accountId: { in: accounts } } });
  const orgs = (await prisma.organization.findMany({ where: { OR: [{ createdById: mine }, { legacyOwnerUserId: mine }] }, select: { id: true } })).map((o) => o.id);
  await prisma.crmContact.deleteMany({ where: { orgId: { in: orgs } } });
  // The organizations themselves stay (other tables hang off them); without contacts, members or campaigns they affect nothing.
  await prisma.membership.deleteMany({ where: { orgId: { in: orgs }, userId: mine, org: { kind: 'business' } } });
  await prisma.businessAccount.deleteMany({ where: { id: { in: accounts } } });
  await prisma.user.deleteMany({ where: { id: mine } });
}

beforeEach(async () => {
  await clean();
  for (const id of [A, B]) { await prisma.user.create({ data: { id, email: `${id}@aud.test`, name: id, emailVerified: new Date(), plan: 'pro' } }); await ensurePersonalOrg(id); }
  paystack.disabled.length = 0;
});
afterAll(async () => { delete process.env.BUSINESS_BILLING; delete process.env.CRON_SECRET; await clean(); await prisma.$disconnect(); });

describe('opt-out reaches every sender', () => {
  it('an outreach unsubscribe also opts the CRM contact out of automated email', async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { legacyOwnerUserId: A } });
    const c = await mkCampaign(A, org.id);
    const lead = await mkLead(c.id, A, 'person@target.test');
    const contact = await prisma.crmContact.create({ data: { orgId: org.id, email: 'person@target.test', emailNorm: 'person@target.test' } });
    await unsubscribe(new NextRequest(`http://localhost/api/oc/unsubscribe?t=${lead.token}`, { method: 'POST' }));
    expect((await prisma.outreachLead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('unsubscribed');
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: contact.id } })).emailOptOutAt).not.toBeNull();
  });
  it('a CRM unsubscribe also stops outreach campaigns', async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { legacyOwnerUserId: A } });
    await prisma.crmContact.create({ data: { orgId: org.id, email: 'p2@target.test', emailNorm: 'p2@target.test', emailOptOutAt: new Date() } });
    const c = await mkCampaign(A, org.id); await mkLead(c.id, A, 'p2@target.test');
    const sent: string[] = [];
    await sendBatch({ campaignId: c.id, userId: A, kind: 'initial' }, { mailbox: mailbox(sent), pauseMs: 0, appUrl: 'http://localhost' });
    expect(sent).toEqual([]);
  });
  it('a teammate in the same organisation cannot email someone who unsubscribed from it', async () => {
    const org = await prisma.organization.create({ data: { name: 'Team', slug: `team-${Date.now()}`, kind: 'business', createdById: A } });
    for (const u of [A, B]) await prisma.membership.create({ data: { orgId: org.id, userId: u, role: 'manager' } });
    const ca = await mkCampaign(A, org.id); const la = await mkLead(ca.id, A, 'p3@target.test');
    await unsubscribe(new NextRequest(`http://localhost/api/oc/unsubscribe?t=${la.token}`, { method: 'POST' }));
    const cb = await mkCampaign(B, org.id); await mkLead(cb.id, B, 'p3@target.test');
    const sent: string[] = [];
    await sendBatch({ campaignId: cb.id, userId: B, kind: 'initial' }, { mailbox: mailbox(sent), pauseMs: 0, appUrl: 'http://localhost' });
    expect(sent).toEqual([]);
  });
});

describe('daily campaign cron', () => {
  it('still reaches a running campaign when 60 older finished campaigns exist', async () => {
    process.env.CRON_SECRET = 'aud';
    // A weekday lunchtime, inside the default sending window.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T11:00:00Z') });
    for (let i = 0; i < 60; i++) await mkCampaign(A, null, { status: 'completed', updatedAt: new Date('2026-01-01') });
    await mkCampaign(A, null, { name: 'live one' });
    const r = await (await cron(new NextRequest('http://localhost/api/cron/run-outreach-campaigns', { headers: { authorization: 'Bearer aud' } }))).json();
    vi.useRealTimers();
    expect(r.ran).toBeGreaterThan(0);
  });
  it('a lead left mid-send by a crashed run is reported, not left stuck or sent twice', async () => {
    const c = await mkCampaign(A, null); const l = await mkLead(c.id, A, 'stuck@target.test');
    await prisma.outreachLead.update({ where: { id: l.id }, data: { status: 'sending' } });
    await prisma.$executeRaw`UPDATE OutreachLead SET createdAt = NOW() - INTERVAL 3 DAY WHERE id = ${l.id}`;
    const sent: string[] = [];
    await sendBatch({ campaignId: c.id, userId: A, kind: 'initial' }, { mailbox: mailbox(sent), pauseMs: 0, appUrl: 'http://localhost' });
    expect(sent).toEqual([]);
    const after = await prisma.outreachLead.findUniqueOrThrow({ where: { id: l.id } });
    expect([after.status, after.error]).toEqual(['failed', expect.stringContaining('interrupted')]);
  });
});

describe('monthly to annual on the same plan', () => {
  it.each([['the new renewal is reported first', true], ['the charge arrives first', false]])('switches off only the OLD renewal when %s', async (_n, createFirst) => {
    process.env.BUSINESS_BILLING = '1'; process.env.PAYSTACK_SECRET_KEY = 'x';
    await prisma.billingPlan.update({ where: { code: 'starter' }, data: { paystackPlanMonthly: 'PLN_m', paystackPlanAnnual: 'PLN_y' } });
    const accountId = await ensureBusinessAccount(A);
    const run = (type: string, data: object) => prisma.$transaction((tx) => handleBusinessEvent(tx, type, { data }, new Date()));
    const after = async (h: Awaited<ReturnType<typeof run>>) => { for (const f of h?.after ?? []) await f().catch(() => {}); };
    const pay = async (interval: 'month' | 'year') => {
      const { reference } = await startCheckout({ accountId, userId: A, email: 'a@aud.test', planCode: 'starter', interval, callbackBase: 'http://localhost' });
      const inv = await prisma.billingInvoice.findUniqueOrThrow({ where: { reference } });
      return { reference, status: 'success', amount: inv.amountKobo, currency: 'NGN', paid_at: new Date().toISOString(), customer: { customer_code: 'CUS_a' }, metadata: { kind: 'business' } };
    };
    await after(await run('charge.success', await pay('month')));
    await run('subscription.create', { subscription_code: 'SUB_old', email_token: 't1', customer: { customer_code: 'CUS_a' }, plan: { plan_code: 'PLN_m' } });
    const annual = await pay('year');
    const created = () => run('subscription.create', { subscription_code: 'SUB_new', email_token: 't2', customer: { customer_code: 'CUS_a' }, plan: { plan_code: 'PLN_y' } });
    if (createFirst) await created();
    await after(await run('charge.success', annual));
    if (!createFirst) await created();
    expect(paystack.disabled).toEqual(['SUB_old']);
    const sub = await prisma.businessSubscription.findUniqueOrThrow({ where: { accountId } });
    expect([sub.paystackSubscriptionCode, sub.paystackEmailToken, sub.nextSubscriptionCode]).toEqual(['SUB_new', 't2', null]);
  });
});

describe('opting out and back in', () => {
  it('an existing campaign unsubscribe blocks CRM automation and one-off sends, and "switch back on" lifts it', async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { legacyOwnerUserId: A } });
    const c = await mkCampaign(A, org.id); const l = await mkLead(c.id, A, 'old@target.test');
    // Recorded before this change: only the campaign lead knows.
    await prisma.outreachLead.update({ where: { id: l.id }, data: { status: 'unsubscribed', unsubscribedAt: new Date(), orgId: org.id } });
    expect(await isOptedOut({ orgId: org.id }, 'OLD@target.test')).toBe(true);
    expect((await checkRecipient(A, { email: 'old@target.test', orgId: org.id })).allowed).toBe(false);
    const contact = await prisma.crmContact.create({ data: { orgId: org.id, email: 'old@target.test', emailNorm: 'old@target.test' } });
    await setEmailOptOut(org.id, contact.id, false, A, 'staff');
    expect((await checkRecipient(A, { email: 'old@target.test', orgId: org.id })).allowed).toBe(true);
  });
});

describe('limits and sessions', () => {
  it('the shared limit holds and then resets', async () => {
    const o = { maxRequests: 2, windowMs: 60_000 };
    const key = `t:${Date.now()}`;
    expect((await sharedRateLimit(key, o)).ok).toBe(true);
    expect((await sharedRateLimit(key, o)).ok).toBe(true);
    expect((await sharedRateLimit(key, o)).ok).toBe(false);
    await prisma.rateLimitBucket.updateMany({ data: { resetAt: new Date(Date.now() - 1000) } });
    expect((await sharedRateLimit(key, o)).ok).toBe(true);
  });
  it('a password reset ends sessions that started before it', async () => {
    expect(await sessionEnded(A, Date.now())).toBe(false);
    await prisma.user.update({ where: { id: A }, data: { sessionsValidFrom: new Date() } });
    forgetSessionCache(A);
    expect(await sessionEnded(A, Date.now() - 60_000)).toBe(true);
    expect(await sessionEnded(A, undefined)).toBe(true);
    expect(await sessionEnded(A, Date.now() + 1000)).toBe(false);
  });
});
