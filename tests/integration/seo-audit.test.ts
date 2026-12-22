/** Website audit, keyword mapping and the dashboard routes on a REAL disposable MySQL with a fixture internet. No live network or model. */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_sa_a' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireUser: vi.fn(),
}));
vi.mock('@/lib/ai', async (orig) => ({ ...(await orig<typeof import('@/lib/ai')>()), hasProvider: () => false }));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { startAudit, runAuditStep } from '@/lib/seo/audit';
import { addKeyword, mapKeywords } from '@/lib/seo/keywords';
import { enqueue, claim } from '@/lib/content/jobs';
import { fakeWeb, html, lorem } from '../helpers/fakeSite';
import { GET as seoGet } from '@/app/api/client-acquisition/content/seo/route';
import { GET as issuesGet } from '@/app/api/client-acquisition/content/seo/issues/route';
import { PATCH as issuePatch } from '@/app/api/client-acquisition/content/seo/issues/[id]/route';
import { GET as kwGet, POST as kwPost } from '@/app/api/client-acquisition/content/keywords/route';
import { PATCH as kwPatch } from '@/app/api/client-acquisition/content/keywords/[id]/route';
import { POST as kwTopic } from '@/app/api/client-acquisition/content/keywords/[id]/topic/route';

const U = { a: 'u_sa_a', b: 'u_sa_b', v: 'u_sa_viewer' };
let orgA = '', orgB = '';
const SITE = 'https://brightdental.com';
const as = (userId: string, org: string, body?: unknown, method = 'POST') => { authed.userId = userId; return new NextRequest('http://localhost/x', { method, headers: { [ORG_HEADER]: org, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });
const j = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const page = (title: string, h1: string, links = '') => html(title, `<h1>${h1}</h1><p>${lorem.repeat(8)}</p>${links}`, '<meta name="description" content="A family dental practice offering check-ups, whitening and emergency care for the whole family in the city."><meta name="viewport" content="width=device-width"><link rel="canonical" href="' + SITE + '/">').replace('<html>', '<html lang="en">');
const site = (extra: Record<string, string> = {}) => fakeWeb({ pages: {
  [SITE + '/robots.txt']: `User-agent: *\nDisallow: /private\nSitemap: ${SITE}/sitemap.xml`,
  [SITE + '/sitemap.xml']: `<?xml version="1.0"?><urlset><url><loc>${SITE}/</loc></url><url><loc>${SITE}/implants</loc></url></urlset>`,
  [SITE + '/']: page('Bright Dental clinic in the city centre', 'Bright Dental', '<a href="/implants">Implants</a> <a href="/missing">Old offer</a>'),
  [SITE + '/implants']: page('Dental implants and aftercare at Bright Dental', 'Dental implants', '<a href="/">Home</a>'),
  ...extra,
} });
const run = async (orgId: string, deps: ReturnType<typeof site>['deps']) => {
  const r = await startAudit(orgId, SITE, 'manual', U.a); if ('error' in r) throw new Error(r.error);
  let n = 0; const job = { orgId, payload: { auditId: r.audit.id } };
  while (!(await runAuditStep(job, { deps, budgetMs: 20_000 })).done && n++ < 20);
  return prisma.seoAudit.findUniqueOrThrow({ where: { id: r.audit.id } });
};
const clear = async () => { for (const id of [orgA, orgB]) { await prisma.seoIssue.deleteMany({ where: { orgId: id } }); await prisma.seoAudit.deleteMany({ where: { orgId: id } }); await prisma.keyword.deleteMany({ where: { orgId: id } }); await prisma.contentJob.deleteMany({ where: { orgId: id } }); await prisma.contentOpportunity.deleteMany({ where: { orgId: id } }); await prisma.blogPost.deleteMany({ where: { orgId: id } }); } };

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'sa-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'sa-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_sa_' } } });
}
beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@sa.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  const mk = async (slug: string, u: string) => { const o = await prisma.organization.create({ data: { name: slug, slug: `sa-${slug}`, kind: 'business' } }); await prisma.membership.create({ data: { orgId: o.id, userId: u, role: 'owner' } }); return o.id; };
  orgA = await mk('a', U.a); orgB = await mk('b', U.b);
  await prisma.membership.create({ data: { orgId: orgA, userId: U.v, role: 'viewer' } });
});
beforeEach(clear);
afterAll(wipe);

