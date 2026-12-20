/**
 * The website knowledge scanner on a REAL disposable MySQL: queueing and leases, resumable scans, change detection, deleted pages,
 * retention when a rescan fails, source management and permissions, and organization isolation.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { buildScope } from '@/lib/org/scope';
import { createWebsiteSource, requestRescan, setPageExcluded, updateWebsiteConfig, removeWebsite, sourceOverview, listPages, KnowledgeAccessError } from '@/lib/knowledge/discovery/manage';
import { claimJob, enqueueScan, payloadOf } from '@/lib/knowledge/discovery/jobs';
import { runTick, enqueueDueScans } from '@/lib/knowledge/discovery/scheduler';
import { reconcileFacts } from '@/lib/knowledge/discovery/process';
import { refreshWebsite } from '@/lib/knowledge/ingest';
import { GET as cron } from '@/app/api/cron/knowledge-scan/route';
import type { LlmDeps } from '@/lib/knowledge/discovery/llmFacts';
import { fakeWeb, html, lorem, type FakeSiteSpec } from '../helpers/fakeSite';

const UA = 'u_ks_a', UB = 'u_ks_b'; let orgA = '', orgB = ''; const H = 'https://acme-dental.com';
const scopeA = (role = 'owner') => buildScope(UA, { orgId: orgA, orgKind: 'business', role }, true);
const scopeB = (role = 'owner') => buildScope(UB, { orgId: orgB, orgKind: 'business', role }, true);
async function wipe() {
  for (const t of ['KnowledgeJob', 'KnowledgeScan', 'KnowledgeFact', 'KnowledgeChunk', 'KnowledgePage', 'KnowledgeSource']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``);
  await prisma.$executeRawUnsafe('DELETE FROM `Organization` WHERE slug LIKE ?', 'ks-%'); await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'u_ks_%');
}
const nav = (...p: string[]) => p.map((x) => `<a href="${x}">l</a>`).join(' ');
const ld = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Dentist', name: 'Acme Dental', telephone: '+44 20 7946 0958', openingHoursSpecification: [{ dayOfWeek: ['Monday'], opens: '09:00', closes: '17:00' }] })}</script>`;
type Pages = Record<string, string | { status?: number; headers?: Record<string, string>; body?: string }>;
const site = (extra: Pages = {}): Pages => ({
  [`${H}/`]: { headers: { 'content-type': 'text/html', etag: '"home1"' }, body: html('Acme Dental', `${lorem}${nav('/services', '/contact', '/pricing')}`, ld) },
  [`${H}/services`]: { headers: { 'content-type': 'text/html', etag: '"svc1"' }, body: html('Services', '<p>We offer check-ups, hygiene visits, teeth whitening and emergency appointments for children and adults.</p>') },
  [`${H}/contact`]: { headers: { 'content-type': 'text/html', etag: '"con1"' }, body: html('Contact', '<p>Visit us at 1 High St, London. Call 020 7946 0958 or email hello@acme-dental.com to book an appointment.</p>') },
  [`${H}/pricing`]: { headers: { 'content-type': 'text/html', etag: '"pri1"' }, body: html('Pricing', '<p>A check-up costs £40. Teeth whitening costs £250 per session.</p>') },
  ...extra,
});
const deps = (pages: Pages, o: Partial<FakeSiteSpec> = {}, llm: LlmDeps | null = null) => { const w = fakeWeb({ pages, ...o }); return { w, deps: { http: w.deps, process: { llm } } }; };
const tick = async (pages: Pages, o: { spec?: Partial<FakeSiteSpec>; llm?: LlmDeps | null; budgetMs?: number; onlySource?: string } = {}) => { const d = deps(pages, o.spec, o.llm ?? null); const r = await runTick({ deps: d.deps, budgetMs: o.budgetMs ?? 50_000, onlySource: o.onlySource }); return { ...r, w: d.w }; };
const fresh = async (pages: Pages = site()) => { const { source } = await createWebsiteSource(scopeA(), 'acme-dental.com'); const r = await tick(pages); return { source, ...r }; };
const src = (id: string) => prisma.knowledgeSource.findUniqueOrThrow({ where: { id } });
const chunkTexts = async (id: string, end?: string) => (await prisma.knowledgeChunk.findMany({ where: { sourceId: id, ...(end ? { sourceUrl: { endsWith: end } } : {}) } })).map((c) => c.text).join('\n');
const page = (id: string, end: string) => prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: id, url: { endsWith: end } } });
const makeDue = (id: string) => prisma.knowledgeSource.update({ where: { id }, data: { nextScanAt: new Date(Date.now() - 1000) } });
const rescan = async (id: string, pages: Pages, o: Parameters<typeof tick>[1] = {}) => { await makeDue(id); return tick(pages, o); };
const clearCooldown = (id: string) => prisma.knowledgeScan.updateMany({ where: { sourceId: id }, data: { finishedAt: new Date(Date.now() - 3_600_000) } });

beforeEach(async () => {
  await wipe();
  await prisma.user.createMany({ data: [UA, UB].map((id) => ({ id, email: `${id}@ks.test`, name: id, emailVerified: new Date() })) });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'ks-a', kind: 'business', createdById: UA } })).id;
  orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'ks-b', kind: 'business', createdById: UB } })).id;
});
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('first scan', () => {
  it('adds a website, scans it, and leaves a ready source with a next check time', async () => {
    const { source: s0, created } = await createWebsiteSource(scopeA(), 'https://Acme-Dental.com/about?utm=x');
    expect(created).toBe(true); expect(s0).toMatchObject({ status: 'pending', orgId: orgA, kind: 'website', name: 'acme-dental.com' });
    expect(await prisma.knowledgeJob.count({ where: { sourceId: s0.id, status: 'queued' } })).toBe(1);
    const r = await tick(site());
    expect(r.ran.map((x) => x.state)).toEqual(['done']);
    const s = await src(s0.id); expect(s.status).toBe('ready'); expect(s.error).toBeNull(); expect(s.lastSuccessAt).not.toBeNull(); expect(s.chars).toBeGreaterThan(100);
    expect(s.nextScanAt!.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000); expect((s.meta as { pages: number }).pages).toBe(4);
    const scans = await prisma.knowledgeScan.findMany({ where: { sourceId: s.id } }); expect(scans).toHaveLength(1); expect(scans[0]).toMatchObject({ trigger: 'initial', status: 'ok', processed: 4 });
    expect(await prisma.knowledgeFact.count({ where: { sourceId: s.id, orgId: orgA } })).toBeGreaterThan(2);
  });
  it('adding the same site twice (any spelling) returns the one source and queues one scan', async () => {
    const a = await createWebsiteSource(scopeA(), 'acme-dental.com'); const b = await createWebsiteSource(scopeA(), 'https://www.acme-dental.com/');
    expect(b.created).toBe(false); expect(b.source.id).toBe(a.source.id); expect(await prisma.knowledgeJob.count()).toBe(1);
    expect((await createWebsiteSource(scopeB(), 'acme-dental.com')).created).toBe(true); // another organization may learn the same site
  });
  it('rejects non-public addresses', async () => {
    for (const u of ['http://127.0.0.1', 'localhost', 'http://169.254.169.254', 'intranet.local', 'javascript:alert(1)']) await expect(createWebsiteSource(scopeA(), u)).rejects.toBeInstanceOf(KnowledgeAccessError);
    expect(await prisma.knowledgeSource.count()).toBe(0);
  });
  it('a site that cannot be read marks the first scan failed, says why, and does not retry by itself', async () => {
    const { source } = await createWebsiteSource(scopeA(), 'acme-dental.com');
    await tick({ [`${H}/`]: { status: 500 } }, { spec: { failTimes: {} } });
    const s = await src(source.id); expect(s.status).toBe('failed'); expect(s.error).toMatch(/500/); expect(s.nextScanAt).toBeNull(); expect(s.lastSuccessAt).toBeNull();
    expect((await prisma.knowledgeScan.findFirstOrThrow({ where: { sourceId: s.id } })).status).toBe('failed');
  });
});

describe('queue and leases', () => {
  it('one scan per source: asking again while one waits returns the same job, and a manual request upgrades a scheduled one', async () => {
    const { source } = await createWebsiteSource(scopeA(), 'acme-dental.com');
    const again = await requestRescan(scopeA(), source.id); expect(again.queued).toBe(false);
    await prisma.knowledgeJob.deleteMany({}); const sch = await enqueueScan(source, 'scheduled'); const man = await enqueueScan(source, 'manual');
    expect(man.job.id).toBe(sch.job.id); expect(payloadOf(man.job).trigger).toBe('manual'); expect(await prisma.knowledgeJob.count()).toBe(1);
  });
  it('two ticks can never claim the same job; an expired lease can be taken over', async () => {
    const { source } = await createWebsiteSource(scopeA(), 'acme-dental.com');
    const claims = await Promise.all([claimJob(new Date()), claimJob(new Date()), claimJob(new Date())]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await claimJob(new Date())).toBeNull(); // leased
    expect(await claimJob(new Date(Date.now() + 10 * 60_000))).not.toBeNull(); // lease ran out: the tick that held it died
    void source;
  });
  it('a scan carries on over several ticks without repeating work or opening a second scan', async () => {
    const { source } = await createWebsiteSource(scopeA(), 'acme-dental.com');
    const t1 = await tick(site(), { spec: { latencyMs: 6000 }, budgetMs: 40_000 });
    expect(t1.ran.map((x) => x.state)).toEqual(['continued']);
    let s = await src(source.id); expect(s.status).toBe('scanning');
    const job = await prisma.knowledgeJob.findFirstOrThrow({ where: { sourceId: source.id } }); expect(job.status).toBe('queued'); expect(job.attempts).toBe(0);
    let guard = 0; while ((await prisma.knowledgeJob.count({ where: { sourceId: source.id, status: 'queued' } })) && guard++ < 6) await tick(site(), { spec: { latencyMs: 6000 }, budgetMs: 40_000 });
    s = await src(source.id); expect(s.status).toBe('ready');
    expect(await prisma.knowledgeScan.count({ where: { sourceId: source.id } })).toBe(1);
    expect((await prisma.knowledgePage.findMany({ where: { sourceId: source.id, status: 'ok' } })).length).toBe(4);
  });
  it('the cron route needs the secret, and runs a tick when it has it', async () => {
    process.env.CRON_SECRET = 'test-secret';
    expect((await cron(new NextRequest('http://x/api/cron/knowledge-scan'))).status).toBe(401);
    const ok = await cron(new NextRequest('http://x/api/cron/knowledge-scan', { headers: { authorization: 'Bearer test-secret' } }));
    expect(ok.status).toBe(200); expect(await ok.json()).toMatchObject({ queued: 0, ran: 0 });
    delete process.env.CRON_SECRET;
  });
});

describe('daily change detection', () => {
  it('asks for pages with their ETag and does no processing and no AI call for pages that did not change', async () => {
    const { source } = await fresh();
    const calls = { n: 0 }; const llm: LlmDeps = { complete: async () => { calls.n++; return '{"facts":[]}'; } };
    const ids = (await prisma.knowledgeChunk.findMany({ where: { sourceId: source.id }, select: { id: true } })).map((c) => c.id).sort();
    const r = await rescan(source.id, site(), { llm });
    expect(r.ran[0].state).toBe('done'); expect(calls.n).toBe(0);
    expect(r.w.requests.filter((q) => q.headers['If-None-Match']).length).toBeGreaterThanOrEqual(3);
    expect((await prisma.knowledgeChunk.findMany({ where: { sourceId: source.id }, select: { id: true } })).map((c) => c.id).sort()).toEqual(ids);
    const scan = await prisma.knowledgeScan.findFirstOrThrow({ where: { sourceId: source.id, trigger: 'scheduled' } }); expect(scan).toMatchObject({ status: 'ok', changed: 0, removed: 0, failed: 0 });
    expect((await src(source.id)).lastSuccessAt!.getTime()).toBeGreaterThan(source.createdAt.getTime());
  });
  it('trusts a sitemap that says nothing changed: only robots, sitemap and the home page are fetched', async () => {
    const map = `<urlset>${['services', 'contact', 'pricing'].map((p) => `<url><loc>${H}/${p}</loc><lastmod>2020-01-01</lastmod></url>`).join('')}</urlset>`;
    const pages = site({ [`${H}/sitemap.xml`]: { headers: { 'content-type': 'application/xml' }, body: map } });
    const { source } = await fresh(pages);
    const r = await rescan(source.id, pages);
    const fetched = r.w.requests.map((q) => new URL(q.url).pathname);
    expect(fetched).not.toContain('/services'); expect(fetched).not.toContain('/contact'); expect(fetched).not.toContain('/pricing');
    expect(fetched).toContain('/sitemap.xml'); expect(fetched).toContain('/');
    expect((await src(source.id)).lastSuccessAt!.getTime()).toBeGreaterThan(source.createdAt.getTime());
  });
  it('re-reads only the page that changed, and replaces what it taught', async () => {
    const { source } = await fresh(); const svc = (await prisma.knowledgeChunk.findMany({ where: { sourceId: source.id, sourceUrl: { endsWith: '/services' } } })).map((c) => c.id);
    const changed = site({ [`${H}/pricing`]: { headers: { 'content-type': 'text/html', etag: '"pri2"' }, body: html('Pricing', '<p>A check-up costs £55. Teeth whitening costs £300 per session.</p>') } });
    const r = await rescan(source.id, changed);
    const scan = await prisma.knowledgeScan.findFirstOrThrow({ where: { sourceId: source.id, trigger: 'scheduled' } }); expect(scan.changed).toBe(1);
    const t = await chunkTexts(source.id, '/pricing'); expect(t).toContain('£300'); expect(t).not.toContain('£250');
    expect((await prisma.knowledgeChunk.findMany({ where: { sourceId: source.id, sourceUrl: { endsWith: '/services' } } })).map((c) => c.id)).toEqual(svc);
    void r;
  });
  it('picks up a new page linked from a known page, in the same scan', async () => {
    const { source } = await fresh();
    const pages = site({ [`${H}/`]: { headers: { 'content-type': 'text/html' }, body: html('Acme Dental', `${lorem}${nav('/services', '/contact', '/pricing', '/emergency')}`, ld) }, [`${H}/emergency`]: html('Emergency', '<p>Emergency appointments are available the same day for registered patients across the city.</p>') });
    await rescan(source.id, pages);
    expect((await page(source.id, '/emergency')).status).toBe('ok'); expect(await chunkTexts(source.id, '/emergency')).toContain('Emergency appointments');
  });
});

describe('retention: a bad rescan never takes knowledge away', () => {
  const snapshot = async (id: string) => ({ chunks: (await prisma.knowledgeChunk.findMany({ where: { sourceId: id }, select: { id: true }, orderBy: { id: 'asc' } })).map((c) => c.id), facts: (await prisma.knowledgeFact.findMany({ where: { sourceId: id }, select: { id: true }, orderBy: { id: 'asc' } })).map((c) => c.id) });
  it.each([
    ['the whole website is down', { [`${H}/`]: { status: 503 } }],
    ['robots.txt starts refusing us', { [`${H}/robots.txt`]: { status: 403 }, ...site() }],
    ['robots.txt disallows everything', { [`${H}/robots.txt`]: 'User-agent: *\nDisallow: /', ...site() }],
  ])('keeps everything, stays ready and reports the problem when %s', async (_n, bad) => {
    const { source } = await fresh(); const before = await snapshot(source.id); const lastOk = (await src(source.id)).lastSuccessAt!;
    await rescan(source.id, bad as Pages);
    const s = await src(source.id); expect(s.status).toBe('ready'); expect(s.error).toMatch(/last check failed/i); expect(s.lastSuccessAt).toEqual(lastOk);
    expect(s.nextScanAt!.getTime() - Date.now()).toBeLessThan(7 * 3_600_000); // tried again in hours, not tomorrow
    expect(await snapshot(source.id)).toEqual(before);
    expect((await prisma.knowledgeScan.findMany({ where: { sourceId: source.id }, orderBy: { startedAt: 'desc' } }))[0].status).toBe('failed');
  });
  it('a rescan that is still running never switches the source off, and success clears the old error', async () => {
    const { source } = await fresh(); await rescan(source.id, { [`${H}/`]: { status: 503 } });
    expect((await src(source.id)).error).toBeTruthy();
    await makeDue(source.id); await tick(site({ [`${H}/pricing`]: html('Pricing', '<p>A check-up costs £60.</p>') }), { spec: { latencyMs: 9000 }, budgetMs: 30_000 });
    const mid = await src(source.id); expect(mid.status).toBe('ready'); // continued, not "scanning"
    let guard = 0; while ((await prisma.knowledgeJob.count({ where: { sourceId: source.id, status: 'queued' } })) && guard++ < 8) await tick(site({ [`${H}/pricing`]: html('Pricing', '<p>A check-up costs £60.</p>') }), { spec: { latencyMs: 9000 }, budgetMs: 30_000 });
    const end = await src(source.id); expect(end.status).toBe('ready'); expect(end.error).toBeNull();
  });
  it('keeps what a page taught if it breaks for one scan, and heals when it comes back', async () => {
    const { source } = await fresh(); const t0 = await chunkTexts(source.id, '/pricing');
    await rescan(source.id, site({ [`${H}/pricing`]: { status: 500 } }));
    expect(await chunkTexts(source.id, '/pricing')).toBe(t0); const pg = await page(source.id, '/pricing'); expect(pg).toMatchObject({ status: 'failed', failCount: 1 }); expect(pg.error).toMatch(/500/);
    expect((await src(source.id)).status).toBe('ready');
    await rescan(source.id, site()); expect(await page(source.id, '/pricing')).toMatchObject({ status: 'ok', failCount: 0, error: null });
  });
});

describe('deleted pages', () => {
  it('removes what a page taught only after it is gone in two scans in a row', async () => {
    const { source } = await fresh(); const gone = site({ [`${H}/pricing`]: { status: 404 } });
    await rescan(source.id, gone);
    expect(await chunkTexts(source.id, '/pricing')).toContain('£250'); expect(await page(source.id, '/pricing')).toMatchObject({ status: 'gone', failCount: 1 });
    await rescan(source.id, gone);
    expect(await chunkTexts(source.id, '/pricing')).toBe(''); expect(await page(source.id, '/pricing')).toMatchObject({ status: 'gone' });
    expect(await prisma.knowledgeFact.count({ where: { pageId: (await page(source.id, '/pricing')).id, status: { in: ['active', 'needs_review'] } } })).toBe(0);
    expect(await chunkTexts(source.id, '/services')).toContain('check-ups'); // everything else is untouched
    const scan = (await prisma.knowledgeScan.findMany({ where: { sourceId: source.id }, orderBy: { startedAt: 'desc' } }))[0]; expect(scan.removed).toBeGreaterThanOrEqual(1);
  });
  it('a one-off 404 does not cost the page its knowledge', async () => {
    const { source } = await fresh(); await rescan(source.id, site({ [`${H}/pricing`]: { status: 404 } })); await rescan(source.id, site());
    expect(await chunkTexts(source.id, '/pricing')).toContain('£250'); expect(await page(source.id, '/pricing')).toMatchObject({ status: 'ok', failCount: 0 });
  });
  it('an owner-edited fact survives its page being deleted', async () => {
    const { source } = await fresh(); const ph = await prisma.knowledgeFact.findFirstOrThrow({ where: { sourceId: source.id, type: 'phone' } });
    await prisma.knowledgeFact.update({ where: { id: ph.id }, data: { status: 'edited' } });
    const gone = site({ [`${H}/`]: { status: 404 }, [`${H}/contact`]: { status: 404 } });
    await rescan(source.id, gone); await rescan(source.id, gone);
    expect((await prisma.knowledgeFact.findUnique({ where: { id: ph.id } }))?.status).toBe('edited');
  });
});

describe('failed pages', () => {
  it('scheduled scans give up on a page that failed five scans in a row; a manual retry tries it again', async () => {
    const { source } = await fresh(); await prisma.knowledgePage.updateMany({ where: { sourceId: source.id, url: { endsWith: '/contact' } }, data: { status: 'failed', failCount: 5, error: 'The site answered 500.' } });
    const r1 = await rescan(source.id, site()); expect(r1.w.requests.some((q) => q.url.endsWith('/contact'))).toBe(false); expect((await page(source.id, '/contact')).status).toBe('failed');
    await clearCooldown(source.id); await requestRescan(scopeA(), source.id, { retryFailed: true });
    const r2 = await tick(site()); expect(r2.w.requests.some((q) => q.url.endsWith('/contact'))).toBe(true); expect(await page(source.id, '/contact')).toMatchObject({ status: 'ok', failCount: 0 });
  });
  it('a crash in the middle of a scan is retried with a delay, then the scan is closed as failed and nothing is lost', async () => {
    const { source } = await fresh(); const before = await prisma.knowledgeChunk.count({ where: { sourceId: source.id } });
    const boom = { get llm(): LlmDeps | null { throw new Error('boom'); } } as unknown as { llm: LlmDeps | null };
    await makeDue(source.id);
    for (let i = 1; i <= 3; i++) {
      const d = deps(site()); const r = await runTick({ deps: { http: d.w.deps, process: boom }, budgetMs: 50_000 }); expect(r.errors).toEqual(['boom']);
      const job = await prisma.knowledgeJob.findFirstOrThrow({ where: { sourceId: source.id }, orderBy: { createdAt: 'desc' } });
      if (i < 3) { expect(job.status).toBe('queued'); expect(job.runAfter.getTime()).toBeGreaterThan(Date.now()); await prisma.knowledgeJob.update({ where: { id: job.id }, data: { runAfter: new Date(Date.now() - 1000) } }); }
      else { expect(job.status).toBe('failed'); }
    }
    expect(await prisma.knowledgeChunk.count({ where: { sourceId: source.id } })).toBe(before);
    expect((await src(source.id)).status).toBe('ready'); expect((await prisma.knowledgeScan.findMany({ where: { sourceId: source.id }, orderBy: { startedAt: 'desc' } }))[0].status).toBe('failed');
  });
});

describe('managing a source', () => {
  it('excluding a page removes what it taught and keeps it out; including it brings it back', async () => {
    const { source } = await fresh(); const pg = await page(source.id, '/pricing');
    await setPageExcluded(scopeA(), source.id, pg.id, true);
    expect(await chunkTexts(source.id, '/pricing')).toBe(''); expect(await page(source.id, '/pricing')).toMatchObject({ status: 'excluded', excluded: true });
    const r = await rescan(source.id, site()); expect(r.w.requests.some((q) => q.url.endsWith('/pricing'))).toBe(false);
    await setPageExcluded(scopeA(), source.id, pg.id, false); await rescan(source.id, site());
    expect(await chunkTexts(source.id, '/pricing')).toContain('£250');
  });
  it('an exclusion pattern purges matching pages now and again restores them when removed', async () => {
    const { source } = await fresh();
    await updateWebsiteConfig(scopeA(), source.id, { exclude: ['/pric*'] });
    expect(await chunkTexts(source.id, '/pricing')).toBe(''); expect((await page(source.id, '/pricing')).status).toBe('excluded');
    const r = await rescan(source.id, site()); expect(r.w.requests.some((q) => q.url.endsWith('/pricing'))).toBe(false);
    await updateWebsiteConfig(scopeA(), source.id, { exclude: [] }); await rescan(source.id, site());
    expect(await chunkTexts(source.id, '/pricing')).toContain('£250');
  });
  it('settings are clamped to safe values', async () => {
    const { source } = await fresh();
    expect(await updateWebsiteConfig(scopeA(), source.id, { maxPages: 99999, scanEveryHours: 1, exclude: new Array(80).fill('/x') })).toMatchObject({ maxPages: 150, scanEveryHours: 6 });
    expect((await src(source.id)).config).toMatchObject({ maxPages: 150, scanEveryHours: 6 });
  });
  it('removing a website removes what it taught, but never knowledge the owner wrote or uploaded', async () => {
    const { source } = await fresh();
    const man = await prisma.knowledgeSource.create({ data: { userId: UA, orgId: orgA, kind: 'text', name: 'Our rules', status: 'ready' } });
    await prisma.knowledgeChunk.create({ data: { sourceId: man.id, userId: UA, orgId: orgA, idx: 0, text: 'Cancellations need 24 hours notice.' } });
    await prisma.knowledgeFact.create({ data: { sourceId: man.id, orgId: orgA, type: 'phone', value: { text: '020 1111 2222' }, evidence: 'x', origin: 'manual', conflictKey: 'phone' } });
    await rescan(source.id, site()); await reconcileFacts(source);
    expect(await prisma.knowledgeChunk.count({ where: { sourceId: man.id } })).toBe(1); expect(await prisma.knowledgeFact.count({ where: { sourceId: man.id, origin: 'manual' } })).toBe(1);
    await removeWebsite(scopeA(), source.id);
    expect(await prisma.knowledgeChunk.count({ where: { sourceId: source.id } })).toBe(0); expect(await prisma.knowledgePage.count({ where: { sourceId: source.id } })).toBe(0);
    expect(await prisma.knowledgeChunk.count({ where: { sourceId: man.id } })).toBe(1); expect(await prisma.knowledgeFact.count({ where: { sourceId: man.id } })).toBe(1);
  });
  it('shows progress, page lists and history', async () => {
    const { source } = await fresh(); const o = await sourceOverview(scopeA('viewer'), source.id);
    expect(o).toMatchObject({ scanning: false, pages: { ok: 4 }, source: { status: 'ready' } }); expect(o.scans).toHaveLength(1);
    expect((await listPages(scopeA('viewer'), source.id)).map((p) => p.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
  });
  it('the old whole-site refresh refuses to touch a discovered website', async () => {
    const { source } = await fresh(); await expect(refreshWebsite(UA, source.id)).rejects.toThrow(/read automatically/);
    expect(await prisma.knowledgeChunk.count({ where: { sourceId: source.id } })).toBeGreaterThan(0);
  });
});

describe('permissions and isolation', () => {
  it('roles decide who can read, rescan and manage', async () => {
    const { source } = await fresh(); await clearCooldown(source.id);
    expect((await sourceOverview(scopeA('viewer'), source.id)).source.id).toBe(source.id);
    await expect(requestRescan(scopeA('viewer'), source.id)).rejects.toMatchObject({ status: 403 });
    await expect(requestRescan(scopeA('agent'), source.id)).rejects.toMatchObject({ status: 403 });
    expect((await requestRescan(scopeA('manager'), source.id)).queued).toBe(true);
    for (const role of ['viewer', 'agent', 'manager']) {
      await expect(updateWebsiteConfig(scopeA(role), source.id, { maxPages: 5 })).rejects.toMatchObject({ status: 403 });
      await expect(removeWebsite(scopeA(role), source.id)).rejects.toMatchObject({ status: 403 });
      await expect(createWebsiteSource(scopeA(role), 'another-site.com')).rejects.toMatchObject({ status: 403 });
    }
    await updateWebsiteConfig(scopeA('admin'), source.id, { maxPages: 5 });
  });
  it('another organization gets "not found" for everything, whatever its role', async () => {
    const { source } = await fresh(); const pg = await page(source.id, '/pricing');
    const b = scopeB('owner');
    await expect(sourceOverview(b, source.id)).rejects.toMatchObject({ status: 404 }); await expect(listPages(b, source.id)).rejects.toMatchObject({ status: 404 });
    await expect(requestRescan(b, source.id)).rejects.toMatchObject({ status: 404 }); await expect(removeWebsite(b, source.id)).rejects.toMatchObject({ status: 404 });
    await expect(updateWebsiteConfig(b, source.id, { maxPages: 3 })).rejects.toMatchObject({ status: 404 }); await expect(setPageExcluded(b, source.id, pg.id, true)).rejects.toMatchObject({ status: 404 });
    expect(await chunkTexts(source.id, '/pricing')).toContain('£250');
  });
  it('a page id from another source cannot be excluded through your own source', async () => {
    const a = await fresh(); const bSrc = (await createWebsiteSource(scopeB(), 'other-practice.com')).source;
    await tick({ 'https://other-practice.com/': html('Other', lorem) });
    const theirs = await prisma.knowledgePage.findFirstOrThrow({ where: { sourceId: bSrc.id } });
    await expect(setPageExcluded(scopeA(), a.source.id, theirs.id, true)).rejects.toMatchObject({ status: 404 });
    expect((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: theirs.id } })).excluded).toBe(false);
  });
  it('a job that names the wrong organization is refused, not run', async () => {
    const { source } = await createWebsiteSource(scopeA(), 'acme-dental.com');
    await prisma.knowledgeJob.updateMany({ where: { sourceId: source.id }, data: { orgId: orgB } });
    const r = await tick(site()); expect(r.ran.map((x) => x.state)).toEqual(['failed']);
    expect(await prisma.knowledgePage.count({ where: { sourceId: source.id } })).toBe(0);
  });
  it('due scans skip suspended users and suspended or closed organizations, and run for the rest', async () => {
    const a = (await createWebsiteSource(scopeA(), 'acme-dental.com')).source; const b = (await createWebsiteSource(scopeB(), 'other-practice.com')).source;
    await prisma.knowledgeJob.deleteMany({}); await prisma.knowledgeSource.updateMany({ data: { nextScanAt: new Date(Date.now() - 1000) } });
    await prisma.organization.update({ where: { id: orgB }, data: { status: 'suspended' } });
    expect(await enqueueDueScans(new Date())).toBe(1); expect((await prisma.knowledgeJob.findFirstOrThrow()).sourceId).toBe(a.id);
    await prisma.knowledgeJob.deleteMany({}); await prisma.organization.update({ where: { id: orgB }, data: { status: 'active' } }); await prisma.user.update({ where: { id: UA }, data: { isSuspended: true } });
    expect(await enqueueDueScans(new Date())).toBe(1); expect((await prisma.knowledgeJob.findFirstOrThrow()).sourceId).toBe(b.id);
    await prisma.user.update({ where: { id: UA }, data: { isSuspended: false } });
  });
  it('two organizations scanning at once keep their knowledge apart', async () => {
    const a = (await createWebsiteSource(scopeA(), 'acme-dental.com')).source; const b = (await createWebsiteSource(scopeB(), 'other-practice.com')).source;
    await tick({ ...site(), 'https://other-practice.com/': html('Other Practice', 'Other Practice is a veterinary clinic caring for cats, dogs and rabbits in the north of the city.') });
    expect(await chunkTexts(a.id)).not.toMatch(/veterinary/); expect(await chunkTexts(b.id)).not.toMatch(/Dental|check-up/);
    expect(await prisma.knowledgeChunk.count({ where: { sourceId: a.id, orgId: orgB } })).toBe(0); expect(await prisma.knowledgeFact.count({ where: { orgId: orgA, sourceId: b.id } })).toBe(0);
  });
});
