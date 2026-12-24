// The Growth Overview numbers. Every figure comes from a real source; anything that cannot be
// measured is returned as missing with a reason, never as a zero or an estimate.
import { prisma } from '@/lib/prisma';
import { getAllPosts } from '@/lib/blog';
import { adminEmailList } from '@/lib/adminSessionShared';
import { CHANNELS, type Channel } from './sources';
import { analyticsByChannel, analyticsMissing, searchConsoleMissing, searchQuery, type GscRow } from './google';

const DAY = 86_400_000;
export const RANGES = [7, 28, 90] as const;
export type RangeDays = (typeof RANGES)[number];

export const iso = (d: Date) => d.toISOString().slice(0, 10);

/** `days` whole UTC days ending today, and the equal window before it. `to` is exclusive. */
export function windows(days: number, now = new Date()) {
  const to = new Date(Date.parse(`${iso(now)}T00:00:00Z`) + DAY);
  const from = new Date(to.getTime() - days * DAY);
  return { from, to, prevFrom: new Date(from.getTime() - days * DAY) };
}

export type Section<T> =
  | { status: 'ok'; data: T }
  | { status: 'not_configured'; missing: string[] }
  | { status: 'error'; message: string };

export async function section<T>(load: () => Promise<T>, missing: string[] = []): Promise<Section<T>> {
  if (missing.length) return { status: 'not_configured', missing };
  try {
    return { status: 'ok', data: await load() };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unknown error';
    console.error('[growth/overview]', message);
    // Prisma's messages name tables and hosts; keep those in the server log only.
    const tableMissing = (e as { code?: string }).code === 'P2021' || /does not exist in the current database/.test(message);
    return { status: 'error', message: tableMissing ? 'The growth tables are not in this database yet (migration 23).' : /prisma/i.test(message) ? 'The database could not be read.' : message };
  }
}

// ── Search (Google Search Console) ──

export const isBranded = (query: string) => /run[\s-]?vax/i.test(query);

export function summariseQueries(queries: GscRow[]) {
  const buckets = { top3: 0, top10: 0, top20: 0, beyond: 0 };
  const branded = { clicks: 0, impressions: 0 };
  const nonBranded = { clicks: 0, impressions: 0 };
  for (const q of queries) {
    if (q.position <= 3.5) buckets.top3++;
    else if (q.position <= 10.5) buckets.top10++;
    else if (q.position <= 20.5) buckets.top20++;
    else buckets.beyond++;
    const side = isBranded(q.key) ? branded : nonBranded;
    side.clicks += q.clicks;
    side.impressions += q.impressions;
  }
  return { rankingKeywords: queries.length, buckets, branded, nonBranded };
}

async function searchData(days: number, now: Date) {
  // Search Console lags about two days, so its window ends two days back.
  const end = new Date(Date.parse(`${iso(now)}T00:00:00Z`) - 2 * DAY);
  const start = new Date(end.getTime() - (days - 1) * DAY);
  const prevEnd = new Date(start.getTime() - DAY);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * DAY);
  const [total, prev, daily, queries, pages] = await Promise.all([
    searchQuery(iso(start), iso(end)),
    searchQuery(iso(prevStart), iso(prevEnd)),
    searchQuery(iso(start), iso(end), 'date'),
    searchQuery(iso(start), iso(end), 'query', 5000),
    searchQuery(iso(start), iso(end), 'page', 10),
  ]);
  const totals = (r?: GscRow) => ({ clicks: r?.clicks ?? 0, impressions: r?.impressions ?? 0, position: r?.impressions ? r.position : null });
  return {
    from: iso(start), to: iso(end),
    current: totals(total[0]),
    previous: totals(prev[0]),
    daily: daily.map((r) => ({ day: r.key, clicks: r.clicks, impressions: r.impressions })),
    ...summariseQueries(queries),
    topQueries: [...queries].sort((a, b) => b.impressions - a.impressions).slice(0, 10),
    topPages: pages,
  };
}

