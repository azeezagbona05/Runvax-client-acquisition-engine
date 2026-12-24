// Conversion Optimisation: where visitors drop out on the way to becoming customers, from our own data.
import { prisma } from '@/lib/prisma';
import { adminEmailList } from '@/lib/adminSessionShared';
import { windows } from './metrics';
import { insights, type Funnel, type LandingRow } from './conversionShared';

const n = (v: unknown) => Number(v ?? 0);

export async function conversionData(days: number, now = new Date()) {
  const { from, to } = windows(days, now);
  const [total, signupViews, landing, users, first] = await Promise.all([
    prisma.$queryRaw<Array<{ visitors: bigint }>>`SELECT COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit WHERE createdAt >= ${from} AND createdAt < ${to}`,
    prisma.$queryRaw<Array<{ visitors: bigint }>>`SELECT COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit WHERE createdAt >= ${from} AND createdAt < ${to} AND path = '/auth/signup'`,
    // Visitors who landed on each page, and how many of them also opened sign-up the same day.
    prisma.$queryRaw<Array<{ path: string; visitors: bigint; reached: bigint }>>`
      SELECT e.path AS path, COUNT(DISTINCT e.day, e.visitor) AS visitors, COUNT(DISTINCT CASE WHEN s.visitor IS NOT NULL THEN CONCAT(e.day, e.visitor) END) AS reached
      FROM GrowthVisit e
      LEFT JOIN (SELECT DISTINCT day, visitor FROM GrowthVisit WHERE createdAt >= ${from} AND createdAt < ${to} AND path = '/auth/signup') s ON s.day = e.day AND s.visitor = e.visitor
      WHERE e.createdAt >= ${from} AND e.createdAt < ${to} AND e.isEntry = true AND e.path <> '/auth/signup' AND e.path <> '/auth/signin'
      GROUP BY e.path ORDER BY visitors DESC LIMIT 30`,
    prisma.user.findMany({
      where: { createdAt: { gte: from, lt: to }, ...(adminEmailList().length ? { OR: [{ email: null }, { email: { notIn: adminEmailList() } }] } : {}) },
      select: { emailVerified: true, growthAttribution: { select: { firstLandingPath: true } }, _count: { select: { searchHistory: true, prospects: true } }, payments: { where: { status: 'success', amount: { gt: 0 } }, select: { id: true }, take: 1 } },
    }),
    prisma.growthVisit.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
  ]);
  const funnel: Funnel = {
    visitors: n(total[0]?.visitors), signupPage: n(signupViews[0]?.visitors), accounts: users.length,
    verified: users.filter((u) => u.emailVerified).length,
    activated: users.filter((u) => u._count.searchHistory > 0 || u._count.prospects > 0).length,
    paying: users.filter((u) => u.payments.length).length,
  };
  const pages: LandingRow[] = landing.map((l) => ({ path: l.path, visitors: n(l.visitors), reached: n(l.reached), accounts: users.filter((u) => u.growthAttribution?.firstLandingPath === l.path).length }));
  return { trackingSince: first?.createdAt.toISOString() ?? null, funnel, pages, insights: insights(funnel, pages) };
}
