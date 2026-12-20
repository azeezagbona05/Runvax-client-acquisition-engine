import { normalizeSiteUrl, UnsupportedUrlError } from '@/lib/acquisition/web/url';
import { canonicalize, facetOfUrl, isExcluded, isReadablePage, pageKey, urlHash, sameRegistrable, type Facet } from './urls';
import { HTML_TYPES, LIVE_HTTP, pacer, politeFetch, type FetchKind, type FetchResult, type HttpDeps } from './http';
import { loadRobots, robotsAllows, type SiteRobots } from './robots';
import { collectSitemapUrls } from './sitemap';

/**
 * Finds the pages of a public website worth learning from, and reads them. No database here: the store and the scan job use this.
 * Sources of URLs, in order: the homepage, sitemaps (robots.txt `Sitemap:` lines, /sitemap.xml, /sitemap_index.xml), then internal links.
 * Do not assume a sitemap exists. The crawl is safe by construction (see http.ts) and bounded by pages, depth, time and rate.
 */
export const DISCOVERY_LIMITS = { maxPages: 60, hardMaxPages: 150, maxDepth: 3, candidates: 500, budgetMs: 45_000 } as const;
export const BOT_UA = () => `RunvaxKnowledgeBot/1.0 (+${process.env.KNOWLEDGE_CRAWLER_POLICY_URL || 'https://runvax.com'})`;

export interface Candidate { url: string; canonicalUrl: string; urlHash: string; via: 'seed' | 'sitemap' | 'link'; priority: number; facet: Facet; depth: number; lastmod: Date | null }
export type DiscoveryStatus = 'ok' | 'invalid_url' | 'robots_disallowed' | 'unreachable';
export interface Discovery { status: DiscoveryStatus; detail?: string; site: URL | null; robots: SiteRobots | null; candidates: Candidate[]; notes: string[] }

export interface CrawlInput { siteUrl: string; maxPages?: number; exclude?: string[]; deps?: HttpDeps; userAgent?: string; budgetMs?: number }

const toCandidate = (u: URL, via: Candidate['via'], depth: number, lastmod: Date | null = null): Candidate => {
  const f = facetOfUrl(u);
  return { url: u.href, canonicalUrl: u.href, urlHash: urlHash(u), via, priority: f.priority + (via === 'sitemap' ? 2 : 0), facet: f.facet, depth, lastmod };
};

