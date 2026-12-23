import { isCategory, type Category } from './catalog';

/**
 * How long activity stays visible and exportable. Defaults by plan, overridable with AUDIT_RETENTION_DAYS (a positive number).
 * Security, team, billing, developer and infrastructure events keep a longer floor so an investigation can still reach them.
 * Nothing is deleted by this module: the window decides what is shown. Removing rows is a separate, deliberate operation
 * (see docs/activity-logs.md) and never reachable from an organization member's request.
 */
export const LONG_KEPT: readonly Category[] = ['security', 'team', 'billing', 'developer', 'infrastructure'];
const SECURITY_FLOOR_DAYS = 365;

export function retentionDays(plan: string | null | undefined, env: string | undefined = process.env.AUDIT_RETENTION_DAYS): number {
  const o = Number(env); if (Number.isFinite(o) && o >= 1) return Math.floor(o);
  const p = (plan ?? 'free').toLowerCase();
  return p === 'agency' ? 730 : p === 'free' || p === '' ? 90 : 365;
}
export const retentionFor = (category: string | null | undefined, days: number) => (isCategory(category) && LONG_KEPT.includes(category) ? Math.max(days, SECURITY_FLOOR_DAYS) : days);

/** Prisma filter hiding rows older than their window. The security stream always keeps at least the long floor. */
export function retentionWhere(days: number, now = Date.now()) {
  const cut = (d: number) => new Date(now - d * 86_400_000);
  const long = Math.max(days, SECURITY_FLOOR_DAYS);
  return { OR: [{ stream: 'security', at: { gte: cut(long) } }, { category: { in: [...LONG_KEPT] }, at: { gte: cut(long) } }, { stream: { not: 'security' }, OR: [{ category: null }, { category: { notIn: [...LONG_KEPT] } }], at: { gte: cut(days) } }] };
}
