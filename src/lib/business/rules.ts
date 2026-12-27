/** Pure billing rules (no database, safe in client code): status, periods, prices and plan limits. */
export const businessBillingOn = () => process.env.BUSINESS_BILLING === '1';
export const GRACE_MS = 7 * 86_400_000;
export type Interval = 'month' | 'year';
export type Status = 'pending' | 'active' | 'past_due' | 'grace' | 'restricted' | 'cancelled' | 'expired';
export interface Limits { organizations: number; teamSeats: number | null; agents: number | null; websites: number | null }
export const LIMIT_LABELS: Record<keyof Limits, string> = { organizations: 'organisations', teamSeats: 'team members', agents: 'AI employees', websites: 'website connections' };

export interface SubDates { currentPeriodEnd: Date | null; graceEndsAt: Date | null; cancelAtPeriodEnd: boolean; suspendedAt: Date | null }

/** Derived, never stored: there is no job that could be late or fail to run. */
export function statusOf(s: SubDates | null | undefined, now = new Date()): Status {
  if (!s?.currentPeriodEnd) return 'pending';
  if (s.suspendedAt) return 'restricted';
  const end = s.currentPeriodEnd.getTime();
  if (now.getTime() <= end) return s.cancelAtPeriodEnd ? 'cancelled' : s.graceEndsAt ? 'past_due' : 'active';
  if (s.cancelAtPeriodEnd) return 'expired';
  return now.getTime() <= Math.max(s.graceEndsAt?.getTime() ?? end + GRACE_MS, end) ? 'grace' : 'restricted';
}
/** Paid capabilities stop only here. Data is kept. */
export const lapsed = (st: Status) => st === 'restricted' || st === 'expired';

export function addInterval(from: Date, interval: Interval): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (interval === 'year' ? 12 : 1));
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
}

export interface PlanPrices { priceMonthlyKobo: number | null; priceAnnualKobo: number | null; annualDiscountPct: number | null }
/** The price in kobo, or null when the plan cannot be bought that way. An explicit annual price wins over a discount. */
export function priceFor(p: PlanPrices, interval: Interval): number | null {
  if (interval === 'month') return p.priceMonthlyKobo || null;
  if (p.priceAnnualKobo) return p.priceAnnualKobo;
  return p.priceMonthlyKobo && p.annualDiscountPct != null ? Math.round((p.priceMonthlyKobo * 12 * (100 - p.annualDiscountPct)) / 100) : null;
}
export const monthlyValue = (priceKobo: number, interval: string) => (interval === 'year' ? Math.round(priceKobo / 12) : priceKobo);

/**
 * When the period bought by one payment ends. Renewing the same plan adds to the current end. Changing plan starts now, and the unused
 * time on the old plan is carried over by value (10 unused days of a plan half the price become 5 days), so nothing paid for is lost.
 */
export function newPeriodEnd(a: { paidAt: Date; interval: Interval; priceKobo: number; current: { end: Date | null; samePlan: boolean; priceKobo: number; interval: string } | null }): Date {
  const c = a.current;
  const left = c?.end ? Math.max(0, c.end.getTime() - a.paidAt.getTime()) : 0;
  if (c?.samePlan) return addInterval(new Date(a.paidAt.getTime() + left), a.interval);
  const carry = c && left ? Math.round(left * Math.min(1, monthlyValue(c.priceKobo, c.interval) / Math.max(1, monthlyValue(a.priceKobo, a.interval)))) : 0;
  return new Date(addInterval(a.paidAt, a.interval).getTime() + carry);
}

export const limitsOf = (p: { maxOrganizations: number; maxTeamSeats: number | null; maxAgents: number | null; maxWebsites: number | null }): Limits =>
  ({ organizations: p.maxOrganizations, teamSeats: p.maxTeamSeats, agents: p.maxAgents, websites: p.maxWebsites });
export const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