/** Internal links of a page, as candidates one level deeper. Same site only; pages with query strings are skipped (calendars and filters never end). */
export function linkCandidates(html: string, pageUrl: URL, site: URL, depth: number): Candidate[] {
  const out = new Map<string, Candidate>();
  for (const m of Array.from(html.slice(0, 1_500_000).matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi))) {
    const href = (m[1] ?? m[2] ?? '').replace(/&amp;/g, '&').trim();
    if (!href || /^(mailto:|tel:|javascript:|sms:|#)/i.test(href)) continue;
    const u = canonicalize(href, pageUrl);
    if (!u || u.search || !sameRegistrable(u, site) || !isReadablePage(u)) continue;
    const k = pageKey(u); if (!out.has(k)) out.set(k, toCandidate(u, 'link', depth));
  }
  return Array.from(out.values());
}

/** The page's own `rel=canonical`, when it points at the same site. */
export function declaredCanonical(html: string, pageUrl: URL, site: URL): URL | null {
  const tag = html.slice(0, 200_000).match(/<link\b[^>]*\brel\s*=\s*["']?canonical["']?[^>]*>/i)?.[0];
  const href = tag?.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i); if (!href) return null;
  const u = canonicalize(href[1] ?? href[2], pageUrl); return u && sameRegistrable(u, site) ? u : null;
}
/** A page that asks not to be indexed (meta robots, or X-Robots-Tag) is not used as knowledge. */
export const isNoindex = (html: string, headers: Record<string, string | undefined> = {}): boolean =>
  /noindex/i.test(headers['x-robots-tag'] ?? '') || /<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*\bcontent\s*=\s*["'][^"']*noindex/i.test(html.slice(0, 100_000));

export interface OpenSite { status: DiscoveryStatus; detail?: string; site: URL | null; robots: SiteRobots | null; notes: string[]; deps: HttpDeps; pace: () => Promise<void>; userAgent: string }

/** Validates the address and reads robots.txt: everything needed to fetch pages politely, without reading any page yet. */
export async function openSite(input: Pick<CrawlInput, 'siteUrl' | 'deps' | 'userAgent'>): Promise<OpenSite> {
  const deps = input.deps ?? LIVE_HTTP; const userAgent = input.userAgent ?? BOT_UA(); const notes: string[] = [];
  const fail = (status: DiscoveryStatus, detail: string, site: URL | null = null, robots: SiteRobots | null = null): OpenSite => ({ status, detail, site, robots, notes, deps, pace: async () => {}, userAgent });
  let start: URL; try { start = normalizeSiteUrl(input.siteUrl); } catch (e) { return fail('invalid_url', e instanceof UnsupportedUrlError ? 'That is not a public website address.' : 'Enter a website address such as yourcompany.com.'); }
  const canon = canonicalize(start); if (!canon) return fail('invalid_url', 'Enter a website address such as yourcompany.com.');
  let delay = 1000; const pace = pacer(deps, () => delay);
  const robots = await loadRobots(canon, { site: canon, deps, userAgent, pace });
  delay = robots.delayMs;
  if (robots.note) notes.push(robots.note);
  if (robots.rules.status === 'disallow_all') return fail('robots_disallowed', robots.note ?? 'This site asks automated tools not to read it.', canon, robots);
  if (!robotsAllows(robots, canon)) return fail('robots_disallowed', 'This site asks automated tools not to read its pages.', canon, robots);
  return { status: 'ok', site: canon, robots, notes, deps, pace, userAgent };
}

/** robots.txt + sitemaps + the homepage. Returns ranked candidate pages (not yet fetched, except the homepage which is fetched to read its links). */
export async function discoverSite(input: CrawlInput): Promise<Discovery & { home: FetchResult | null; deps: HttpDeps; pace: () => Promise<void>; userAgent: string }> {
  const o = await openSite(input); const { deps, userAgent, pace, notes } = o;
  if (o.status !== 'ok' || !o.site || !o.robots) return { status: o.status, detail: o.detail, site: o.site, robots: o.robots, candidates: [], notes, home: null, deps, pace, userAgent };
  const canon = o.site; const robots = o.robots; const base = { site: canon, deps, userAgent, pace };
  const fail = (status: DiscoveryStatus, detail: string, site: URL | null = null, robots2: SiteRobots | null = null) => ({ status, detail, site, robots: robots2, candidates: [] as Candidate[], notes, home: null, deps, pace, userAgent });

  const home = await politeFetch(canon, { ...base, types: HTML_TYPES });
  if (home.kind !== 'ok' || !home.body) return { ...fail('unreachable', home.kind === 'http_error' ? `The site answered ${home.status}.` : 'The site could not be reached.', canon, robots), home };
  // The homepage may redirect (http→https, apex→www): the site is wherever it settled, still the same registrable domain.
  const settled = canonicalize(home.finalUrl ?? canon) ?? canon;

  const all = new Map<string, Candidate>(); const add = (c: Candidate) => { const k = pageKey(new URL(c.url)); const had = all.get(k); if (!had || c.priority > had.priority) all.set(k, had ? { ...c, lastmod: c.lastmod ?? had.lastmod } : c); };
  add(toCandidate(settled, 'seed', 0));
  const exclude = input.exclude ?? [];
  const seeds = [...robots.sitemaps, new URL('/sitemap.xml', settled).href, new URL('/sitemap_index.xml', settled).href];
  const sm = await collectSitemapUrls(seeds, { ...base, site: settled });
  notes.push(...sm.notes);
  for (const e of sm.entries) { const u = new URL(e.url); add(toCandidate(u, 'sitemap', 1, e.lastmod)); }
  if (isNoindex(home.body, home.headers)) notes.push('The homepage asks not to be indexed.');
  for (const c of linkCandidates(home.body, settled, settled, 1)) add(c);

  const ranked = Array.from(all.values())
    .filter((c) => { const u = new URL(c.url); return c.via === 'seed' || (robotsAllows(robots, u) && !isExcluded(u, exclude)); })
    .sort((a, b) => b.priority - a.priority || a.url.length - b.url.length).slice(0, DISCOVERY_LIMITS.candidates);
  if (!sm.entries.length) notes.push('No sitemap was found, so pages were found by following links.');
  return { status: 'ok', site: settled, robots, candidates: ranked, notes, home, deps, pace, userAgent };
}

export type PageOutcome = 'ok' | 'gone' | 'failed' | 'robots_blocked' | 'duplicate' | 'excluded';
export interface PageRead {
  candidate: Candidate; outcome: PageOutcome; kind: FetchKind; httpStatus: number | null; finalUrl: string | null; canonicalUrl: string;
  html: string | null; error: string | null; etag: string | null; lastModified: string | null; retryAfterMs?: number;
}
const reason = (r: FetchResult): string => ({
  ok: '', not_modified: '', timeout: 'The page took too long to answer.', error: 'The page could not be reached.', blocked: 'The address is not a public website page.',
  too_large: 'The page is too large to read.', not_text: 'The address is not a web page.', offsite_redirect: 'The page redirects to a different website.',
  invalid_redirect: 'The page redirects somewhere that is not allowed.', too_many_redirects: 'The page redirects too many times.',
  http_error: `The site answered ${r.status}.`,
}[r.kind]);

/** Reads one candidate page and classifies the outcome. Never throws. */
export async function readPage(c: Candidate, ctx: { site: URL; robots: SiteRobots; deps: HttpDeps; pace: () => Promise<void>; userAgent: string }, conditional?: { etag?: string | null; lastModified?: string | null }): Promise<PageRead> {
  const u = new URL(c.url);
  const base = { candidate: c, finalUrl: null, canonicalUrl: c.canonicalUrl, html: null, etag: null, lastModified: null } as const;
  if (!robotsAllows(ctx.robots, u)) return { ...base, outcome: 'robots_blocked', kind: 'blocked', httpStatus: null, error: "The site's robots.txt asks tools not to read this page." };
  const r = await politeFetch(u, { ...ctx, types: HTML_TYPES, conditional });
  const common = { ...base, kind: r.kind, httpStatus: r.status, finalUrl: r.finalUrl, etag: r.headers.etag ?? null, lastModified: r.headers['last-modified'] ?? null, retryAfterMs: r.retryAfterMs };
  if (r.kind === 'not_modified') return { ...common, outcome: 'ok', html: null, error: null };
  if (r.kind !== 'ok' || r.body === null) return { ...common, outcome: r.kind === 'http_error' && (r.status === 404 || r.status === 410) ? 'gone' : 'failed', error: reason(r) };
  // The robots rules apply to where the page settled too.
  if (r.finalUrl && !robotsAllows(ctx.robots, new URL(r.finalUrl))) return { ...common, outcome: 'robots_blocked', error: "The site's robots.txt asks tools not to read this page." };
  if (isNoindex(r.body, r.headers)) return { ...common, outcome: 'robots_blocked', error: 'The page asks not to be indexed.' };
  const declared = declaredCanonical(r.body, new URL(r.finalUrl ?? c.url), ctx.site);
  return { ...common, outcome: 'ok', html: r.body, error: null, canonicalUrl: (declared ?? canonicalize(r.finalUrl ?? c.url) ?? u).href };
}

export interface CrawlResult { discovery: Discovery; pages: PageRead[]; stoppedEarly: 'time' | 'pages' | null }

/**
 * Discovery plus a bounded read of the best pages, following links as they are found. Used for a first scan and by tests; the
 * background scanner (a later phase) calls discoverSite and readPage itself so it can spread the work across ticks.
 */
export async function crawlSite(input: CrawlInput): Promise<CrawlResult> {
  const d = await discoverSite(input);
  const discovery: Discovery = { status: d.status, detail: d.detail, site: d.site, robots: d.robots, candidates: d.candidates, notes: d.notes };
  if (d.status !== 'ok' || !d.site || !d.robots) return { discovery, pages: [], stoppedEarly: null };
  const max = Math.min(Math.max(1, input.maxPages ?? DISCOVERY_LIMITS.maxPages), DISCOVERY_LIMITS.hardMaxPages);
  const t0 = d.deps.now(); const budget = input.budgetMs ?? DISCOVERY_LIMITS.budgetMs;
  const ctx = { site: d.site, robots: d.robots, deps: d.deps, pace: d.pace, userAgent: d.userAgent };
  const exclude = input.exclude ?? [];
  const queue = [...d.candidates]; const known = new Set(queue.map((c) => pageKey(new URL(c.url)))); const read = new Set<string>(); const pages: PageRead[] = [];
  let stoppedEarly: CrawlResult['stoppedEarly'] = null;
  while (queue.length) {
    if (pages.filter((p) => p.outcome === 'ok').length >= max) { stoppedEarly = 'pages'; break; }
    if (d.deps.now() - t0 > budget) { stoppedEarly = 'time'; break; }
    queue.sort((a, b) => b.priority - a.priority || a.depth - b.depth);
    const c = queue.shift()!; const key = pageKey(new URL(c.url)); if (read.has(key)) continue; read.add(key);
    const p = c.via === 'seed' && d.home?.kind === 'ok' && d.home.body !== null
      ? ({ candidate: c, outcome: 'ok', kind: 'ok', httpStatus: d.home.status, finalUrl: d.home.finalUrl, canonicalUrl: (declaredCanonical(d.home.body, new URL(d.home.finalUrl ?? c.url), d.site) ?? new URL(d.home.finalUrl ?? c.url)).href, html: d.home.body, error: null, etag: d.home.headers.etag ?? null, lastModified: d.home.headers['last-modified'] ?? null } as PageRead)
      : await readPage(c, ctx);
    // A page that says its canonical address is a page we already read is a duplicate, not new knowledge.
    if (p.outcome === 'ok' && pages.some((q) => q.outcome === 'ok' && pageKey(new URL(q.canonicalUrl)) === pageKey(new URL(p.canonicalUrl)))) { pages.push({ ...p, outcome: 'duplicate', html: null }); continue; }
    pages.push(p);
    if (p.outcome === 'ok' && p.html && c.depth < DISCOVERY_LIMITS.maxDepth) {
      for (const l of linkCandidates(p.html, new URL(p.finalUrl ?? c.url), d.site, c.depth + 1)) {
        const k = pageKey(new URL(l.url)); const u = new URL(l.url);
        if (known.has(k) || known.size >= DISCOVERY_LIMITS.candidates || !robotsAllows(d.robots, u) || isExcluded(u, exclude)) continue;
        known.add(k); queue.push(l); discovery.candidates.push(l);
      }
    }
  }
  return { discovery, pages, stoppedEarly };
}
