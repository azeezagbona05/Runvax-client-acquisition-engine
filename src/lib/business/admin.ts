/** Super Admin reads and actions. Every change needs a reason and is recorded. None of them can create a payment. */
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ensureBusinessAccount } from './accounts';
import { usage } from './entitlements';
import { BillingError, setCancel } from './subscriptions';
import { lapsed, limitsOf, monthlyValue, statusOf, type Status } from './rules';

export async function adminOverview(q = '') {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [subs, accounts, plans, totalAccounts, paid, attempts, orgs, newSubs] = await Promise.all([
    prisma.businessSubscription.findMany({ include: { plan: { select: { name: true } } } }),
    prisma.businessAccount.findMany({ where: q ? { OR: [{ name: { contains: q } }, { id: q }] } : {}, include: { subscription: { include: { plan: { select: { name: true } } } } }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.billingPlan.findMany({ orderBy: { sortOrder: 'asc' } }),
    prisma.businessAccount.count(),
    prisma.billingInvoice.groupBy({ by: ['planName'], where: { status: 'paid' }, _sum: { amountKobo: true }, _count: true }),
    prisma.billingInvoice.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { account: { select: { name: true } } } }),
    prisma.organization.groupBy({ by: ['businessAccountId'], where: { businessAccountId: { not: null }, status: { not: 'closed' } }, _count: true }),
    prisma.billingEvent.count({ where: { action: 'subscription.created', createdAt: { gte: since } } }),
  ]);
  const events = await prisma.paymentEvent.findMany({ where: { reference: { in: attempts.map((a) => a.reference) } }, select: { id: true, reference: true, status: true, attempts: true, note: true } });
  const emails = await prisma.user.findMany({ where: { id: { in: accounts.map((a) => a.ownerUserId) } }, select: { id: true, email: true } });
  const counts: Record<Status, number> = { pending: 0, active: 0, past_due: 0, grace: 0, restricted: 0, cancelled: 0, expired: 0 };
  let mrrKobo = 0;
  for (const s of subs) {
    const st = statusOf(s);
    counts[st]++;
    // MRR: what renewing subscribers pay per month (annual ÷ 12). Admin grants (price 0) and cancelled plans do not count.
    if (st === 'active' || st === 'past_due' || st === 'grace') mrrKobo += monthlyValue(s.priceKobo, s.interval);
  }
  // Success rate: of checkouts that reached an outcome, the share that was paid.
  const [ok, bad] = await Promise.all([prisma.billingInvoice.count({ where: { status: { in: ['paid', 'refunded'] } } }), prisma.billingInvoice.count({ where: { status: 'failed' } })]);
  const orgsByPlan: Record<string, number> = {};
  const planOf = new Map(subs.map((s) => [s.accountId, s.plan.name]));
  for (const o of orgs) { const p = planOf.get(o.businessAccountId!) ?? 'No plan'; orgsByPlan[p] = (orgsByPlan[p] ?? 0) + o._count; }
  return {
    metrics: { totalAccounts, counts, mrrKobo, arrKobo: mrrKobo * 12, newSubscriptions30d: newSubs, failedPayments: bad, successRate: ok + bad ? ok / (ok + bad) : null, revenueByPlan: paid.map((p) => ({ plan: p.planName, kobo: p._sum.amountKobo ?? 0, payments: p._count })), orgsByPlan },
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, owner: emails.find((e) => e.id === a.ownerUserId)?.email ?? null, plan: a.subscription?.plan.name ?? null, status: statusOf(a.subscription), periodEnd: a.subscription?.currentPeriodEnd ?? null, createdAt: a.createdAt })),
    plans,
    payments: attempts.map((i) => ({ id: i.id, account: i.account.name, accountId: i.accountId, plan: i.planName, interval: i.interval, amountKobo: i.amountKobo, currency: i.currency, status: i.status, reference: i.reference, date: i.paidAt ?? i.createdAt, event: events.find((e) => e.reference === i.reference) ?? null })),
  };
}

