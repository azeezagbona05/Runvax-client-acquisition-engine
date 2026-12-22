import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { passedQuality } from './lifecycle';

/**
 * Content performance from RUNVAX's own records only: what we published, what the organization's website asked us for through the
 * content API, how its webhooks fared, and its latest website checks. Nothing here is estimated or imported.
 * What we cannot know (visitors, impressions, rankings, clicks) is not shown; see HONESTY.
 */
export const WINDOWS = [7, 30, 90] as const;
export const LOG_RETENTION_DAYS = 90;
export const HONESTY = 'These figures come from RUNVAX\u2019s own records. A \u201cread\u201d is a request your website\u2019s server made to RUNVAX for an article. It is not a visitor, an impression or a ranking, and a cached page on your site can be viewed many times without a new read. RUNVAX cannot see your visitors or your Google results; use your analytics tool or Google Search Console for those.';

const POSTS_PREFIX = '/api/v1/content/posts/';
const NOT_ARTICLES = new Set(['featured', 'latest']);
const DAY = 86_400_000;
const num = (v: unknown) => Number(v ?? 0);
const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export type Insight = { level: 'good' | 'info' | 'warn'; text: string };

export function clampDays(v: unknown): number {
  const n = Number(v);
  return (WINDOWS as readonly number[]).includes(n) ? n : 30;
}

/** Plain-language observations. Every one is triggered by a number in the report, none by a guess. */
export function insightsFor(r: { days: number; api: { requests: number; serverErrors: number; rateLimited: number; notFound: number; errorRate: number }; publishing: { published: number; publishedInWindow: number; failed: number }; reads: { unread: number; total: number }; keys: { active: number }; webhooks: { dead: number; disabled: number }; seo: { delta: number | null; score: number | null } }): Insight[] {
  const out: Insight[] = [];
  const p = r.publishing;
  if (p.published > 0 && r.keys.active === 0) out.push({ level: 'warn', text: 'You have published articles but no active API key, so your website cannot read them. Create a key in Settings \u2192 API Keys.' });
  else if (p.published > 0 && r.api.requests === 0) out.push({ level: 'warn', text: `Your website has not asked RUNVAX for anything in the last ${r.days} days. If the articles are not appearing on your site, check that its server uses the API key and the address shown in Publishing & connect.` });
  if (r.api.requests >= 20 && r.api.errorRate >= 0.05) out.push({ level: 'warn', text: `${Math.round(r.api.errorRate * 100)}% of your website\u2019s requests failed in the last ${r.days} days. The activity log on the Publishing tab shows which paths and codes.` });
  if (r.api.rateLimited > 0) out.push({ level: 'info', text: `Your website hit the request limit ${r.api.rateLimited} time${r.api.rateLimited === 1 ? '' : 's'}. Caching article responses on your side keeps you well under it.` });
  if (r.api.notFound >= 5) out.push({ level: 'info', text: `${r.api.notFound} requests asked for an article that is not published. A link on your site may point to an old or unpublished slug.` });
  if (r.reads.unread > 0 && r.reads.total > 0) out.push({ level: 'info', text: `${r.reads.unread} published article${r.reads.unread === 1 ? ' has' : 's have'} not been requested by your website in this period (only counted if published before it started).` });
  if (r.webhooks.dead > 0) out.push({ level: 'warn', text: `${r.webhooks.dead} webhook notification${r.webhooks.dead === 1 ? '' : 's'} could not be delivered after all retries. Open Publishing & connect to retry them.` });
  if (r.webhooks.disabled > 0) out.push({ level: 'warn', text: `${r.webhooks.disabled} webhook${r.webhooks.disabled === 1 ? ' was' : 's were'} switched off after repeated failures.` });
  if (p.failed > 0) out.push({ level: 'warn', text: `${p.failed} article${p.failed === 1 ? '' : 's'} failed to write. You can write ${p.failed === 1 ? 'it' : 'them'} again from the Articles tab.` });
  if (p.published > 0 && p.publishedInWindow === 0) out.push({ level: 'info', text: `Nothing was published in the last ${r.days} days.` });
  if (r.seo.delta !== null && r.seo.delta <= -5) out.push({ level: 'warn', text: `Your website check score fell by ${Math.abs(r.seo.delta)} points since the previous check (now ${r.seo.score}).` });
  if (r.seo.delta !== null && r.seo.delta >= 5) out.push({ level: 'good', text: `Your website check score rose by ${r.seo.delta} points since the previous check (now ${r.seo.score}).` });
  if (r.api.requests >= 1 && r.api.errorRate < 0.05 && r.api.serverErrors === 0) out.push({ level: 'good', text: 'Your website is reading articles without errors.' });
  return out;
}