describe('website audit', () => {
  it('reads the site politely and reports real problems, including a broken link', async () => {
    const w = site(); const a = await run(orgA, w.deps);
    expect(a.status).toBe('done'); expect(a.pagesChecked).toBeGreaterThanOrEqual(2); expect(a.score).toBeGreaterThan(0);
    const issues = await prisma.seoIssue.findMany({ where: { orgId: orgA } });
    expect(issues.some((i) => i.code === 'broken_link_internal' && /missing/.test(i.detail + (i.url ?? '')))).toBe(true);
    expect(w.requests.every((r) => /RUNVAX/.test(r.userAgent))).toBe(true);
    expect(w.requests.some((r) => r.url.includes('/private'))).toBe(false);
  });
  it('does not crawl pages that robots.txt forbids', async () => {
    const w = site({ [SITE + '/robots.txt']: 'User-agent: *\nDisallow: /implants\n', [SITE + '/sitemap.xml']: `<urlset><url><loc>${SITE}/implants</loc></url></urlset>` });
    await run(orgA, w.deps);
    expect(w.requests.filter((r) => r.url === SITE + '/implants')).toHaveLength(0);
  });
  it('fails clearly when no page can be read', async () => {
    const a = await run(orgA, fakeWeb({ pages: { [SITE + '/robots.txt']: 'User-agent: *\nAllow: /' } }).deps);
    expect(a.status).toBe('failed'); expect(a.error).toBeTruthy();
  });
  it('resumes across slices and reuses a running audit instead of starting a second', async () => {
    const first = await startAudit(orgA, SITE, 'manual', U.a); const second = await startAudit(orgA, SITE, 'manual', U.a);
    expect('error' in first || 'error' in second).toBe(false);
    if (!('error' in first) && !('error' in second)) { expect(second.started).toBe(false); expect(second.audit.id).toBe(first.audit.id); }
    expect(await prisma.contentJob.count({ where: { orgId: orgA, type: 'seo_audit' } })).toBe(1);
    const tiny = await runAuditStep({ orgId: orgA, payload: { auditId: (first as any).audit.id } }, { deps: site().deps, budgetMs: 1 }); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!tiny.done) { const done = await runAuditStep({ orgId: orgA, payload: { auditId: (first as any).audit.id } }, { deps: site().deps, budgetMs: 20_000 }); expect(done.done).toBe(true); } // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await prisma.seoAudit.findFirstOrThrow({ where: { orgId: orgA } })).status).toBe('done');
  });
  it('marks a problem fixed when it is gone, and keeps a dismissed one dismissed', async () => {
    await run(orgA, site().deps);
    const broken = await prisma.seoIssue.findFirstOrThrow({ where: { orgId: orgA, code: 'broken_link_internal' } });
    const r = await issuePatch(as(U.a, orgA, { dismissed: true }, 'PATCH'), withId(broken.id)); expect(r.status).toBe(200);
    await prisma.seoAudit.updateMany({ where: { orgId: orgA }, data: { startedAt: new Date(Date.now() - 3_600_000) } });
    await run(orgA, site().deps);
    expect((await prisma.seoIssue.findUniqueOrThrow({ where: { id: broken.id } })).status).toBe('dismissed');
    // fix the page: the link is gone, so a later audit with the link removed marks other issues resolved
    await prisma.seoAudit.updateMany({ where: { orgId: orgA }, data: { startedAt: new Date(Date.now() - 3_600_000) } });
    await run(orgA, site({ [SITE + '/']: page('Bright Dental clinic in the city centre', 'Bright Dental', '<a href="/implants">Implants</a>') }).deps);
    expect((await prisma.seoIssue.findMany({ where: { orgId: orgA, status: 'open', code: 'broken_link_internal' } }))).toHaveLength(0);
  });
  it('marks a problem fixed once an audit that read the page no longer finds it', async () => {
    await run(orgA, site().deps);
    const broken = await prisma.seoIssue.findFirstOrThrow({ where: { orgId: orgA, code: 'broken_link_internal' } }); expect(broken.status).toBe('open');
    await prisma.seoAudit.updateMany({ where: { orgId: orgA }, data: { startedAt: new Date(Date.now() - 3_600_000) } });
    await run(orgA, site({ [SITE + '/']: page('Bright Dental clinic in the city centre', 'Bright Dental', '<a href="/implants">Implants</a>') }).deps);
    const after = await prisma.seoIssue.findUniqueOrThrow({ where: { id: broken.id } }); expect(after.status).toBe('fixed'); expect(after.fixedAt).not.toBeNull();
  });
  it('reports two articles aiming at the same keyword', async () => {
    for (const s of ['one', 'two']) await prisma.blogPost.create({ data: { orgId: orgA, slug: s, title: `Implant aftercare ${s}`, excerpt: 'e', contentHtml: '<p>x</p>', status: 'draft', primaryKeyword: 'dental implant aftercare' } });
    await run(orgA, site().deps);
    expect(await prisma.seoIssue.count({ where: { orgId: orgA, code: 'keyword_cannibalisation' } })).toBe(1);
  });
  it('keeps one organization’s audits and issues away from another', async () => {
    await run(orgA, site().deps);
    expect(await prisma.seoIssue.count({ where: { orgId: orgB } })).toBe(0);
    const b = await j(await seoGet(as(U.b, orgB, undefined, 'GET'))); expect(b.audit).toBeNull(); expect(b.issues).toHaveLength(0);
    const a = await j(await seoGet(as(U.a, orgA, undefined, 'GET'))); expect(a.audit.status).toBe('done'); expect(a.cannotSee.length).toBeGreaterThan(0);
    const some = await prisma.seoIssue.findFirstOrThrow({ where: { orgId: orgA } });
    expect((await issuePatch(as(U.b, orgB, { dismissed: true }, 'PATCH'), withId(some.id))).status).toBe(404);
    expect((await j(await issuesGet(as(U.b, orgB, undefined, 'GET')))).issues).toHaveLength(0);
  });
  it('lets a viewer read but not change', async () => {
    await run(orgA, site().deps);
    expect((await seoGet(as(U.v, orgA, undefined, 'GET'))).status).toBe(200);
    const some = await prisma.seoIssue.findFirstOrThrow({ where: { orgId: orgA } });
    expect((await issuePatch(as(U.v, orgA, { dismissed: true }, 'PATCH'), withId(some.id))).status).toBe(403);
  });
  it('queues one job per audit', async () => {
    const x = await enqueue(orgA, 'seo_audit', 'k1', {}); const y = await enqueue(orgA, 'seo_audit', 'k1', {});
    expect(x.created).toBe(true); expect(y.created).toBe(false); expect((await claim({ orgId: orgA }))?.type).toBe('seo_audit');
  });
});