export async function adminAccount(accountId: string) {
  const a = await prisma.businessAccount.findUnique({ where: { id: accountId }, include: { subscription: { include: { plan: true } }, members: true, invoices: { orderBy: { createdAt: 'desc' }, take: 100 }, events: { orderBy: { createdAt: 'desc' }, take: 100 } } });
  if (!a) return null;
  const [people, organizations, used] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: a.members.map((m) => m.userId) } }, select: { id: true, email: true, name: true } }),
    prisma.organization.findMany({ where: { businessAccountId: accountId }, select: { id: true, name: true, kind: true, status: true, planRestricted: true, createdAt: true, _count: { select: { memberships: true } } } }),
    usage(prisma, accountId),
  ]);
  const s = a.subscription;
  return {
    account: { id: a.id, name: a.name, createdAt: a.createdAt },
    members: a.members.map((m) => ({ role: m.role, email: people.find((p) => p.id === m.userId)?.email ?? null })),
    subscription: s && { planName: s.plan.name, planCode: s.plan.code, status: statusOf(s), interval: s.interval, priceKobo: s.priceKobo, limits: s.limits, periodEnd: s.currentPeriodEnd, graceEndsAt: s.graceEndsAt, cancelAtPeriodEnd: s.cancelAtPeriodEnd, suspended: !!s.suspendedAt },
    organizations, usage: used, invoices: a.invoices, events: a.events,
  };
}

export type AdminAction = 'assign_plan' | 'extend' | 'discount' | 'suspend' | 'reactivate' | 'cancel' | 'note';
export async function adminAct(a: { accountId: string; action: AdminAction; reason: string; adminEmail: string; planCode?: string; days?: number; priceKobo?: number }) {
  const reason = a.reason.trim().slice(0, 500);
  if (reason.length < 5) throw new BillingError('Give a reason of at least 5 characters.');
  const sub = await prisma.businessSubscription.findUnique({ where: { accountId: a.accountId }, include: { plan: true } });
  const data: Prisma.InputJsonObject = {};
  const days = Math.floor(a.days ?? 0);
  if ((a.action === 'extend' || (a.action === 'assign_plan' && !sub?.currentPeriodEnd)) && !(days >= 1 && days <= 366)) throw new BillingError('Enter between 1 and 366 days.');
  const later = (from: Date | null | undefined) => new Date(Math.max(Date.now(), from?.getTime() ?? 0) + days * 86_400_000);

  switch (a.action) {
    case 'assign_plan': {
      const plan = await prisma.billingPlan.findUnique({ where: { code: a.planCode ?? '' } });
      if (!plan) throw new BillingError('Unknown plan.', 404);
      // A grant: price 0, so it is never counted as revenue. Any provider auto-renewal is stopped first.
      if (sub?.paystackSubscriptionCode) await setCancel(a.accountId, 'admin', a.adminEmail, true, reason);
      const change = { planId: plan.id, priceKobo: 0, limits: limitsOf(plan) as unknown as Prisma.InputJsonValue, currentPeriodEnd: days ? later(sub?.currentPeriodEnd) : sub!.currentPeriodEnd, graceEndsAt: null, cancelAtPeriodEnd: false, paystackSubscriptionCode: null, pendingPlanId: null, pendingKeepOrgIds: [] };
      await prisma.businessSubscription.upsert({ where: { accountId: a.accountId }, create: { accountId: a.accountId, ...change }, update: change });
      // More room: nothing should stay restricted if it all fits. If it does not fit, the owner is asked; nothing is chosen for them.
      if (await prisma.organization.count({ where: { businessAccountId: a.accountId, status: { not: 'closed' } } }) <= plan.maxOrganizations) await prisma.organization.updateMany({ where: { businessAccountId: a.accountId }, data: { planRestricted: false } });
      Object.assign(data, { plan: plan.name, days });
      break;
    }
    case 'extend':
      if (!sub) throw new BillingError('Assign a plan first.');
      await prisma.businessSubscription.update({ where: { accountId: a.accountId }, data: { currentPeriodEnd: later(sub.currentPeriodEnd), graceEndsAt: null } });
      Object.assign(data, { days });
      break;
    case 'discount': {
      // The price used for the next renewal made through RUNVAX checkout. Provider auto-renewal has its own fixed amount, so it is stopped.
      const price = Math.floor(a.priceKobo ?? 0);
      if (!sub || price < 100) throw new BillingError('Enter the new price in naira for an account that has a plan.');
      if (sub.paystackSubscriptionCode) { await setCancel(a.accountId, 'admin', a.adminEmail, true, reason); await setCancel(a.accountId, 'admin', a.adminEmail, false, reason); }
      await prisma.businessSubscription.update({ where: { accountId: a.accountId }, data: { priceKobo: price, paystackSubscriptionCode: null } });
      Object.assign(data, { from: sub.priceKobo, to: price });
      break;
    }
    case 'suspend': case 'reactivate':
      if (!sub) throw new BillingError('There is no subscription.');
      await prisma.businessSubscription.update({ where: { accountId: a.accountId }, data: { suspendedAt: a.action === 'suspend' ? new Date() : null } });
      break;
    case 'cancel': await setCancel(a.accountId, 'admin', a.adminEmail, true, reason); break;
    case 'note': break;
    default: throw new BillingError('Unknown action.');
  }
  await prisma.billingEvent.create({ data: { accountId: a.accountId, action: `admin.${a.action}`, actorType: 'admin', actorId: a.adminEmail, reason, data } });
  await prisma.adminAuditLog.create({ data: { actorEmail: a.adminEmail, action: `billing_${a.action}`, title: `Business account ${a.accountId}: ${a.action}`, detail: reason } });
  // The owner's personal plan level follows the grant or suspension.
  const now = await prisma.businessSubscription.findUnique({ where: { accountId: a.accountId }, include: { plan: true, account: true } });
  if (now?.currentPeriodEnd) {
    const st = statusOf(now);
    if (!lapsed(st)) await prisma.user.updateMany({ where: { id: now.account.ownerUserId, plan: 'free' }, data: { plan: now.plan.appPlan, planExpiresAt: now.currentPeriodEnd } });
    else if (a.action === 'suspend') await prisma.user.updateMany({ where: { id: now.account.ownerUserId, plan: now.plan.appPlan, planExpiresAt: now.currentPeriodEnd }, data: { plan: 'free', planExpiresAt: null, graceEndsAt: null } });
  }
}

