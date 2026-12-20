/**
 * Website knowledge discovery storage on a REAL disposable MySQL: organization isolation, one row per page, and the retention rule
 * (a failed or blocked fetch never removes knowledge that was already indexed).
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { buildScope } from '@/lib/org/scope';
import { loadWebsiteSource, registerCandidates, startScan, recordPage, finishScan } from '@/lib/knowledge/discovery/store';
import { crawlSite, type Candidate, type PageRead } from '@/lib/knowledge/discovery/discover';
import { canonicalize, urlHash } from '@/lib/knowledge/discovery/urls';
import { fakeWeb, html, lorem } from '../helpers/fakeSite';

const UA = 'u_kd_a', UB = 'u_kd_b';
let orgA = '', orgB = '';

async function wipe() {
  for (const t of ['KnowledgeJob', 'KnowledgeScan', 'KnowledgeFact', 'KnowledgeChunk', 'KnowledgePage', 'KnowledgeSource']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``);
  await prisma.$executeRawUnsafe('DELETE FROM `Membership` WHERE orgId IN (SELECT id FROM `Organization` WHERE slug LIKE ?)', 'kd-%');
  await prisma.$executeRawUnsafe('DELETE FROM `Organization` WHERE slug LIKE ?', 'kd-%');
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'u_kd_%');
}
const source = (userId: string, orgId: string | null, extra: Record<string, unknown> = {}) => prisma.knowledgeSource.create({ data: { userId, orgId, kind: 'website', name: 'acme', status: 'ready', ...extra } });
const cand = (url: string, extra: Partial<Candidate> = {}): Candidate => { const u = canonicalize(url)!; return { url: u.href, canonicalUrl: u.href, urlHash: urlHash(u), via: 'link', priority: 50, facet: 'general', depth: 1, lastmod: null, ...extra }; };
const ok = (c: Candidate, body: string, extra: Partial<PageRead> = {}): PageRead => ({ candidate: c, outcome: 'ok', kind: 'ok', httpStatus: 200, finalUrl: c.url, canonicalUrl: c.canonicalUrl, html: body, error: null, etag: null, lastModified: null, ...extra });
const fail = (c: Candidate, outcome: PageRead['outcome'], httpStatus: number | null, error: string): PageRead => ({ candidate: c, outcome, kind: 'http_error', httpStatus, finalUrl: null, canonicalUrl: c.canonicalUrl, html: null, error, etag: null, lastModified: null });

beforeEach(async () => {
  await wipe();
  await prisma.user.createMany({ data: [UA, UB].map((id) => ({ id, email: `${id}@kd.test`, name: id, emailVerified: new Date() })) });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'kd-a', kind: 'business', createdById: UA } })).id;
  orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'kd-b', kind: 'business', createdById: UB } })).id;
});
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('organization isolation', () => {
  it('a source is only reachable through its own organization scope', async () => {
    const s = await source(UA, orgA);
    const a = buildScope(UA, { orgId: orgA, orgKind: 'business', role: 'owner' }, true);
    const b = buildScope(UB, { orgId: orgB, orgKind: 'business', role: 'owner' }, true);
    expect((await loadWebsiteSource(a, s.id))?.id).toBe(s.id);
    expect(await loadWebsiteSource(b, s.id)).toBeNull();
  });
  it('a user who belongs to two organizations sees each one\'s sources only under that organization', async () => {
    const s1 = await source(UA, orgA); const s2 = await source(UA, orgB);
    const inA = buildScope(UA, { orgId: orgA, orgKind: 'business', role: 'admin' }, true);
    expect(await loadWebsiteSource(inA, s1.id)).not.toBeNull(); expect(await loadWebsiteSource(inA, s2.id)).toBeNull();
  });
  it('legacy rows (no orgId) are visible to their owner\'s personal organization, never to a business organization', async () => {
    const legacy = await source(UA, null);
    const personal = buildScope(UA, { orgId: 'org_personal_x', orgKind: 'personal', role: 'owner' }, true);
    const business = buildScope(UA, { orgId: orgA, orgKind: 'business', role: 'owner' }, true);
    const other = buildScope(UB, { orgId: 'org_personal_y', orgKind: 'personal', role: 'owner' }, true);
    expect(await loadWebsiteSource(personal, legacy.id)).not.toBeNull();
    expect(await loadWebsiteSource(business, legacy.id)).toBeNull();
    expect(await loadWebsiteSource(other, legacy.id)).toBeNull();
  });
  it('only website sources load as website sources', async () => {
    const pdf = await prisma.knowledgeSource.create({ data: { userId: UA, orgId: orgA, kind: 'pdf', name: 'x' } });
    expect(await loadWebsiteSource(buildScope(UA, { orgId: orgA, orgKind: 'business', role: 'owner' }, true), pdf.id)).toBeNull();
  });
  it('every row a scan writes carries the source\'s organization', async () => {
    const s = await source(UA, orgA); const c = cand('https://acme.com/about');
    await registerCandidates(s, [c]); const scan = await startScan(s, 'initial'); await recordPage(s, ok(c, html('About', lorem)));
    expect((await prisma.knowledgePage.findMany({ where: { sourceId: s.id } })).every((p) => p.orgId === orgA)).toBe(true);
    expect(scan.orgId).toBe(orgA);
  });
});

describe('pages', () => {
  it('registers each page once, whatever its URL spelling, and is safe to repeat', async () => {
    const s = await source(UA, orgA);
    const first = await registerCandidates(s, [cand('https://acme.com/about'), cand('http://www.acme.com/about/'), cand('https://acme.com/contact')]);
    expect(first.created).toBe(2);
    const again = await registerCandidates(s, [cand('https://acme.com/about'), cand('https://acme.com/contact')]);
    expect(again).toEqual({ created: 0, known: 2 });
    expect(await prisma.knowledgePage.count({ where: { sourceId: s.id } })).toBe(2);
  });
  it('the same URL can exist in two organizations without clashing', async () => {
    const a = await source(UA, orgA); const b = await source(UB, orgB);
    await registerCandidates(a, [cand('https://shared-host.com/about')]); await registerCandidates(b, [cand('https://shared-host.com/about')]);
    expect(await prisma.knowledgePage.count({ where: { orgId: orgA } })).toBe(1); expect(await prisma.knowledgePage.count({ where: { orgId: orgB } })).toBe(1);
  });
  it('keeps an owner exclusion, and never records a read for an excluded page', async () => {
    const s = await source(UA, orgA); const c = cand('https://acme.com/careers');
    await registerCandidates(s, [c], new Set([c.urlHash]));
    expect((await prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: s.id } })).status).toBe('excluded');
    await registerCandidates(s, [c]); await recordPage(s, ok(c, html('Careers', lorem)));
    const p = await prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: s.id } });
    expect(p.status).toBe('excluded'); expect(p.contentHash).toBeNull();
  });
  it('tells a new page, an unchanged page and a changed page apart by readable text, not markup', async () => {
    const s = await source(UA, orgA); const c = cand('https://acme.com/about'); await registerCandidates(s, [c]);
    expect(await recordPage(s, ok(c, html('About', lorem)))).toMatchObject({ isNew: true, changed: true });
    expect(await recordPage(s, ok(c, html('About', lorem, '<meta name="x" content="tracking-123">').replace('<nav>menu</nav>', '<nav>different menu</nav>')))).toMatchObject({ isNew: false, changed: false });
    expect(await recordPage(s, ok(c, html('About', lorem + 'We now open on Sundays.')))).toMatchObject({ isNew: false, changed: true });
    expect((await prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: s.id } })).lastChangedAt).not.toBeNull();
  });
  it('a 304 keeps the page as it was', async () => {
    const s = await source(UA, orgA); const c = cand('https://acme.com/about'); await registerCandidates(s, [c]);
    await recordPage(s, ok(c, html('About', lorem), { etag: '"v1"' }));
    const before = await prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: s.id } });
    expect(await recordPage(s, ok(c, null as unknown as string, { html: null }))).toMatchObject({ changed: false });
    const after = await prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: s.id } });
    expect(after.contentHash).toBe(before.contentHash); expect(after.etag).toBe('"v1"');
  });
});

describe('retention: a failed rescan never removes what was already learned', () => {
  async function learned() {
    const s = await source(UA, orgA, { lastSuccessAt: new Date('2026-12-01') }); const c = cand('https://acme.com/pricing'); await registerCandidates(s, [c]);
    await recordPage(s, ok(c, html('Pricing', lorem)));
    const page = await prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: s.id } });
    await prisma.knowledgeChunk.create({ data: { sourceId: s.id, userId: UA, orgId: orgA, pageId: page.id, idx: 0, text: 'Check-up £40', facet: 'pricing', sourceUrl: c.url } });
    await prisma.knowledgeFact.create({ data: { sourceId: s.id, orgId: orgA, pageId: page.id, type: 'price', subject: 'check-up', value: { amount: 40 }, evidence: 'Check-up £40' } });
    return { s, c, page };
  }
  it.each([
    ['the page now errors', (c: Candidate) => fail(c, 'failed', 500, 'The site answered 500.')],
    ['the site starts blocking us', (c: Candidate) => fail(c, 'robots_blocked', null, "The site's robots.txt asks tools not to read this page.")],
    ['the page is deleted', (c: Candidate) => fail(c, 'gone', 404, 'The site answered 404.')],
    ['the page becomes a duplicate', (c: Candidate) => fail(c, 'duplicate', 200, 'duplicate')],
  ])('keeps chunks and facts when %s', async (_n, mk) => {
    const { s, c, page } = await learned();
    await recordPage(s, mk(c));
    expect(await prisma.knowledgeChunk.count({ where: { pageId: page.id } })).toBe(1);
    expect(await prisma.knowledgeFact.count({ where: { pageId: page.id } })).toBe(1);
    expect((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: page.id } })).contentHash).toBe(page.contentHash);
  });
  it('counts consecutive failures and shows the reason, then resets after a good read', async () => {
    const { s, c, page } = await learned();
    await recordPage(s, fail(c, 'failed', 503, 'The site answered 503.')); await recordPage(s, fail(c, 'failed', 503, 'The site answered 503.'));
    let p = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: page.id } });
    expect(p).toMatchObject({ status: 'failed', failCount: 2, error: 'The site answered 503.' });
    await recordPage(s, ok(c, html('Pricing', lorem)));
    p = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: page.id } });
    expect(p).toMatchObject({ status: 'ok', failCount: 0, error: null });
  });
  it('a scan that read nothing does not move the source\'s last successful scan, and does not touch its status', async () => {
    const { s } = await learned();
    const scan = await startScan(s, 'scheduled');
    const status = await finishScan(s, scan.id, { discovered: 3, processed: 0, failed: 3, changed: 0, removed: 0 }, ['x'], 'The site did not answer.');
    const after = await prisma.knowledgeSource.findUniqueOrThrow({ where: { id: s.id } });
    expect(status).toBe('failed'); expect(after.lastSuccessAt?.toISOString().slice(0, 10)).toBe('2026-12-01'); expect(after.status).toBe('ready'); expect(after.lastScanAt).not.toBeNull();
  });
  it('records ok, partial and failed scans in the history and moves lastSuccessAt only when something was read', async () => {
    const s = await source(UA, orgA);
    const s1 = await startScan(s, 'initial'); expect(await finishScan(s, s1.id, { discovered: 4, processed: 4, failed: 0, changed: 4, removed: 0 }, [])).toBe('ok');
    const s2 = await startScan(s, 'scheduled'); expect(await finishScan(s, s2.id, { discovered: 4, processed: 3, failed: 1, changed: 0, removed: 0 }, [])).toBe('partial');
    expect((await prisma.knowledgeScan.findMany({ where: { sourceId: s.id }, orderBy: { startedAt: 'asc' } })).map((x) => x.status)).toEqual(['ok', 'partial']);
    expect((await prisma.knowledgeSource.findUniqueOrThrow({ where: { id: s.id } })).lastSuccessAt).not.toBeNull();
  });
});

describe('end to end: crawl a fixture site into the database', () => {
  it('stores every page read with its outcome and a scan summary', async () => {
    const A = 'https://acme-dental.com'; const s = await source(UA, orgA);
    const w = fakeWeb({ pages: { [`${A}/`]: html('Acme', `${lorem}<a href="/about">a</a><a href="/gone">g</a>`), [`${A}/about`]: html('About', lorem + ' Open Monday to Friday.') } });
    const crawl = await crawlSite({ siteUrl: 'acme-dental.com', deps: w.deps });
    const scan = await startScan(s, 'initial'); await registerCandidates(s, crawl.discovery.candidates);
    let processed = 0, failed = 0, changed = 0, removed = 0;
    for (const p of crawl.pages) { const r = await recordPage(s, p); if (p.outcome === 'ok') { processed++; if (r?.changed) changed++; } else if (p.outcome === 'gone') removed++; else failed++; }
    const status = await finishScan(s, scan.id, { discovered: crawl.discovery.candidates.length, processed, failed, changed, removed }, crawl.discovery.notes);
    const pages = await prisma.knowledgePage.findMany({ where: { sourceId: s.id }, orderBy: { url: 'asc' } });
    expect(pages.map((p) => [new URL(p.url).pathname, p.status])).toEqual([['/', 'ok'], ['/about', 'ok'], ['/gone', 'gone']]);
    expect(pages.find((p) => p.url.endsWith('/about'))!.title).toBe('About');
    expect(status).toBe('ok'); expect((await prisma.knowledgeScan.findUniqueOrThrow({ where: { id: scan.id } })).processed).toBe(2);
  });
});

describe('cleanup', () => {
  it('removing a source removes its pages, chunks, facts, scans and jobs', async () => {
    const s = await source(UA, orgA); const c = cand('https://acme.com/a'); await registerCandidates(s, [c]); await recordPage(s, ok(c, html('A', lorem)));
    const page = await prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: s.id } });
    await prisma.knowledgeChunk.create({ data: { sourceId: s.id, userId: UA, pageId: page.id, idx: 0, text: 't' } });
    await prisma.knowledgeFact.create({ data: { sourceId: s.id, pageId: page.id, type: 'phone', value: '1', evidence: 'e' } });
    await startScan(s, 'initial'); await prisma.knowledgeJob.create({ data: { sourceId: s.id, type: 'scan' } });
    await prisma.knowledgeSource.delete({ where: { id: s.id } });
    for (const t of ['knowledgePage', 'knowledgeChunk', 'knowledgeFact', 'knowledgeScan', 'knowledgeJob'] as const) expect(await (prisma[t] as unknown as { count: () => Promise<number> }).count()).toBe(0);
  });
});
