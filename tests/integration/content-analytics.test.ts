/** Content performance on a REAL disposable MySQL: figures come from our own records, are scoped to the organization, and never overstate. */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_an_owner' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireUser: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { contentAnalytics, clampDays, insightsFor, pruneRequestLogs, LOG_RETENTION_DAYS } from '@/lib/content/analytics';
import { GET as route } from '@/app/api/client-acquisition/content/analytics/route';

const U = { owner: 'u_an_owner', viewer: 'u_an_viewer', other: 'u_an_other', outsider: 'u_an_outsider' };
let orgA = '', orgB = '', keyA = '', keyB = '';
const DAY = 86_400_000, NOW = new Date();
const ago = (d: number, h = 0) => new Date(NOW.getTime() - d * DAY - h * 3_600_000);
const as = (userId: string, org: string, q = '') => { authed.userId = userId; return new NextRequest(`http://localhost/x${q}`, { headers: { [ORG_HEADER]: org } }); };
const j = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const log = (orgId: string, keyId: string, path: string, status: number, at: Date, ms = 20) => prisma.contentApiRequestLog.create({ data: { orgId, keyId, method: 'GET', path, status, ms, at } });
const mkPost = (orgId: string, slug: string, over: Record<string, unknown> = {}) => prisma.blogPost.create({ data: { orgId, slug, title: `Article ${slug} about dental care`, excerpt: 'A short and useful summary of the article.', contentHtml: '<p>Body</p>', status: 'published', publishedAt: ago(40), ...over } });

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'an-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'an-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_an_' } } });
}
beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@an.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  const mk = async (slug: string, members: Array<[string, string]>) => { const o = await prisma.organization.create({ data: { name: slug, slug: `an-${slug}`, kind: 'business' } }); for (const [u, role] of members) await prisma.membership.create({ data: { orgId: o.id, userId: u, role } }); return o.id; };
  orgA = await mk('a', [[U.owner, 'owner'], [U.viewer, 'viewer']]); orgB = await mk('b', [[U.other, 'owner']]);
  keyA = (await prisma.contentApiKey.create({ data: { orgId: orgA, label: 'Site', prefix: 'rvx_a', keyHash: 'an_hash_a', createdById: U.owner, lastUsedAt: ago(1) } })).id;
  keyB = (await prisma.contentApiKey.create({ data: { orgId: orgB, label: 'Other site', prefix: 'rvx_b', keyHash: 'an_hash_b', createdById: U.other } })).id;
});
beforeEach(async () => {
  for (const id of [orgA, orgB]) { await prisma.contentApiRequestLog.deleteMany({ where: { orgId: id } }); await prisma.blogPost.deleteMany({ where: { orgId: id } }); await prisma.seoAudit.deleteMany({ where: { orgId: id } }); await prisma.keyword.deleteMany({ where: { orgId: id } }); }
});
afterAll(wipe);

describe('window', () => {
  it('accepts only the offered windows', () => { expect(clampDays('7')).toBe(7); expect(clampDays(90)).toBe(90); for (const bad of [0, 1, 365, 'x', null, undefined, -7]) expect(clampDays(bad)).toBe(30); });
});

