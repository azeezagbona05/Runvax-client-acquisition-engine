/**
 * Billing policy: the numbers and rules that decide what a payment event may do. Pure (no database), so tests and the
 * admin screens read the same values the engine uses.
 */

/** Days a paid plan keeps working after a failed renewal or a cancelled subscription. Decided by the owner (2026-12-17). */
export const GRACE_DAYS = 7;
/** Days one successful charge buys: a monthly plan plus a 5-day buffer (the value the old webhook and verify routes used). */
export const PERIOD_DAYS = 35;
/** After this many failed processing attempts an event stops being retried and waits for an admin ("dead"). */
export const MAX_EVENT_ATTEMPTS = 5;
/** How long one processing attempt may hold an event before another worker may take it over. */
export const LOCK_MS = 2 * 60_000;

export const DAY_MS = 86_400_000;
export const PAID_PLANS = ['pro', 'agency'] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];
export const isPaidPlan = (p: unknown): p is PaidPlan => typeof p === 'string' && (PAID_PLANS as readonly string[]).includes(p);

export const graceEnd = (from: Date): Date => new Date(from.getTime() + GRACE_DAYS * DAY_MS);
/** The plan period a charge made at `paidAt` buys. Derived from the charge itself, never from "now", so replaying it cannot move it. */
export const periodEnd = (paidAt: Date): Date => new Date(paidAt.getTime() + PERIOD_DAYS * DAY_MS);

/** The later of two possible expiry dates (a null date counts as "none"). */
export function laterOf(a: Date | null | undefined, b: Date | null | undefined): Date | null {
  if (a && b) return a.getTime() >= b.getTime() ? a : b;
  return a ?? b ?? null;
}

/**
 * When a paid plan stops working: the later of its period end and its grace end. A user with no expiry date (plans granted by hand)
 * has none. Used by the expiry cron and by the tests, so the rule lives in one place.
 */
export function accessEndsAt(u: { planExpiresAt: Date | null; graceEndsAt: Date | null }): Date | null {
  if (!u.planExpiresAt) return null;
  return laterOf(u.planExpiresAt, u.graceEndsAt);
}

/** Refund review decisions. A refund event never changes access by itself: only one of these, recorded by an admin, can. */
export const REFUND_DECISIONS = ['keep_access', 'revoke_access'] as const;
export type RefundDecision = (typeof REFUND_DECISIONS)[number];
export const isRefundDecision = (d: unknown): d is RefundDecision => typeof d === 'string' && (REFUND_DECISIONS as readonly string[]).includes(d);