describe('keywords', () => {
  it('adds, dedupes, and maps a keyword to an existing page, an article, or a gap', async () => {
    await run(orgA, site().deps);
    await prisma.blogPost.create({ data: { orgId: orgA, slug: 'whitening', title: 'Teeth whitening guide', excerpt: 'e', contentHtml: '<p>x</p>', status: 'published', publishedAt: new Date(), primaryKeyword: 'teeth whitening' } });
    for (const p of ['dental implants', 'teeth whitening', 'invisalign for adults']) expect('id' in (await addKeyword(orgA, p))).toBe(true);
    expect('error' in (await addKeyword(orgA, 'Dental  Implants!'))).toBe(true);
    await mapKeywords(orgA);
    const by = Object.fromEntries((await prisma.keyword.findMany({ where: { orgId: orgA } })).map((k) => [k.phrase, k]));
    expect(by['dental implants'].coverage).toBe('page'); expect(by['teeth whitening'].coverage).toBe('article'); expect(by['invisalign for adults'].coverage).toBe('gap');
  });
  it('works through the routes, isolates organizations, and turns a gap into a topic', async () => {
    const c = await kwPost(as(U.a, orgA, { phrase: 'invisalign for adults' })); expect(c.status).toBe(201); const { id } = await j(c);
    const list = await j(await kwGet(as(U.a, orgA, undefined, 'GET'))); expect(list.keywords).toHaveLength(1); expect(list.note).toMatch(/not measured/);
    expect((await j(await kwGet(as(U.b, orgB, undefined, 'GET')))).keywords).toHaveLength(0);
    expect((await kwPatch(as(U.b, orgB, { status: 'dismissed' }, 'PATCH'), withId(id))).status).toBe(404);
    expect((await kwTopic(as(U.b, orgB), withId(id))).status).toBe(404);
    expect((await kwTopic(as(U.a, orgA), withId(id))).status).toBe(201);
    expect(await prisma.contentOpportunity.count({ where: { orgId: orgA } })).toBe(1);
    expect((await kwPatch(as(U.a, orgA, { status: 'bogus' }, 'PATCH'), withId(id))).status).toBe(400);
    expect((await kwPost(as(U.v, orgA, { phrase: 'x y z' }))).status).toBe(403);
  });
});
