// Organic Traffic: who arrives from search and AI assistants, where they land, and what they become.
// Visits are RUNVAX's own first-party counts (signed-out, one per visitor per day, no bots/admins/Do Not Track),
// so they will be lower than Search Console clicks. That gap is shown, not hidden.
import { prisma } from '@/lib/prisma';
import { adminEmailList } from '@/lib/adminSessionShared';
import { analyticsByChannel, searchQuery } from './google';
import { iso, windows } from './metrics';
import { assistantOf, engineOf, pageType, ratio, type PageType } from './organicShared';
import { gscWindows } from './searchInsights';

const DAY = 86_400_000;
const n = (v: unknown) => Number(v ?? 0);

export async function organicTraffic(days: number, now = new Date()) {
  const { from, to, prevFrom } = windows(days, now);
  const [totals, daily, engines, assistants, landing, first, attributed] = await Promise.all([
    prisma.$queryRaw<Array<{ cur: number; channel: string; visitors: bigint; views: bigint }>>`
      SELECT createdAt >= ${from} AS cur, channel, COUNT(DISTINCT day, visitor) AS visitors, COUNT(*) AS views
      FROM GrowthVisit WHERE createdAt >= ${prevFrom} AND createdAt < ${to} GROUP BY cur, channel`,
    prisma.$queryRaw<Array<{ day: string; channel: string; visitors: bigint }>>`
      SELECT day, channel, COUNT(DISTINCT visitor) AS visitors FROM GrowthVisit
      WHERE createdAt >= ${from} AND createdAt < ${to} AND channel IN ('organic','ai') GROUP BY day, channel`,
    prisma.$queryRaw<Array<{ host: string | null; visitors: bigint }>>`
      SELECT referrerHost AS host, COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit
      WHERE createdAt >= ${from} AND createdAt < ${to} AND channel = 'organic' AND isEntry = true GROUP BY referrerHost`,
    prisma.$queryRaw<Array<{ host: string | null; src: string | null; visitors: bigint }>>`
      SELECT referrerHost AS host, utmSource AS src, COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit
      WHERE createdAt >= ${from} AND createdAt < ${to} AND channel = 'ai' AND isEntry = true GROUP BY referrerHost, utmSource`,
    prisma.$queryRaw<Array<{ path: string; channel: string; visitors: bigint }>>`
      SELECT path, channel, COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit
      WHERE createdAt >= ${from} AND createdAt < ${to} AND isEntry = true AND channel IN ('organic','ai') GROUP BY path, channel`,
    prisma.growthVisit.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.growthAttribution.findMany({
      where: { createdAt: { gte: from, lt: to }, firstChannel: { in: ['organic', 'ai'] } },
      select: { userId: true, firstChannel: true, firstLandingPath: true, user: { select: { email: true, emailVerified: true } } },
    }),
  ]);

  const admins = adminEmailList();
  const people = attributed.filter((a) => !(a.user.email && admins.includes(a.user.email.toLowerCase())));
  const paid = people.length
    ? new Set((await prisma.payment.findMany({ where: { userId: { in: people.map((p) => p.userId) }, status: 'success', amount: { gt: 0 } }, select: { userId: true } })).map((p) => p.userId))
    : new Set<string>();

  const sum = (cur: boolean, channel: string, key: 'visitors' | 'views') => totals.filter((t) => Boolean(n(t.cur)) === cur && t.channel === channel).reduce((a, t) => a + n(t[key]), 0);
  const all = (cur: boolean) => totals.filter((t) => Boolean(n(t.cur)) === cur).reduce((a, t) => a + n(t.visitors), 0);
  // A comparison is only honest if tracking covered the whole earlier window.
  const hasPrev = !!first && first.createdAt <= prevFrom;
  const period = (cur: boolean, channel: string) => ({ visitors: sum(cur, channel, 'visitors'), views: sum(cur, channel, 'views') });

  const byEngine = new Map<string, number>();
  for (const e of engines) byEngine.set(engineOf(e.host), (byEngine.get(engineOf(e.host)) ?? 0) + n(e.visitors));
  const byAssistant = new Map<string, number>();
  for (const a of assistants) byAssistant.set(assistantOf(a.host, a.src), (byAssistant.get(assistantOf(a.host, a.src)) ?? 0) + n(a.visitors));
  const byType = new Map<PageType, number>();
  for (const l of landing.filter((x) => x.channel === 'organic')) byType.set(pageType(l.path), (byType.get(pageType(l.path)) ?? 0) + n(l.visitors));

  const organicPeople = people.filter((p) => p.firstChannel === 'organic');
  const pages = new Map<string, { organic: number; ai: number }>();
  for (const l of landing) { const e = pages.get(l.path) ?? { organic: 0, ai: 0 }; if (l.channel === 'organic') e.organic += n(l.visitors); else e.ai += n(l.visitors); pages.set(l.path, e); }
  const signupsBy = (path: string) => organicPeople.filter((p) => p.firstLandingPath === path).length;

  const visitors = sum(true, 'organic', 'visitors');
  return {
    trackingSince: first?.createdAt.toISOString() ?? null,
    organic: { current: period(true, 'organic'), previous: hasPrev ? period(false, 'organic') : null },
    ai: { current: period(true, 'ai'), previous: hasPrev ? period(false, 'ai') : null },
    share: ratio(visitors, all(true)),
    previousShare: hasPrev ? ratio(sum(false, 'organic', 'visitors'), all(false)) : null,
    daily: Array.from({ length: days }, (_, i) => {
      const day = iso(new Date(from.getTime() + i * DAY));
      const at = (c: string) => n(daily.find((d) => d.day === day && d.channel === c)?.visitors);
      return { day, organic: at('organic'), ai: at('ai') };
    }),
    engines: Array.from(byEngine, ([name, v]) => ({ name, visitors: v })).sort((a, b) => b.visitors - a.visitors),
    assistants: Array.from(byAssistant, ([name, v]) => ({ name, visitors: v })).sort((a, b) => b.visitors - a.visitors),
    pageTypes: Array.from(byType, ([type, v]) => ({ type, visitors: v })).sort((a, b) => b.visitors - a.visitors),
    landing: Array.from(pages, ([path, v]) => ({ path, organic: v.organic, ai: v.ai, signups: signupsBy(path) })).sort((a, b) => b.organic + b.ai - (a.organic + a.ai)).slice(0, 25),
    funnel: {
      visitors,
      signups: organicPeople.length,
      verified: organicPeople.filter((p) => p.user.emailVerified).length,
      paying: organicPeople.filter((p) => paid.has(p.userId)).length,
      aiSignups: people.filter((p) => p.firstChannel === 'ai').length,
    },
  };
}

/** Search Console clicks beside our own count for the same dates, so the gap is visible. */
export async function organicVsGoogle(days: number, now = new Date()) {
  const w = gscWindows(days, now);
  const [gsc, own] = await Promise.all([
    searchQuery(w.from, w.to),
    prisma.$queryRaw<Array<{ visitors: bigint }>>`
      SELECT COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit
      WHERE day >= ${w.from} AND day <= ${w.to} AND channel = 'organic' AND isEntry = true`,
  ]);
  return { from: w.from, to: w.to, googleClicks: gsc[0]?.clicks ?? 0, ourVisitors: n(own[0]?.visitors) };
}

export async function ga4Organic(days: number, now = new Date()) {
  const { from, to } = windows(days, now);
  const rows = await analyticsByChannel(iso(from), iso(new Date(to.getTime() - DAY)));
  const o = rows.find((r) => /organic search/i.test(r.channel));
  return { sessions: o?.sessions ?? 0, users: o?.users ?? 0, total: rows.reduce((a, r) => a + r.sessions, 0) };
}