describe('request figures', () => {
  it('counts successes, errors and rate limits, and leaves out requests outside the window', async () => {
    await mkPost(orgA, 'first');
    for (let i = 0; i < 6; i++) await log(orgA, keyA, '/api/v1/content/posts', 200, ago(1, i), 10 + i * 10);
    await log(orgA, keyA, '/api/v1/content/posts/first', 304, ago(2));
    await log(orgA, keyA, '/api/v1/content/posts/missing', 404, ago(2)); await log(orgA, keyA, '/api/v1/content/posts', 429, ago(2)); await log(orgA, keyA, '/api/v1/content/posts', 500, ago(3));
    await log(orgA, keyA, '/api/v1/content/posts', 200, ago(20)); // outside a 7-day window
    const r = await contentAnalytics(orgA, 7, NOW);
    expect(r.api).toMatchObject({ requests: 10, ok: 7 - 0, notModified: 1, failed: 3, serverErrors: 1, rateLimited: 1, notFound: 1 });
    expect(r.api.errorRate).toBeCloseTo(0.3); expect(r.api.avgMs).toBe(Math.round((10 + 20 + 30 + 40 + 50 + 60 + 20) / 7));
    expect((await contentAnalytics(orgA, 30, NOW)).api.requests).toBe(11);
  });
  it('returns one point per day, zero-filled, ending today', async () => {
    await log(orgA, keyA, '/api/v1/content/posts', 200, ago(0)); await log(orgA, keyA, '/api/v1/content/posts', 500, ago(2));
    const r = await contentAnalytics(orgA, 7, NOW);
    expect(r.series).toHaveLength(7); expect(r.series[6].day).toBe(NOW.toISOString().slice(0, 10));
    expect(r.series.reduce((a, d) => a + d.requests, 0)).toBe(2); expect(r.series.reduce((a, d) => a + d.failed, 0)).toBe(1);
    expect(r.series.filter((d) => d.requests === 0).length).toBe(5);
  });
  it('reports nothing for an organization with no traffic, without dividing by zero', async () => {
    const r = await contentAnalytics(orgA, 30, NOW);
    expect(r.api).toMatchObject({ requests: 0, errorRate: 0, avgMs: null }); expect(r.reads.total).toBe(0);
  });
});

describe('article reads', () => {
  it('ranks articles by successful reads and ignores lists, featured/latest, failures and unknown slugs', async () => {
    await mkPost(orgA, 'alpha'); await mkPost(orgA, 'beta'); await mkPost(orgA, 'gamma');
    for (let i = 0; i < 5; i++) await log(orgA, keyA, '/api/v1/content/posts/beta', 200, ago(1, i));
    await log(orgA, keyA, '/api/v1/content/posts/alpha', 304, ago(1)); await log(orgA, keyA, '/api/v1/content/posts/alpha', 200, ago(2));
    await log(orgA, keyA, '/api/v1/content/posts/featured', 200, ago(1)); await log(orgA, keyA, '/api/v1/content/posts/latest', 200, ago(1)); await log(orgA, keyA, '/api/v1/content/posts', 200, ago(1));
    await log(orgA, keyA, '/api/v1/content/posts/gamma', 404, ago(1)); await log(orgA, keyA, '/api/v1/content/posts/not-ours', 200, ago(1));
    const r = await contentAnalytics(orgA, 30, NOW);
    expect(r.reads.top.map((t) => [t.slug, t.reads])).toEqual([['beta', 5], ['alpha', 2]]);
    expect(r.reads.top[0].title).toContain('beta'); expect(r.reads.top[0].lastReadAt).toBeTruthy();
    expect(r.reads.unreadList.map((u) => u.slug)).toEqual(['gamma']); expect(r.reads.unread).toBe(1);
  });
  it('never calls a brand-new article unread, and does not count unpublished ones', async () => {
    await mkPost(orgA, 'fresh', { publishedAt: ago(2) }); await mkPost(orgA, 'later', { status: 'scheduled', publishedAt: null, scheduledFor: new Date(NOW.getTime() + DAY) }); await mkPost(orgA, 'drafty', { status: 'draft', publishedAt: null });
    const r = await contentAnalytics(orgA, 7, NOW);
    expect(r.reads.unread).toBe(0); expect(r.publishing.published).toBe(1); expect(r.publishing.upcoming.map((u) => u.title)).toEqual([expect.stringContaining('later')]);
  });
  it('decodes encoded slugs', async () => {
    await mkPost(orgA, 'café-guide'); await log(orgA, keyA, `/api/v1/content/posts/${encodeURIComponent('café-guide')}`, 200, ago(1));
    expect((await contentAnalytics(orgA, 7, NOW)).reads.top[0].slug).toBe('café-guide');
  });
});

