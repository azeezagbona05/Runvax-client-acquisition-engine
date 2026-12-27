/**
 * What the home page shows under Pricing, read from the same places that bill and enforce limits. Read only.
 * Paid prices are listed below, in one place, until Business billing is released: they cannot be bought yet (onSale: false).
 * Change them together with the billing plans' seed (migration 64_business_billing).
 */
import { unstable_cache } from 'next/cache';
import { getPlanConfig } from '@/lib/plans';
import { getSiteSettings } from '@/lib/siteSettings';
import { trialOfferOpen } from '@/lib/promo';
import { ngnPerUsd } from '@/lib/business/fx';
import type { PlanId } from '@/lib/planDefaults';

export interface PricedPlan { code: string; name: string; description: string; price: string | null; usd: string | null; annual: string | null; recommended: boolean; enterprise: boolean; points: string[]; usdAnnual?: string | null; saving?: string | null }
export interface HomePricing { free: string[]; plans: PricedPlan[]; trialDays: number | null; onSale?: boolean }

const finite = (n: number) => Number.isFinite(n);

async function limitLines(plan: PlanId) {
  const c = await getPlanConfig(plan);
  return [
    finite(c.searchesPerDay) ? `${c.searchesPerDay} prospect searches a day` : 'Unlimited prospect searches',
    finite(c.resultsPerSearch) ? `Up to ${c.resultsPerSearch} results per search` : 'Unlimited results per search',
    finite(c.aiCallsPerDay) ? `${c.aiCallsPerDay} AI messages a day` : 'Unlimited AI messages',
  ];
}

/** Naira a month; a year costs ten months. */
const PAID = [
  { code: 'starter', name: 'Starter', monthly: 29_000, orgs: 1, limits: 'pro', recommended: false, description: 'For individuals and small businesses starting with AI-powered customer acquisition.' },
  { code: 'growth', name: 'Growth', monthly: 79_000, orgs: 2, limits: 'pro', recommended: true, description: 'For growing businesses that want to automate acquisition, visibility and conversion.' },
  { code: 'business', name: 'Business', monthly: 199_000, orgs: 5, limits: 'agency', recommended: false, description: 'For established businesses running several brands and teams.' },
] as const;

const naira = (n: number) => `₦${n.toLocaleString('en-NG')}`;

async function paidPlans(): Promise<PricedPlan[]> {
  const fx = await ngnPerUsd();
  const usd = (n: number) => (fx ? `about $${Math.round(n / fx.rate).toLocaleString('en-US')}` : null);
  return Promise.all(PAID.map(async (p): Promise<PricedPlan> => ({
    code: p.code, name: p.name, description: p.description, recommended: p.recommended, enterprise: false,
    price: naira(p.monthly), annual: naira(p.monthly * 10), saving: naira(p.monthly * 2),
    usd: usd(p.monthly), usdAnnual: usd(p.monthly * 10),
    points: [`${p.orgs} business workspace${p.orgs === 1 ? '' : 's'}`, ...await limitLines(p.limits)],
  })));
}

async function load(): Promise<HomePricing> {
  const settings = await getSiteSettings();
  const free = [...await limitLines('free')];
  const max = (await getPlanConfig('free')).maxProspects;
  if (finite(max)) free.push(`Save up to ${max} prospects`);
  const trialDays = settings.trialOpen && trialOfferOpen() ? settings.trialDays : null;
  return { free, plans: await paidPlans(), trialDays, onSale: false };
}

const cached = unstable_cache(load, ['home-pricing-v2'], { revalidate: 300 });

/** Never breaks the home page: with no database it shows the free start only. */
export async function homePricing(): Promise<HomePricing> {
  try { return await cached(); } catch (e) {
    console.error('[home] pricing unavailable:', e instanceof Error ? e.message.slice(0, 200) : 'error');
    return { free: [], plans: [], trialDays: null };
  }
}
