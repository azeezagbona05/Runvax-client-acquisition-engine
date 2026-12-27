/**
 * What the home page shows under Pricing, read from the same places that bill and enforce limits. Read only.
 * With Business billing on AND the admin "Pricing and checkout" switch on, prices come from the billing plans.
 * Until then the launch prices below are shown, marked as not open for checkout (keep them equal to migration 65's seed).
 */
import { unstable_cache } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { getPlanConfig } from '@/lib/plans';
import { getSiteSettings } from '@/lib/siteSettings';
import { trialOfferOpen } from '@/lib/promo';
import { businessBillingOn, naira, priceFor } from '@/lib/business/rules';
import { ngnPerUsd } from '@/lib/business/fx';
import type { PlanId } from '@/lib/planDefaults';

export interface PricedPlan { code: string; name: string; description: string; price: string | null; usd: string | null; annual: string | null; recommended: boolean; enterprise: boolean; points: string[]; usdAnnual?: string | null; saving?: string | null }
export interface HomePricing { free: string[]; plans: PricedPlan[]; trialDays: number | null; onSale?: boolean }

const finite = (n: number) => Number.isFinite(n);
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

async function limitLines(plan: PlanId) {
  const c = await getPlanConfig(plan);
  return [
    finite(c.searchesPerDay) ? `${c.searchesPerDay} prospect searches a day` : 'Unlimited prospect searches',
    finite(c.resultsPerSearch) ? `Up to ${c.resultsPerSearch} results per search` : 'Unlimited results per search',
    finite(c.aiCallsPerDay) ? `${c.aiCallsPerDay} AI messages a day` : 'Unlimited AI messages',
  ];
}

const LAUNCH = [
  { code: 'starter', name: 'Starter', monthly: 29_000, orgs: 1, limits: 'pro', recommended: false, description: 'For individuals and small businesses starting with AI-powered customer acquisition.' },
  { code: 'growth', name: 'Growth', monthly: 79_000, orgs: 2, limits: 'pro', recommended: true, description: 'For growing businesses that want to automate acquisition, visibility and conversion.' },
  { code: 'business', name: 'Business', monthly: 199_000, orgs: 5, limits: 'agency', recommended: false, description: 'For established businesses running several brands and teams.' },
] as const;

async function launchPlans(): Promise<PricedPlan[]> {
  const fx = await ngnPerUsd();
  const usd = (n: number) => (fx ? `about $${Math.round(n / fx.rate).toLocaleString('en-US')}` : null);
  const money = (n: number) => naira(n * 100);
  return Promise.all(LAUNCH.map(async (p): Promise<PricedPlan> => ({
    code: p.code, name: p.name, description: p.description, recommended: p.recommended, enterprise: false,
    price: money(p.monthly), annual: money(p.monthly * 10), saving: money(p.monthly * 2),
    usd: usd(p.monthly), usdAnnual: usd(p.monthly * 10),
    points: [many(p.orgs, 'business workspace'), ...await limitLines(p.limits)],
  })));
}

async function load(): Promise<HomePricing> {
  const settings = await getSiteSettings();
  const free = [...await limitLines('free')];
  const max = (await getPlanConfig('free')).maxProspects;
  if (finite(max)) free.push(`Save up to ${max} prospects`);
  const trialDays = settings.trialOpen && trialOfferOpen() ? settings.trialDays : null;
  if (!settings.pricingVisible || !businessBillingOn()) return { free, plans: await launchPlans(), trialDays, onSale: false };

  const rows = await prisma.billingPlan.findMany({ where: { isActive: true, isPublic: true }, orderBy: { sortOrder: 'asc' } });
  const fx = await ngnPerUsd();
  const plans = await Promise.all(rows.map(async (p): Promise<PricedPlan> => {
    const month = p.isEnterprise ? null : priceFor(p, 'month');
    const year = p.isEnterprise ? null : priceFor(p, 'year');
    const points = [p.isEnterprise ? 'Limits agreed with our team' : `${many(p.maxOrganizations, 'business workspace')}`];
    if (!p.isEnterprise) points.push(...await limitLines(p.appPlan as PlanId));
    if (p.maxTeamSeats != null) points.push(many(p.maxTeamSeats, 'team member'));
    if (p.maxAgents != null) points.push(many(p.maxAgents, 'AI employee'));
    if (p.maxWebsites != null) points.push(many(p.maxWebsites, 'website connection'));
    return {
      code: p.code, name: p.name, description: p.description ?? '', recommended: p.isRecommended, enterprise: p.isEnterprise,
      price: month ? naira(month) : null,
      usd: month && fx ? `about $${Math.round(month / 100 / fx.rate)}` : null,
      annual: year ? naira(year) : null,
      usdAnnual: year && fx ? `about $${Math.round(year / 100 / fx.rate).toLocaleString('en-US')}` : null,
      saving: month && year && year < month * 12 ? naira(month * 12 - year) : null,
      points,
    };
  }));
  return { free, plans, trialDays };
}

const cached = unstable_cache(load, ['home-pricing-v3'], { revalidate: 300 });

/** Never breaks the home page: with no database (or before migration 65) it shows the free start only. */
export async function homePricing(): Promise<HomePricing> {
  try { return await cached(); } catch (e) {
    console.error('[home] pricing unavailable:', e instanceof Error ? e.message.slice(0, 200) : 'error');
    return { free: [], plans: [], trialDays: null };
  }
}