describe('publishing', () => {
  it('counts what was published in the window, per week, and how many passed the quality check', async () => {
    await mkPost(orgA, 'p1', { publishedAt: ago(1), qualityReport: { passed: true } }); await mkPost(orgA, 'p2', { publishedAt: ago(2), qualityReport: { passed: false } }); await mkPost(orgA, 'p3', { publishedAt: ago(40) });
    await mkPost(orgA, 'f1', { status: 'failed', publishedAt: null });
    const r = await contentAnalytics(orgA, 30, NOW);
    expect(r.publishing).toMatchObject({ published: 3, publishedInWindow: 2, passedQualityInWindow: 1, failed: 1 });
    expect(r.publishing.perWeek.reduce((a, w) => a + w.published, 0)).toBe(2);
    expect(r.publishing.byStatus).toMatchObject({ published: 3, failed: 1 });
  });
});

describe('site check, keywords, webhooks and keys', () => {
  it('shows the score trend oldest first with the change since the previous check', async () => {
    for (const [d, score] of [[9, 60], [5, 72], [1, 66]] as const) await prisma.seoAudit.create({ data: { orgId: orgA, siteUrl: 'https://brightdental.com', status: 'done', stage: 'done', score, startedAt: ago(d), finishedAt: ago(d) } });
    await prisma.seoAudit.create({ data: { orgId: orgA, siteUrl: 'https://brightdental.com', status: 'running', startedAt: ago(0) } });
    const r = await contentAnalytics(orgA, 30, NOW);
    expect(r.seo.history.map((h) => h.score)).toEqual([60, 72, 66]); expect(r.seo.score).toBe(66); expect(r.seo.delta).toBe(-6);
    expect(r.insights.some((i) => i.level === 'warn' && /fell by 6/.test(i.text))).toBe(true);
  });
  it('summarises keyword coverage without dismissed ones', async () => {
    const k = (phrase: string, coverage: string, status = 'tracked') => prisma.keyword.create({ data: { orgId: orgA, phrase, phraseKey: phrase.replace(/\s/g, ''), source: 'manual', coverage, status } });
    await k('one', 'page'); await k('two', 'article'); await k('three', 'gap'); await k('four', 'unknown', 'suggested'); await k('five', 'gap', 'dismissed');
    expect((await contentAnalytics(orgA, 30, NOW)).keywords).toEqual({ total: 4, covered: 2, gaps: 1, unchecked: 1 });
  });
  it('counts webhook deliveries in the window and webhook states', async () => {
    const h = await prisma.contentWebhook.create({ data: { orgId: orgA, url: 'https://hooks.example.com/x', events: [], secret: 's', createdById: U.owner, status: 'disabled' } });
    const d = (id: string, status: string, at = NOW) => prisma.contentWebhookDelivery.create({ data: { id, orgId: orgA, webhookId: h.id, eventKey: id, type: 'post.published', payload: {}, status, createdAt: at } });
    await d('an_d1', 'delivered'); await d('an_d2', 'dead'); await d('an_d3', 'pending'); await d('an_d4', 'dead', ago(60));
    const r = await contentAnalytics(orgA, 30, NOW);
    expect(r.webhooks).toMatchObject({ delivered: 1, dead: 1, pending: 1, disabled: 1, active: 0 });
    expect(r.insights.filter((i) => i.level === 'warn').length).toBeGreaterThanOrEqual(2);
  });
  it('lists keys with their own request counts and flags revoked and expired ones as inactive', async () => {
    await prisma.contentApiKey.create({ data: { orgId: orgA, label: 'Old', prefix: 'rvx_o', keyHash: 'an_hash_old', createdById: U.owner, revokedAt: ago(1) } });
    await prisma.contentApiKey.create({ data: { orgId: orgA, label: 'Expired', prefix: 'rvx_e', keyHash: 'an_hash_exp', createdById: U.owner, expiresAt: ago(1) } });
    await log(orgA, keyA, '/api/v1/content/posts', 200, ago(1)); await log(orgA, keyA, '/api/v1/content/posts', 200, ago(1));
    const r = await contentAnalytics(orgA, 30, NOW);
    expect(r.keys.active).toBe(1); expect(r.keys.list.find((k) => k.label === 'Site')).toMatchObject({ requests: 2, active: true });
    expect(JSON.stringify(r)).not.toMatch(/an_hash|keyHash/);
    await prisma.contentApiKey.deleteMany({ where: { keyHash: { in: ['an_hash_old', 'an_hash_exp'] } } });
  });
});