export async function contentAnalytics(orgId: string, daysIn: unknown = 30, now = new Date()) {
  const days = clampDays(daysIn);
  const since = new Date(now.getTime() - days * DAY);
  const today = startOfUtcDay(now);
  const firstDay = new Date(today.getTime() - (days - 1) * DAY);
  const inWindow = { orgId, at: { gte: since } };

  const [byStatus, avgMs, daily, pathRows, keyRows, keys] = await Promise.all([
    prisma.contentApiRequestLog.groupBy({ by: ['status'], where: inWindow, _count: { _all: true } }),
    prisma.contentApiRequestLog.aggregate({ where: { ...inWindow, status: { in: [200, 304] } }, _avg: { ms: true } }),
    prisma.$queryRaw<Array<{ d: Date | string; n: bigint; bad: bigint }>>(Prisma.sql`SELECT DATE(\`at\`) AS d, COUNT(*) AS n, SUM(\`status\` >= 400) AS bad FROM \`ContentApiRequestLog\` WHERE \`orgId\` = ${orgId} AND \`at\` >= ${firstDay} GROUP BY DATE(\`at\`)`),
    prisma.contentApiRequestLog.groupBy({ by: ['path'], where: { ...inWindow, status: { in: [200, 304] }, path: { startsWith: POSTS_PREFIX } }, _count: { _all: true }, _max: { at: true } }),
    prisma.contentApiRequestLog.groupBy({ by: ['keyId'], where: inWindow, _count: { _all: true } }),
    prisma.contentApiKey.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, label: true, prefix: true, lastUsedAt: true, revokedAt: true, expiresAt: true } }),
  ]);

  const st = new Map(byStatus.map((s) => [s.status, s._count._all]));
  const requests = byStatus.reduce((a, s) => a + s._count._all, 0);
  const ok = (st.get(200) ?? 0) + (st.get(304) ?? 0);
  const serverErrors = Array.from(st).filter(([s]) => s >= 500).reduce((a, [, n]) => a + n, 0);
  const failed = Array.from(st).filter(([s]) => s >= 400).reduce((a, [, n]) => a + n, 0);
  const api = { requests, ok, notModified: st.get(304) ?? 0, failed, serverErrors, rateLimited: st.get(429) ?? 0, unauthorized: (st.get(401) ?? 0) + (st.get(403) ?? 0), notFound: st.get(404) ?? 0, errorRate: requests ? failed / requests : 0, avgMs: avgMs._avg.ms === null ? null : Math.round(avgMs._avg.ms) };

  const byDay = new Map(daily.map((r) => [typeof r.d === 'string' ? r.d.slice(0, 10) : dayKey(r.d), { n: num(r.n), bad: num(r.bad) }]));
  const series = Array.from({ length: days }, (_, i) => { const k = dayKey(new Date(firstDay.getTime() + i * DAY)); const v = byDay.get(k); return { day: k, requests: v?.n ?? 0, failed: v?.bad ?? 0 }; });

  // Per-article reads, from the path the website asked for.
  const readsBySlug = new Map<string, { reads: number; last: Date | null }>();
  for (const p of pathRows) {
    let slug = p.path.slice(POSTS_PREFIX.length); try { slug = decodeURIComponent(slug); } catch { /* keep raw */ }
    if (!slug || slug.includes('/') || NOT_ARTICLES.has(slug)) continue;
    const cur = readsBySlug.get(slug) ?? { reads: 0, last: null };
    cur.reads += p._count._all; if (p._max.at && (!cur.last || p._max.at > cur.last)) cur.last = p._max.at;
    readsBySlug.set(slug, cur);
  }

  const posts = await prisma.blogPost.findMany({ where: { orgId, status: { in: ['published', 'scheduled', 'failed', 'archived', 'draft', 'in_review', 'approved'] } }, select: { id: true, slug: true, title: true, status: true, publishedAt: true, scheduledFor: true, createdAt: true, qualityReport: true }, take: 2000 });
  const counts: Record<string, number> = {}; for (const p of posts) counts[p.status] = (counts[p.status] ?? 0) + 1;
  const live = posts.filter((p) => p.status === 'published' && p.publishedAt && p.publishedAt <= now);
  const publishedInWindow = live.filter((p) => p.publishedAt! >= since);
  const weeks = new Map<string, number>();
  for (const p of publishedInWindow) { const d = startOfUtcDay(p.publishedAt!); const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY); const k = dayKey(monday); weeks.set(k, (weeks.get(k) ?? 0) + 1); }
  const bySlug = new Map(posts.map((p) => [p.slug, p]));
  const top = Array.from(readsBySlug).map(([slug, v]) => ({ slug, title: bySlug.get(slug)?.title ?? null, status: bySlug.get(slug)?.status ?? null, reads: v.reads, lastReadAt: v.last })).filter((r) => r.title).sort((a, b) => b.reads - a.reads || a.slug.localeCompare(b.slug)).slice(0, 10);
  // "Unread" only counts articles that were live before the window began, so a brand-new article is never called ignored.
  const eligible = live.filter((p) => p.publishedAt! < since);
  const unread = eligible.filter((p) => !readsBySlug.has(p.slug));
  const upcoming = posts.filter((p) => p.status === 'scheduled' && p.scheduledFor).sort((a, b) => a.scheduledFor!.getTime() - b.scheduledFor!.getTime()).slice(0, 5).map((p) => ({ id: p.id, title: p.title, scheduledFor: p.scheduledFor }));
  const publishing = {
    published: live.length, publishedInWindow: publishedInWindow.length, createdInWindow: posts.filter((p) => p.createdAt >= since).length,
    passedQualityInWindow: publishedInWindow.filter((p) => passedQuality(p.qualityReport)).length,
    failed: counts.failed ?? 0, byStatus: counts, upcoming,
    perWeek: Array.from(weeks).sort(([a], [b]) => a.localeCompare(b)).map(([week, n]) => ({ week, published: n })),
  };
  const reads = { total: Array.from(readsBySlug.values()).reduce((a, v) => a + v.reads, 0), top, unread: unread.length, unreadList: unread.slice(0, 10).map((p) => ({ id: p.id, slug: p.slug, title: p.title, publishedAt: p.publishedAt })), articlesRead: top.length };

  const perKey = new Map(keyRows.map((k) => [k.keyId, k._count._all]));
  const keyList = keys.map((k) => ({ id: k.id, label: k.label, prefix: k.prefix, lastUsedAt: k.lastUsedAt, active: !k.revokedAt && !(k.expiresAt && k.expiresAt <= now), requests: perKey.get(k.id) ?? 0 }));

  const [deliv, hooks] = await Promise.all([
    prisma.contentWebhookDelivery.groupBy({ by: ['status'], where: { orgId, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.contentWebhook.groupBy({ by: ['status'], where: { orgId }, _count: { _all: true } }),
  ]);
  const dv = new Map(deliv.map((d) => [d.status, d._count._all])); const hk = new Map(hooks.map((h) => [h.status, h._count._all]));
  const webhooks = { delivered: dv.get('delivered') ?? 0, pending: dv.get('pending') ?? 0, dead: dv.get('dead') ?? 0, active: hk.get('active') ?? 0, paused: hk.get('paused') ?? 0, disabled: hk.get('disabled') ?? 0 };

  const [audits, openIssues, kw] = await Promise.all([
    prisma.seoAudit.findMany({ where: { orgId, status: 'done', score: { not: null } }, orderBy: { startedAt: 'desc' }, take: 8, select: { id: true, score: true, finishedAt: true, startedAt: true, pagesChecked: true } }),
    prisma.seoIssue.groupBy({ by: ['severity'], where: { orgId, status: 'open' }, _count: { _all: true } }),
    prisma.keyword.groupBy({ by: ['coverage'], where: { orgId, status: { in: ['tracked', 'suggested'] } }, _count: { _all: true } }),
  ]);
  const history = audits.map((a) => ({ id: a.id, score: a.score as number, at: a.finishedAt ?? a.startedAt, pages: a.pagesChecked })).reverse();
  const score = history.length ? history[history.length - 1].score : null;
  const delta = history.length >= 2 ? history[history.length - 1].score - history[history.length - 2].score : null;
  const iss: Record<string, number> = { high: 0, medium: 0, low: 0 }; for (const i of openIssues) iss[i.severity] = i._count._all;
  const seo = { score, delta, history, openIssues: iss };
  const kc: Record<string, number> = { page: 0, article: 0, gap: 0, unknown: 0 }; for (const k of kw) kc[k.coverage] = k._count._all;
  const keywords = { total: Object.values(kc).reduce((a, b) => a + b, 0), covered: kc.page + kc.article, gaps: kc.gap, unchecked: kc.unknown };

  const keysSummary = { active: keyList.filter((k) => k.active).length, list: keyList };
  const insights = insightsFor({ days, api, publishing, reads: { unread: reads.unread, total: reads.total }, keys: keysSummary, webhooks, seo });
  return { days, since, generatedAt: now, honesty: HONESTY, retentionDays: LOG_RETENTION_DAYS, api, series, publishing, reads, keys: keysSummary, webhooks, seo, keywords, insights };
}

/** Request logs older than the longest report window are deleted. Called from the daily tick. */
export async function pruneRequestLogs(now = new Date()): Promise<number> {
  const r = await prisma.contentApiRequestLog.deleteMany({ where: { at: { lt: new Date(now.getTime() - LOG_RETENTION_DAYS * DAY) } } });
  return r.count;
}