export interface PlanInput { code?: string; name?: string; description?: string; priceMonthlyKobo?: number | null; priceAnnualKobo?: number | null; annualDiscountPct?: number | null; maxOrganizations?: number; maxTeamSeats?: number | null; maxAgents?: number | null; maxWebsites?: number | null; appPlan?: string; isActive?: boolean; isPublic?: boolean; isRecommended?: boolean; isEnterprise?: boolean; paystackPlanMonthly?: string | null; paystackPlanAnnual?: string | null }

/** Create or edit a plan. Existing subscriptions keep the price and limits they copied when they bought. */
export async function savePlan(input: PlanInput, adminEmail: string) {
  const code = (input.code ?? '').trim().toLowerCase();
  if (!/^[a-z0-9-]{2,32}$/.test(code)) throw new BillingError('The plan code is 2–32 letters, numbers or dashes.');
  const whole = (v: unknown, min: number, max: number, label: string) => {
    if (v === null || v === undefined || v === '') return null;
    if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new BillingError(`${label} is out of range.`);
    return v as number;
  };
  const max = 2_000_000_000;
  const orgs = whole(input.maxOrganizations, 1, 10_000, 'Organisation limit');
  if (!orgs || !input.name?.trim()) throw new BillingError('A name and an organisation limit are required.');
  const data = {
    name: input.name.trim().slice(0, 80), description: input.description?.trim().slice(0, 300) || null,
    priceMonthlyKobo: whole(input.priceMonthlyKobo, 100, max, 'Monthly price'), priceAnnualKobo: whole(input.priceAnnualKobo, 100, max, 'Annual price'),
    annualDiscountPct: whole(input.annualDiscountPct, 0, 90, 'Annual discount'), maxOrganizations: orgs,
    maxTeamSeats: whole(input.maxTeamSeats, 1, 100_000, 'Team limit'), maxAgents: whole(input.maxAgents, 0, 100_000, 'AI employee limit'), maxWebsites: whole(input.maxWebsites, 0, 100_000, 'Website limit'),
    appPlan: ['free', 'pro', 'agency'].includes(input.appPlan ?? '') ? input.appPlan! : 'pro',
    isActive: input.isActive !== false, isPublic: input.isPublic !== false, isRecommended: !!input.isRecommended, isEnterprise: !!input.isEnterprise,
    paystackPlanMonthly: input.paystackPlanMonthly?.trim().slice(0, 64) || null, paystackPlanAnnual: input.paystackPlanAnnual?.trim().slice(0, 64) || null,
  };
  const plan = await prisma.billingPlan.upsert({ where: { code }, create: { code, ...data }, update: data });
  await prisma.adminAuditLog.create({ data: { actorEmail: adminEmail, action: 'billing_plan_saved', title: `Saved plan ${plan.name}`, detail: JSON.stringify(data).slice(0, 2000) } });
  return plan;
}

/** Creates accounts for people who already own organisations, so the directory is complete. Changes nobody's plan or access. */
export async function backfillAccounts(limit = 200) {
  const orgs = await prisma.organization.findMany({ where: { businessAccountId: null, createdById: { not: null } }, select: { createdById: true }, distinct: ['createdById'], take: limit });
  let done = 0;
  for (const o of orgs) if (await prisma.user.count({ where: { id: o.createdById! } })) { await ensureBusinessAccount(o.createdById!); done++; }
  return { done };
}
