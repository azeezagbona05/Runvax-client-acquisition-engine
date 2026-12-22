import type { ContentJob, Prisma, SeoAudit } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { isAllowed, parseRobots, robotsFromStatus } from '@/lib/acquisition/web/robots';
import { normalizeSiteUrl, sameSite } from '@/lib/acquisition/web/url';
import { HTML_TYPES, LIVE_HTTP, TEXT_TYPES, pacer, politeFetch, type FetchOptions, type HttpDeps } from '@/lib/knowledge/discovery/http';
import { collectSitemapUrls } from '@/lib/knowledge/discovery/sitemap';
import { canonicalize, isReadablePage, pageKey, urlHash } from '@/lib/knowledge/discovery/urls';
import { enqueue } from '@/lib/content/jobs';
import { nearDuplicate } from '@/lib/content/similar';
import { analyze, CANNOT_SEE, fingerprint, type AuditPage, type Issue, type SiteFacts } from './analyze';
import { parsePage, type PageFacts } from './parse';

export const SEO_UA = 'RUNVAX-SEO-Audit/1.0 (+https://runvax.com)';
export const SEO_BOT_TOKEN = 'runvaxseobot';
export const DEFAULT_MAX_PAGES = 60;
export const MIN_GAP_MS = 15 * 60_000;
const MAX_INTERNAL_CHECKS = 40, MAX_EXTERNAL_CHECKS = 20;
const SOCIAL = /(^|\.)(facebook|instagram|linkedin|twitter|x|youtube|youtu|tiktok|pinterest|wa|whatsapp|t)\.(com|me|be|co)$/i;
type Summary = { robots?: SiteFacts['robots'] & { delayMs: number }; sitemap?: SiteFacts['sitemap']; finalSiteUrl?: string | null; linkChecks?: SiteFacts['linkChecks']; notes?: string[]; linkOpportunities?: unknown[]; cannotSee?: string[]; counts?: Record<string, number> };
const summaryOf = (a: SeoAudit): Summary => ((a.summary && typeof a.summary === 'object' ? a.summary : {}) as Summary);

/** Starts an audit of the organization's website, or returns the one already running or run in the last 15 minutes. Does no crawling itself. */
export async function startAudit(orgId: string, rawSite: string, trigger: 'manual' | 'scheduled', actorId: string | null = null): Promise<{ audit: SeoAudit; started: boolean } | { error: string }> {
  let site: URL; try { site = normalizeSiteUrl(rawSite); } catch { return { error: 'Add your website address in your Visibility Agent settings first.' }; }
  const recent = await prisma.seoAudit.findFirst({ where: { orgId, OR: [{ status: 'running' }, { startedAt: { gte: new Date(Date.now() - MIN_GAP_MS) } }] }, orderBy: { startedAt: 'desc' } });
  if (recent) return { audit: recent, started: false };
  const audit = await prisma.seoAudit.create({ data: { orgId, siteUrl: site.origin, trigger, maxPages: DEFAULT_MAX_PAGES } });
  await enqueue(orgId, 'seo_audit', audit.id, { auditId: audit.id });
  await auditOrg(prisma, { orgId, actorType: actorId ? 'user' : 'system', actorId, action: 'seo.audit.start', targetType: 'seo_audit', targetId: audit.id });
  return { audit, started: true };
}

const fetchOpts = (site: URL, deps: HttpDeps, pace?: () => Promise<void>): Omit<FetchOptions, 'types'> => ({ site, deps, userAgent: SEO_UA, pace, retries: 1 });