describe('insights', () => {
  const base = { days: 30, api: { requests: 100, serverErrors: 0, rateLimited: 0, notFound: 0, errorRate: 0 }, publishing: { published: 3, publishedInWindow: 1, failed: 0 }, reads: { unread: 0, total: 50 }, keys: { active: 1 }, webhooks: { dead: 0, disabled: 0 }, seo: { delta: null, score: null } };
  it('says the site is reading cleanly when it is', () => expect(insightsFor(base).map((i) => i.level)).toEqual(['good']));
  it('warns when articles are published but there is no key, or no traffic', () => {
    expect(insightsFor({ ...base, keys: { active: 0 } })[0].text).toMatch(/no active API key/);
    expect(insightsFor({ ...base, api: { ...base.api, requests: 0 } })[0].text).toMatch(/has not asked RUNVAX/);
  });
  it('stays quiet when there is nothing published yet', () => expect(insightsFor({ ...base, publishing: { published: 0, publishedInWindow: 0, failed: 0 }, keys: { active: 0 }, api: { ...base.api, requests: 0 } })).toEqual([]));
  it('does not call a handful of failures an error rate', () => expect(insightsFor({ ...base, api: { ...base.api, requests: 10, errorRate: 0.5 } }).some((i) => /failed/.test(i.text))).toBe(false));
  it('warns on a high error rate once there is enough traffic', () => expect(insightsFor({ ...base, api: { ...base.api, requests: 40, errorRate: 0.25 } }).some((i) => /25% of your website/.test(i.text))).toBe(true));
});

describe('route', () => {
  it('lets a viewer read, and carries the honesty note', async () => {
    const r = await route(as(U.viewer, orgA, '?days=7')); expect(r.status).toBe(200);
    const b = await j(r); expect(b.days).toBe(7); expect(b.honesty).toMatch(/not a visitor/);
  });
  it('defaults an odd window to 30 days', async () => expect((await j(await route(as(U.owner, orgA, '?days=9999')))).days).toBe(30));
  it('never shows another organization\u2019s traffic, and keeps people out of organizations they do not belong to', async () => {
    await mkPost(orgB, 'secret-b'); await log(orgB, keyB, '/api/v1/content/posts/secret-b', 200, ago(1)); await log(orgA, keyA, '/api/v1/content/posts', 200, ago(1));
    const a = await j(await route(as(U.owner, orgA))); expect(a.api.requests).toBe(1); expect(JSON.stringify(a)).not.toMatch(/secret-b|Other site/);
    // Naming another organization in the header does not switch to it: the server falls back to the caller's own workspace.
    const spoof = await route(as(U.owner, orgB)); const sb = await j(spoof);
    if (spoof.status === 200) { expect(sb.api.requests).toBe(1); expect(JSON.stringify(sb)).not.toMatch(/secret-b|Other site/); } else expect([400, 403, 404]).toContain(spoof.status);
    const out = await route(as(U.outsider, orgA)); if (out.status === 200) expect(JSON.stringify(await j(out))).not.toMatch(/Site|Article/); else expect([400, 403, 404]).toContain(out.status);
  });
  it('requires sign-in', async () => { authed.userId = null; expect((await route(new NextRequest('http://localhost/x', { headers: { [ORG_HEADER]: orgA } }))).status).toBe(401); });
});

describe('retention', () => {
  it('deletes request logs older than the retention window and keeps newer ones', async () => {
    await log(orgA, keyA, '/api/v1/content/posts', 200, ago(LOG_RETENTION_DAYS + 5)); await log(orgA, keyA, '/api/v1/content/posts', 200, ago(LOG_RETENTION_DAYS - 5)); await log(orgB, keyB, '/api/v1/content/posts', 200, ago(1));
    expect(await pruneRequestLogs(NOW)).toBeGreaterThanOrEqual(1);
    expect(await prisma.contentApiRequestLog.count({ where: { orgId: orgA } })).toBe(1); expect(await prisma.contentApiRequestLog.count({ where: { orgId: orgB } })).toBe(1);
  });
});
