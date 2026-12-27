/**
 * What the home page shows under Pricing, read from the same places that bill and enforce limits. Read only.
 * No paid prices are quoted: they arrive with Business billing, which is not released yet.
 */
import { unstable_cache } from 'next/cache';
import { getPlanConfig } from '@/lib/plans';
import { getSiteSettings } from '@/lib/siteSettings';
import { trialOfferOpen } from '@/lib/promo';
import type { PlanId } from '@/lib/planDefaults';

export interface PricedPlan { code: string; name: string; description: string; price: string | null; usd: string | null; annual: string | null; recommended: boolean; enterprise: boolean; points: string[] }
export interface HomePricing { free: string[]; plans: PricedPlan[]; trialDays: number | null }

const finite = (n: number) => Number.isFinite(n);

async function limitLines(plan: PlanId) {
  const c = await getPlanConfig(plan);
  return [
    finite(c.searchesPerDay) ? `${c.searchesPerDay} prospect searches a day` : 'Unlimited prospect searches',
    finite(c.resultsPerSearch) ? `Up to ${c.resultsPerSearch} results per search` : 'Unlimited results per search',
    finite(c.aiCallsPerDay) ? `${c.aiCallsPerDay} AI messages a day` : 'Unlimited AI messages',
  ];
}

async function load(): Promise<HomePricing> {
  const settings = await getSiteSettings();
  const free = [...await limitLines('free')];
  const max = (await getPlanConfig('free')).maxProspects;
  if (finite(max)) free.push(`Save up to ${max} prospects`);
  const trialDays = settings.trialOpen && trialOfferOpen() ? settings.trialDays : null;
  return { free, plans: [], trialDays };
}

const cached = unstable_cache(load, ['home-pricing'], { revalidate: 300 });

/** Never breaks the home page: with no database it shows the free start only. */
export async function homePricing(): Promise<HomePricing> {
  try { return await cached(); } catch (e) {
    console.error('[home] pricing unavailable:', e instanceof Error ? e.message.slice(0, 200) : 'error');
    return { free: [], plans: [], trialDays: null };
  }
}