async function discover(a: SeoAudit, deps: HttpDeps): Promise<Prisma.InputJsonValue | null> {
  const site = new URL(a.siteUrl);
  const rb = await politeFetch(new URL('/robots.txt', site), { ...fetchOpts(site, deps), types: TEXT_TYPES, maxBytes: 512 * 1024 });
  const found = rb.kind === 'ok';
  if (!found && !(rb.kind === 'http_error' && (rb.status === 404 || rb.status === 410)) && rb.kind !== 'not_text') return { fail: 'The website did not answer, or its robots.txt could not be read, so nothing was audited. Try again later.' } as never;
  const rules = found ? parseRobots(rb.body ?? '', SEO_BOT_TOKEN) : robotsFromStatus(404, null);
  const sitemaps = found ? Array.from((rb.body ?? '').matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)).map((m) => m[1]).slice(0, 10) : [];
  const delayMs = Math.max(500, found && /^\s*crawl-delay\s*:/im.test(rb.body ?? '') ? rules.crawlDelayMs : 600);
  const home = await politeFetch(site, { ...fetchOpts(site, deps), types: HTML_TYPES });
  const sm = await collectSitemapUrls(sitemaps.length ? sitemaps : [new URL('/sitemap.xml', site).href], fetchOpts(site, deps));
  const blocksAll = found && rules.rules.some((r) => !r.allow && r.pattern === '/') && !isAllowed(rules, '/');
  const seen = new Map<string, { url: string; inSitemap: boolean }>();
  const put = (raw: string, inSitemap: boolean) => { const u = canonicalize(raw); if (!u || !isReadablePage(u) || !sameSite(u, site)) return; const k = pageKey(u); const cur = seen.get(k); if (cur) { cur.inSitemap ||= inSitemap; return; } if (seen.size < a.maxPages) seen.set(k, { url: u.href, inSitemap }); };
  put(home.finalUrl ?? site.href, false);
  for (const e of sm.entries) put(e.url, true);
  for (const p of await prisma.knowledgePage.findMany({ where: { orgId: a.orgId, status: 'ok', excluded: false }, select: { url: true }, take: 100 })) put(p.url, false);
  const rows = Array.from(seen.values()).map((s) => ({ orgId: a.orgId, auditId: a.id, url: s.url, urlHash: urlHash(new URL(s.url)), inSitemap: s.inSitemap }));
  await prisma.seoPage.createMany({ data: rows, skipDuplicates: true });
  const summary: Summary = { robots: { found, blocksAll, sitemaps, note: found ? undefined : 'No robots.txt', delayMs }, sitemap: { found: sm.entries.length > 0, urls: sm.entries.length }, finalSiteUrl: home.finalUrl, notes: sm.notes, cannotSee: CANNOT_SEE };
  await prisma.seoAudit.update({ where: { id: a.id }, data: { stage: 'pages', pagesFound: rows.length, summary: summary as unknown as Prisma.InputJsonValue } });
  return null;
}

async function crawlPages(a: SeoAudit, deps: HttpDeps, deadline: number): Promise<boolean> {
  const site = new URL(a.siteUrl); const sum = summaryOf(a); const delay = sum.robots?.delayMs ?? 600;
  const rules = sum.robots?.found ? parseRobots(await robotsBody(site, deps), SEO_BOT_TOKEN) : robotsFromStatus(404, null);
  const pace = pacer(deps, () => delay);
  while (Date.now() < deadline) {
    const row = await prisma.seoPage.findFirst({ where: { auditId: a.id, status: 'queued' }, orderBy: [{ inSitemap: 'desc' }, { id: 'asc' }] });
    if (!row) return true;
    const u = new URL(row.url);
    if (!isAllowed(rules, `${u.pathname}${u.search}`)) { await prisma.seoPage.update({ where: { id: row.id }, data: { status: 'blocked', error: 'Blocked by robots.txt', fetchedAt: new Date() } }); continue; }
    const r = await politeFetch(u, { ...fetchOpts(site, deps, pace), types: HTML_TYPES });
    if (r.kind === 'ok' && r.body !== null) {
      const facts = parsePage(r.body, r.finalUrl ?? row.url);
      await prisma.seoPage.update({ where: { id: row.id }, data: { status: 'ok', httpStatus: r.status, facts: facts as unknown as Prisma.InputJsonValue, fetchedAt: new Date(), error: null } });
      await queueLinks(a, site, facts);
    } else {
      const msg = r.kind === 'offsite_redirect' ? 'Redirects to another website' : r.kind === 'not_text' ? 'Not a web page' : r.kind === 'too_large' ? 'Page is too large to read' : r.kind === 'http_error' ? `HTTP ${r.status}` : 'No answer';
      await prisma.seoPage.update({ where: { id: row.id }, data: { status: 'failed', httpStatus: r.kind === 'http_error' ? r.status : null, error: msg, fetchedAt: new Date() } });
    }
  }
  return !(await prisma.seoPage.findFirst({ where: { auditId: a.id, status: 'queued' }, select: { id: true } }));
}
async function robotsBody(site: URL, deps: HttpDeps) { const r = await politeFetch(new URL('/robots.txt', site), { ...fetchOpts(site, deps), types: TEXT_TYPES, maxBytes: 512 * 1024 }); return r.kind === 'ok' ? r.body ?? '' : ''; }

async function queueLinks(a: SeoAudit, site: URL, facts: PageFacts) {
  const total = await prisma.seoPage.count({ where: { auditId: a.id } }); let room = a.maxPages - total; if (room <= 0) return;
  const fresh: Array<{ orgId: string; auditId: string; url: string; urlHash: string }> = [];
  for (const l of facts.links) { if (!l.internal || room <= 0) continue; const u = canonicalize(l.href); if (!u || !isReadablePage(u) || !sameSite(u, site)) continue; fresh.push({ orgId: a.orgId, auditId: a.id, url: u.href, urlHash: urlHash(u) }); room--; }
  if (fresh.length) await prisma.seoPage.createMany({ data: fresh, skipDuplicates: true });
}

