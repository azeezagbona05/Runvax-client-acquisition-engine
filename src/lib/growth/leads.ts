// Leads & Attribution: every new account with where it came from and how far it got, and the money by source.
// Money is payments minus processed refunds, per currency. Admin accounts are left out.
import { prisma } from '@/lib/prisma';
import { adminEmailList } from '@/lib/adminSessionShared';
import { SITE_URL } from '@/lib/seo';
import { searchPageQueries } from './google';
import { windows } from './metrics';
import { gscWindows } from './searchInsights';
import { addMoney, stageOf, type Money, type Stage } from './revenueShared';

export interface Lead {
  id: string; email: string; name: string; joined: string; stage: Stage; plan: string;
  firstChannel: string | null; landing: string | null; campaign: string | null; referrer: string | null; lastChannel: string | null; revenue: Money;
}
const MAX_LEADS = 2000;

const paymentSelect = { amount: true, currency: true, status: true, paidAt: true, refunds: { where: { providerStatus: 'processed' }, select: { amount: true } } } as const;
type Pay = { amount: number; currency: string | null; status: string; paidAt: Date; refunds: Array<{ amount: number | null }> };
const isMoney = (p: Pay) => p.status === 'success' && p.amount > 0;
/** What a payment is worth after refunds. A refund with no amount is a full one. */
export const netAmount = (p: Pay) => Math.max(0, p.amount - p.refunds.reduce((a, r) => a + (r.amount ?? p.amount), 0));

const notAdmin = () => { const a = adminEmailList(); return a.length ? { OR: [{ email: null }, { email: { notIn: a } }] } : {}; };

export async function leadList(days: number, now = new Date()): Promise<{ leads: Lead[]; truncated: boolean }> {
  const { from, to } = windows(days, now);
  const users = await prisma.user.findMany({
    where: { createdAt: { gte: from, lt: to }, ...notAdmin() },
    orderBy: { createdAt: 'desc' }, take: MAX_LEADS + 1,
    select: { id: true, email: true, name: true, createdAt: true, plan: true, emailVerified: true, growthAttribution: true, _count: { select: { searchHistory: true, prospects: true } }, payments: { select: paymentSelect } },
  });
  const leads = users.slice(0, MAX_LEADS).map((u): Lead => {
    const a = u.growthAttribution;
    const revenue: Money = {};
    for (const p of u.payments.filter(isMoney)) addMoney(revenue, p.currency, netAmount(p));
    return {
      id: u.id, email: u.email ?? '', name: u.name ?? '', joined: u.createdAt.toISOString().slice(0, 10), plan: u.plan,
      stage: stageOf({ verified: !!u.emailVerified, used: u._count.searchHistory > 0 || u._count.prospects > 0, trial: u.payments.some((p) => p.status === 'trial'), paid: u.payments.some(isMoney) }),
      firstChannel: a?.firstChannel ?? null, landing: a?.firstLandingPath ?? null, campaign: a?.firstCampaign ?? null, referrer: a?.firstReferrerHost ?? null, lastChannel: a?.lastChannel ?? null, revenue,
    };
  });
  return { leads, truncated: users.length > MAX_LEADS };
}

export interface RevenueRow { key: string; customers: number; payments: number; revenue: Money }

/** Money received in the period, credited to how each paying customer was first (or last) reached, however long ago they joined. */
export async function revenueBySource(days: number, touch: 'first' | 'last', now = new Date()) {
  const { from, to } = windows(days, now);
  const admins = adminEmailList();
  const payments = await prisma.payment.findMany({
    where: { status: 'success', amount: { gt: 0 }, paidAt: { gte: from, lt: to }, ...(admins.length ? { user: notAdmin() } : {}) },
    select: { ...paymentSelect, userId: true, user: { select: { growthAttribution: true } } },
  });
  const group = (keyOf: (a: NonNullable<(typeof payments)[number]['user']['growthAttribution']> | null) => string | null): RevenueRow[] => {
    const rows = new Map<string, { customers: Set<string>; payments: number; revenue: Money }>();
    for (const p of payments) {
      const key = keyOf(p.user.growthAttribution);
      if (key === null) continue;
      const row = rows.get(key) ?? { customers: new Set<string>(), payments: 0, revenue: {} };
      row.customers.add(p.userId); row.payments++; addMoney(row.revenue, p.currency, netAmount(p));
      rows.set(key, row);
    }
    return Array.from(rows, ([key, r]) => ({ key, customers: r.customers.size, payments: r.payments, revenue: r.revenue })).sort((a, b) => b.customers - a.customers || b.payments - a.payments);
  };
  const total: Money = {};
  for (const p of payments) addMoney(total, p.currency, netAmount(p));
  return {
    total, payments: payments.length, customers: new Set(payments.map((p) => p.userId)).size,
    byChannel: group((a) => (a ? (touch === 'first' ? a.firstChannel : a.lastChannel) : 'unknown')),
    byLanding: group((a) => (a ? (touch === 'first' ? a.firstLandingPath : a.lastLandingPath) : null)).slice(0, 20),
    byCampaign: group((a) => (a ? (touch === 'first' ? a.firstCampaign : a.lastCampaign) ?? null : null)).slice(0, 20),
  };
}

/** Search Console cannot say which search led to a sign-up. This lists the top searches of each landing page that earned accounts. */
export async function searchesBehindSignups(leads: Lead[], days: number) {
  const w = gscWindows(days);
  const rows = await searchPageQueries(w.from, w.to);
  const signups = new Map<string, number>();
  for (const l of leads) if (l.firstChannel === 'organic' && l.landing) signups.set(l.landing, (signups.get(l.landing) ?? 0) + 1);
  return Array.from(signups, ([page, accounts]) => ({
    page, accounts,
    queries: rows.filter((r) => (r.page.replace(SITE_URL, '') || '/') === page).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 5).map((r) => r.query),
  })).sort((a, b) => b.accounts - a.accounts).slice(0, 15);
}