// ── Traffic (first-party page views) ──

async function trafficData(days: number, now: Date) {
  const { from, to, prevFrom } = windows(days, now);
  const n = (v: unknown) => Number(v ?? 0);
  // A visitor is counted once per day (the visitor hash changes daily).
  const [totals, byChannel, daily, pages, landing, first, signups] = await Promise.all([
    prisma.$queryRaw<Array<{ cur: number; visitors: bigint; views: bigint }>>`
      SELECT createdAt >= ${from} AS cur, COUNT(DISTINCT day, visitor) AS visitors, COUNT(*) AS views
      FROM GrowthVisit WHERE createdAt >= ${prevFrom} AND createdAt < ${to} GROUP BY cur`,
    prisma.$queryRaw<Array<{ channel: string; visitors: bigint }>>`
      SELECT channel, COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit
      WHERE createdAt >= ${from} AND createdAt < ${to} GROUP BY channel`,
    prisma.$queryRaw<Array<{ day: string; visitors: bigint; organic: bigint }>>`
      SELECT day, COUNT(DISTINCT visitor) AS visitors, COUNT(DISTINCT CASE WHEN channel = 'organic' THEN visitor END) AS organic
      FROM GrowthVisit WHERE createdAt >= ${from} AND createdAt < ${to} GROUP BY day ORDER BY day`,
    prisma.$queryRaw<Array<{ path: string; views: bigint; visitors: bigint }>>`
      SELECT path, COUNT(*) AS views, COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit
      WHERE createdAt >= ${from} AND createdAt < ${to} GROUP BY path ORDER BY views DESC LIMIT 10`,
    prisma.$queryRaw<Array<{ path: string; visitors: bigint }>>`
      SELECT path, COUNT(DISTINCT day, visitor) AS visitors FROM GrowthVisit
      WHERE createdAt >= ${from} AND createdAt < ${to} AND isEntry = true GROUP BY path ORDER BY visitors DESC LIMIT 10`,
    prisma.growthVisit.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.growthAttribution.findMany({ where: { createdAt: { gte: from, lt: to } }, select: { firstLandingPath: true } }),
  ]);
  const half = (cur: boolean) => totals.find((t) => Boolean(n(t.cur)) === cur);
  const channel = new Map(byChannel.map((r) => [r.channel, n(r.visitors)]));
  const seen = new Map(daily.map((r) => [r.day, r]));
  return {
    trackingSince: first?.createdAt.toISOString() ?? null,
    current: { visitors: n(half(true)?.visitors), views: n(half(true)?.views) },
    // A comparison is only honest if tracking covered the whole earlier window.
    previous: first && first.createdAt <= prevFrom ? { visitors: n(half(false)?.visitors), views: n(half(false)?.views) } : null,
    byChannel: CHANNELS.map((c) => ({ channel: c as Channel, visitors: channel.get(c) ?? 0 })),
    daily: Array.from({ length: days }, (_, i) => {
      const day = iso(new Date(from.getTime() + i * DAY));
      return { day, visitors: n(seen.get(day)?.visitors), organic: n(seen.get(day)?.organic) };
    }),
    topPages: pages.map((p) => ({ path: p.path, views: n(p.views), visitors: n(p.visitors) })),
    landingPages: landing.map((l) => ({ path: l.path, visitors: n(l.visitors), signups: signups.filter((s) => s.firstLandingPath === l.path).length })),
  };
}

// ── Acquisition and revenue (accounts, trials, payments) ──

const PAID = { status: 'success', amount: { gt: 0 } };