/** Checks that links which were not crawled as pages still work. Internal first, a few external ones after. Results are kept as it goes. */
async function checkLinks(a: SeoAudit, deps: HttpDeps, deadline: number): Promise<boolean> {
  const site = new URL(a.siteUrl); const sum = summaryOf(a); const checks = { ...(sum.linkChecks ?? {}) };
  const crawled = await prisma.seoPage.findMany({ where: { auditId: a.id }, select: { url: true, status: true, facts: true } });
  const keys = new Set(crawled.map((p) => pageKey(new URL(p.url))));
  const internal = new Set<string>(), external = new Set<string>();
  for (const p of crawled) if (p.status === 'ok') for (const l of ((p.facts as unknown as PageFacts | null)?.links ?? [])) {
    const u = canonicalize(l.href); if (!u) continue;
    if (l.internal) { if (!keys.has(pageKey(u))) internal.add(u.href); } else if (!SOCIAL.test(u.hostname)) external.add(u.href);
  }
  const todo = [...Array.from(internal).slice(0, MAX_INTERNAL_CHECKS).map((u) => ({ u, ext: false })), ...Array.from(external).slice(0, MAX_EXTERNAL_CHECKS).map((u) => ({ u, ext: true }))].filter((t) => !(t.u in checks));
  const pace = pacer(deps, () => 300);
  for (const t of todo) {
    if (Date.now() >= deadline) { await save(a, sum, checks); return false; }
    const url = new URL(t.u);
    const r = await politeFetch(url, { site: t.ext ? url : site, deps, userAgent: SEO_UA, pace, types: /./, retries: 0, maxBytes: 64 * 1024, timeoutMs: 6000 });
    if (r.kind === 'blocked') { checks[t.u] = { status: 200, external: t.ext }; continue; } // not ours to check: private address or odd port
    checks[t.u] = { status: r.kind === 'http_error' ? r.status : r.kind === 'timeout' || r.kind === 'error' ? null : 200, external: t.ext };
  }
  await save(a, sum, checks); return true;
}
const save = (a: SeoAudit, sum: Summary, checks: SiteFacts['linkChecks']) => prisma.seoAudit.update({ where: { id: a.id }, data: { summary: { ...sum, linkChecks: checks } as unknown as Prisma.InputJsonValue } });

/** Two or more of the organization's own articles aiming at the same phrase compete with each other. */
async function cannibalisation(orgId: string): Promise<Issue[]> {
  const posts = await prisma.blogPost.findMany({ where: { orgId, status: { notIn: ['archived', 'failed', 'researching', 'generating'] }, primaryKeyword: { not: null } }, select: { title: true, primaryKeyword: true } });
  const groups: Array<{ kw: string; titles: string[] }> = [];
  for (const p of posts) { const g = groups.find((x) => nearDuplicate(x.kw, p.primaryKeyword!, 0.8)); if (g) g.titles.push(p.title); else groups.push({ kw: p.primaryKeyword!, titles: [p.title] }); }
  return groups.filter((g) => g.titles.length > 1).map((g) => ({ code: 'keyword_cannibalisation', severity: 'medium' as const, url: null, key: g.kw.toLowerCase(), detail: `${g.titles.length} of your articles target "${g.kw}": ${g.titles.slice(0, 3).map((t) => `"${t.slice(0, 50)}"`).join(', ')}.`, fix: 'Keep the strongest article for this phrase and give the others a different angle, or merge them. Articles that chase the same phrase compete with each other.' }));
}

async function finalize(a: SeoAudit): Promise<void> {
  const sum = summaryOf(a);
  const rows = await prisma.seoPage.findMany({ where: { auditId: a.id } });
  const pages: AuditPage[] = rows.map((r) => ({ url: r.url, status: r.status as AuditPage['status'], httpStatus: r.httpStatus, inSitemap: r.inSitemap, facts: (r.facts as unknown as PageFacts | null) ?? null }));
  const res = analyze(pages, { siteUrl: a.siteUrl, finalSiteUrl: sum.finalSiteUrl ?? null, robots: sum.robots ?? { found: false, blocksAll: false, sitemaps: [] }, sitemap: sum.sitemap ?? { found: false, urls: 0 }, linkChecks: sum.linkChecks ?? {} });
  const issues = [...res.issues, ...(await cannibalisation(a.orgId))];
  const now = new Date(); const seen = new Set<string>();
  for (const i of issues) {
    const f = fingerprint(i); seen.add(f);
    const data = { code: i.code, severity: i.severity, url: i.url?.slice(0, 1000) ?? null, detail: i.detail, fix: i.fix, lastSeenAt: now, lastAuditId: a.id };
    const cur = await prisma.seoIssue.findUnique({ where: { orgId_fingerprint: { orgId: a.orgId, fingerprint: f } } });
    if (!cur) await prisma.seoIssue.create({ data: { ...data, orgId: a.orgId, fingerprint: f } });
    else await prisma.seoIssue.update({ where: { id: cur.id }, data: { ...data, ...(cur.status === 'fixed' ? { status: 'open', fixedAt: null } : {}) } });
  }
  // A problem the audit no longer finds is fixed: but only when this audit actually looked where it was (the page was read, or it is a site-wide or link problem).
  const okUrls = new Set(rows.filter((r) => r.status === 'ok').map((r) => r.url));
  const open = await prisma.seoIssue.findMany({ where: { orgId: a.orgId, status: 'open' }, select: { id: true, fingerprint: true, url: true, code: true } });
  const gone = open.filter((o) => !seen.has(o.fingerprint) && (!o.url || okUrls.has(o.url) || o.code.startsWith('broken_link') || o.code === 'page_error')).map((o) => o.id);
  if (gone.length) await prisma.seoIssue.updateMany({ where: { id: { in: gone } }, data: { status: 'fixed', fixedAt: now } });
  const counts = { high: 0, medium: 0, low: 0 } as Record<string, number>; for (const i of issues) counts[i.severity]++;
  const done = { ...sum, linkOpportunities: res.linkOpportunities, counts: { ...counts, fixed: gone.length } };
  await prisma.seoAudit.update({ where: { id: a.id }, data: { status: 'done', stage: 'done', score: res.score, finishedAt: now, pagesChecked: res.stats.pages, pagesFailed: rows.filter((r) => r.status === 'failed').length, summary: done as unknown as Prisma.InputJsonValue } });
  await auditOrg(prisma, { orgId: a.orgId, actorType: 'system', action: 'seo.audit.done', targetType: 'seo_audit', targetId: a.id, meta: { score: res.score, issues: issues.length } });
}

export interface StepResult { done: boolean; note?: string }

/** Runs one slice (about 40 seconds) of an audit. Call again until `done`: all progress is stored, so a crash or timeout loses nothing. */
export async function runAuditStep(job: Pick<ContentJob, 'orgId' | 'payload'>, o: { deps?: HttpDeps; budgetMs?: number } = {}): Promise<StepResult> {
  const deps = o.deps ?? LIVE_HTTP; const deadline = Date.now() + (o.budgetMs ?? 40_000);
  const id = (job.payload as { auditId?: string } | null)?.auditId;
  let a = id ? await prisma.seoAudit.findFirst({ where: { id, orgId: job.orgId } }) : null;
  if (!a || a.status !== 'running') return { done: true, note: 'not_needed' };
  const failAudit = async (msg: string) => { await prisma.seoAudit.update({ where: { id: a!.id }, data: { status: 'failed', stage: 'done', error: msg.slice(0, 290), finishedAt: new Date() } }); return { done: true, note: 'failed' }; };
  if (a.stage === 'discover') {
    const r = await discover(a, deps) as { fail?: string } | null;
    if (r?.fail) return failAudit(r.fail);
    a = await prisma.seoAudit.findUniqueOrThrow({ where: { id: a.id } });
  }
  if (a.stage === 'pages') {
    const finished = await crawlPages(a, deps, deadline);
    const counts = await prisma.seoPage.groupBy({ by: ['status'], where: { auditId: a.id }, _count: { _all: true } });
    const n = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0;
    await prisma.seoAudit.update({ where: { id: a.id }, data: { pagesFound: counts.reduce((s, c) => s + c._count._all, 0), pagesChecked: n('ok'), pagesFailed: n('failed'), ...(finished ? { stage: 'links' } : {}) } });
    if (!finished) return { done: false };
    if (n('ok') === 0) return failAudit('No page of the website could be read. Check that the address is right and the site is online.');
    a = await prisma.seoAudit.findUniqueOrThrow({ where: { id: a.id } });
  }
  if (a.stage === 'links') {
    if (!(await checkLinks(a, deps, deadline))) return { done: false };
    await prisma.seoAudit.update({ where: { id: a.id }, data: { stage: 'finalize' } });
    a = await prisma.seoAudit.findUniqueOrThrow({ where: { id: a.id } });
  }
  if (a.stage === 'finalize') await finalize(a);
  return { done: true };
}