async function acquisitionData(days: number, now: Date) {
  const { from, to, prevFrom } = windows(days, now);
  const admins = adminEmailList();
  const customer = admins.length ? { OR: [{ email: null }, { email: { notIn: admins } }] } : {};
  const created = (a: Date, b: Date) => ({ ...customer, createdAt: { gte: a, lt: b } });
  const [signups, previous, verified, activated, trials, trialUsers, paid, paidActive] = await Promise.all([
    prisma.user.count({ where: created(from, to) }),
    prisma.user.count({ where: created(prevFrom, from) }),
    prisma.user.count({ where: { ...created(from, to), emailVerified: { not: null } } }),
    prisma.user.count({ where: { AND: [created(from, to), { OR: [{ searchHistory: { some: {} } }, { prospects: { some: {} } }] }] } }),
    prisma.payment.count({ where: { status: 'trial', paidAt: { gte: from, lt: to } } }),
    prisma.payment.findMany({ where: { status: 'trial', paidAt: { gte: from, lt: to } }, select: { userId: true } }),
    prisma.payment.findMany({ where: PAID, select: { userId: true, paidAt: true }, orderBy: { paidAt: 'asc' } }),
    prisma.user.findMany({ where: { plan: { not: 'free' }, planExpiresAt: { gt: now }, payments: { some: PAID } }, select: { id: true } }),
  ]);
  const firstPaid = new Map<string, Date>();
  for (const p of paid) if (!firstPaid.has(p.userId)) firstPaid.set(p.userId, p.paidAt);
  const newPaying = Array.from(firstPaid).filter(([, at]) => at >= from && at < to).map(([id]) => id);
  return {
    signups, previousSignups: previous, verified, activated, trials,
    trialsNowPaying: trialUsers.filter((t) => firstPaid.has(t.userId)).length,
    newPayingCustomers: newPaying.length,
    newPayingIds: newPaying,
    payments: paid.filter((p) => p.paidAt >= from && p.paidAt < to).length,
    payingNow: paidActive.length,
  };
}

async function attributionData(days: number, now: Date, newPayingIds: string[]) {
  const { from, to } = windows(days, now);
  const [rows, payers] = await Promise.all([
    prisma.growthAttribution.findMany({ where: { createdAt: { gte: from, lt: to } }, select: { firstChannel: true, lastChannel: true } }),
    newPayingIds.length
      ? prisma.growthAttribution.findMany({ where: { userId: { in: newPayingIds } }, select: { firstChannel: true } })
      : Promise.resolve([]),
  ]);
  return {
    attributed: rows.length,
    byChannel: CHANNELS.map((c) => ({
      channel: c as Channel,
      firstTouch: rows.filter((r) => r.firstChannel === c).length,
      lastTouch: rows.filter((r) => r.lastChannel === c).length,
      paying: payers.filter((r) => r.firstChannel === c).length,
    })),
  };
}

// ── Growth activity ──

function contentData(days: number, now: Date) {
  const { from, to } = windows(days, now);
  const inRange = (d: string | undefined) => !!d && new Date(d) >= from && new Date(d) < to;
  const posts = getAllPosts();
  return {
    live: posts.length,
    published: posts.filter((p) => inRange(p.date)).length,
    updated: posts.filter((p) => inRange(p.updated)).length,
  };
}

export async function growthOverview(days: RangeDays, now = new Date()) {
  const { from, to } = windows(days, now);
  const [search, traffic, acquisition, content, analytics] = await Promise.all([
    section(() => searchData(days, now), searchConsoleMissing()),
    section(() => trafficData(days, now)),
    section(() => acquisitionData(days, now)),
    section(async () => contentData(days, now)),
    section(() => analyticsByChannel(iso(from), iso(new Date(to.getTime() - DAY))), analyticsMissing()),
  ]);
  const attribution = await section(() => attributionData(days, now, acquisition.status === 'ok' ? acquisition.data.newPayingIds : []));
  return {
    range: { days, from: iso(from), to: iso(new Date(to.getTime() - DAY)) },
    generatedAt: now.toISOString(),
    search, traffic, attribution, content, analytics,
    acquisition: acquisition.status === 'ok' ? { status: 'ok' as const, data: { ...acquisition.data, newPayingIds: undefined } } : acquisition,
  };
}

export type GrowthOverview = Awaited<ReturnType<typeof growthOverview>>;
