import crypto from 'node:crypto';
import { canonicalize, pageKey } from '@/lib/knowledge/discovery/urls';
import { tokenSet } from '@/lib/content/similar';
import type { PageFacts } from './parse';

/**
 * Turns what was read from a website into a prioritised list of problems with a plain-English fix. Pure: the same pages always give the
 * same issues, so it is testable with fixtures and costs nothing. It only reports what it saw. It does not guess at rankings, traffic or
 * backlinks, and it says so (`CANNOT_SEE`) wherever the result is shown.
 */
export interface AuditPage { url: string; status: 'queued' | 'ok' | 'failed' | 'blocked'; httpStatus: number | null; inSitemap: boolean; facts: PageFacts | null }
export interface SiteFacts {
  siteUrl: string; finalSiteUrl: string | null;
  robots: { found: boolean; blocksAll: boolean; sitemaps: string[]; note?: string };
  sitemap: { found: boolean; urls: number };
  /** Status of link targets that were not crawled as pages (null = no answer). */
  linkChecks: Record<string, { status: number | null; external: boolean }>;
}
export type Severity = 'high' | 'medium' | 'low';
export interface Issue { code: string; severity: Severity; url: string | null; detail: string; fix: string; key?: string }
export interface Opportunity { from: string; to: string; reason: string }
export interface Analysis { issues: Issue[]; score: number; stats: { pages: number; indexable: number; withIssues: number; inboundLinks: Record<string, number> }; linkOpportunities: Opportunity[] }

export const CANNOT_SEE = [
  'Rankings, search traffic and backlinks are not measured by this check. Connect Search Console to see real search data.',
  'Pages built entirely by JavaScript in the browser may look empty here, because the page is read as the server sends it.',
  'Only public pages were read, up to the page limit. Pages behind logins or blocked by robots.txt are not included.',
];

const fp = (code: string, url: string | null, key = '') => crypto.createHash('sha1').update(`${code}|${url ?? ''}|${key}`).digest('hex');
export const fingerprint = (i: Pick<Issue, 'code' | 'url' | 'key'>) => fp(i.code, i.url, i.key);
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
const path = (u: string) => { try { return new URL(u).pathname || '/'; } catch { return u; } };
const isHome = (u: string) => path(u) === '/';
const short = (u: string) => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + (x.pathname === '/' ? '' : x.pathname)).slice(0, 80); } catch { return u.slice(0, 80); } };
const brokenStatus = (s: number | null) => s === null || s === 404 || s === 410 || s >= 500;

const SEV_WEIGHT: Record<Severity, number> = { high: 14, medium: 8, low: 3 };

export function analyze(pages: AuditPage[], site: SiteFacts): Analysis {
  const issues: Issue[] = []; const add = (i: Issue) => issues.push({ ...i, detail: i.detail.slice(0, 480), fix: i.fix.slice(0, 480) });
  const ok = pages.filter((p) => p.status === 'ok' && p.facts); const indexable = ok.filter((p) => !p.facts!.noindex);
  const siteHost = host(site.siteUrl);

  // Whole-site basics
  if ((site.finalSiteUrl ?? site.siteUrl).startsWith('http://')) add({ code: 'not_https', severity: 'high', url: site.finalSiteUrl ?? site.siteUrl, detail: 'The website is served over plain http.', fix: 'Install an SSL certificate and redirect every http address to https. Browsers warn visitors and search engines prefer secure sites.' });
  if (site.robots.blocksAll) add({ code: 'robots_blocks_all', severity: 'high', url: null, detail: 'robots.txt tells search engines not to crawl the site.', fix: 'Remove the "Disallow: /" rule for everyone unless the site is meant to be hidden.' });
  else if (!site.robots.found) add({ code: 'robots_missing', severity: 'low', url: null, detail: 'There is no robots.txt file.', fix: 'Add a simple robots.txt that allows crawling and points to your sitemap.' });
  if (!site.sitemap.found) add({ code: 'sitemap_missing', severity: 'medium', url: null, detail: 'No sitemap was found.', fix: 'Create an XML sitemap (most website builders can do this) and list it in robots.txt so search engines find every page.' });
  else if (site.robots.found && !site.robots.sitemaps.length) add({ code: 'sitemap_not_in_robots', severity: 'low', url: null, detail: 'A sitemap exists but robots.txt does not mention it.', fix: 'Add a line "Sitemap: https://your-site/sitemap.xml" to robots.txt.' });

  // Pages that could not be read
  for (const p of pages) if (p.status === 'failed' && p.httpStatus && p.httpStatus >= 400) add({ code: 'page_error', severity: p.inSitemap || p.httpStatus >= 500 ? 'high' : 'medium', url: p.url, detail: `This address answers with an error (${p.httpStatus}).`, fix: p.httpStatus === 404 || p.httpStatus === 410 ? 'Restore the page, or redirect the address to the closest live page, and remove it from the sitemap and any links.' : 'Check why the server fails on this page and fix it.' });

  // Per-page checks
  for (const p of indexable) {
    const f = p.facts!; const u = p.url;
    if (!f.title) add({ code: 'title_missing', severity: 'high', url: u, detail: 'The page has no title.', fix: 'Add a unique <title> of about 50 to 60 characters that says what the page offers and includes its main phrase.' });
    else if (f.title.length > 65) add({ code: 'title_long', severity: 'low', url: u, detail: `The title is ${f.title.length} characters and may be cut off in search results.`, fix: 'Shorten it to about 60 characters, keeping the main phrase near the start.' });
    else if (f.title.length < 20) add({ code: 'title_short', severity: 'low', url: u, detail: `The title is only ${f.title.length} characters.`, fix: 'Use a fuller, descriptive title of about 50 to 60 characters.' });
    if (!f.description) add({ code: 'desc_missing', severity: 'medium', url: u, detail: 'The page has no meta description.', fix: 'Write a description of 120 to 160 characters that makes a searcher want to click. It is often shown under your title in search results.' });
    else if (f.description.length > 170 || f.description.length < 70) add({ code: 'desc_length', severity: 'low', url: u, detail: `The meta description is ${f.description.length} characters (aim for 70 to 160).`, fix: 'Rewrite it to fit 120 to 160 characters.' });
    if (!f.h1.length) add({ code: 'h1_missing', severity: 'medium', url: u, detail: 'The page has no main heading (H1).', fix: 'Add one H1 that states the page topic in plain words.' });
    else if (f.h1.length > 1) add({ code: 'h1_multiple', severity: 'low', url: u, detail: `The page has ${f.h1.length} H1 headings.`, fix: 'Keep one H1 for the page topic and use H2 and H3 for sections.' });
    let prev = 0; for (const h of f.headings) { if (prev && h.level > prev + 1) { add({ code: 'heading_skip', severity: 'low', url: u, detail: `Headings jump from H${prev} to H${h.level} ("${h.text.slice(0, 50)}").`, fix: 'Keep headings in order (H1, then H2, then H3) so the page outline makes sense to readers and search engines.' }); break; } prev = h.level; }
    if (!f.canonical) add({ code: 'canonical_missing', severity: 'low', url: u, detail: 'The page does not declare a canonical address.', fix: 'Add <link rel="canonical"> pointing at the page\'s own preferred address, so duplicate versions are not treated as separate pages.' });
    else if (host(f.canonical) && host(f.canonical) !== siteHost) add({ code: 'canonical_offsite', severity: 'high', url: u, detail: `The canonical address points to another website (${short(f.canonical)}).`, fix: 'Point the canonical at this page\'s own address, unless you intend to hand this page\'s ranking to the other site.' });
    else if (canonicalize(f.canonical) && pageKey(canonicalize(f.canonical)!) !== pageKey(canonicalize(u) ?? new URL(u))) add({ code: 'canonical_other', severity: 'medium', url: u, detail: `The canonical address points to a different page (${short(f.canonical)}), so this page may not be indexed.`, fix: 'If that is not intended, change the canonical to this page\'s own address.' });
    if (f.imagesMissingAlt > 0) add({ code: 'img_alt_missing', severity: f.imagesMissingAlt >= 3 ? 'medium' : 'low', url: u, detail: `${f.imagesMissingAlt} of ${f.images} image${f.images === 1 ? '' : 's'} have no alt text.`, fix: 'Describe each meaningful image in its alt attribute. It helps visitors who cannot see it and gives search engines context.' });
    if (f.words < 150 && !isHome(u)) add({ code: 'thin_content', severity: 'low', url: u, detail: `Only about ${f.words} words of text on the page.`, fix: 'Add useful detail that answers what a visitor came for, or merge the page into a stronger one.' });
    if (!f.viewport) add({ code: 'no_viewport', severity: 'medium', url: u, detail: 'The page has no mobile viewport setting.', fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> so the page displays properly on phones.' });
    if (!f.lang) add({ code: 'no_lang', severity: 'low', url: u, detail: 'The page does not declare its language.', fix: 'Add a lang attribute to the <html> tag, for example lang="en".' });
    if (p.inSitemap === false && site.sitemap.found && site.sitemap.urls >= 3) add({ code: 'not_in_sitemap', severity: 'low', url: u, detail: 'The page is not listed in the sitemap.', fix: 'Add it to the sitemap so search engines find it quickly.' });
  }
  for (const p of ok) if (p.facts!.noindex && p.inSitemap) add({ code: 'noindex_in_sitemap', severity: 'medium', url: p.url, detail: 'The page is in the sitemap but tells search engines not to index it.', fix: 'Remove the noindex tag if the page should appear in search, or remove the page from the sitemap.' });

  // Duplicated titles and descriptions
  for (const [field, code, label] of [['title', 'title_duplicate', 'title'], ['description', 'desc_duplicate', 'meta description']] as const) {
    const groups = new Map<string, AuditPage[]>();
    for (const p of indexable) { const v = (p.facts![field] ?? '').trim().toLowerCase(); if (v.length > 10) groups.set(v, [...(groups.get(v) ?? []), p]); }
    for (const [v, g] of Array.from(groups)) if (g.length > 1) add({ code, severity: 'medium', url: g[0].url, key: v.slice(0, 80), detail: `${g.length} pages share the same ${label}: ${g.slice(0, 3).map((x) => short(x.url)).join(', ')}${g.length > 3 ? ', …' : ''}.`, fix: `Give each page its own ${label} that describes that page specifically.` });
  }

  // Links: who links to whom
  const crawledKeys = new Map(ok.map((p) => [pageKey(canonicalize(p.url) ?? new URL(p.url)), p.url]));
  const inbound = new Map<string, Set<string>>(); const brokenSources = new Map<string, Set<string>>();
  const known = new Map<string, number | null>(); for (const p of pages) if (p.status === 'failed' && p.httpStatus) known.set(p.url, p.httpStatus);
  for (const [u, c] of Object.entries(site.linkChecks)) known.set(u, c.status);
  for (const p of ok) for (const l of p.facts!.links) {
    const t = canonicalize(l.href); if (!t || !l.internal) continue; const k = pageKey(t);
    if (k !== pageKey(canonicalize(p.url) ?? new URL(p.url))) inbound.set(k, (inbound.get(k) ?? new Set()).add(p.url));
    if (known.has(t.href) && brokenStatus(known.get(t.href) ?? null)) brokenSources.set(t.href, (brokenSources.get(t.href) ?? new Set()).add(p.url));
  }
  for (const [t, srcs] of Array.from(brokenSources)) add({ code: 'broken_link_internal', severity: 'high', url: t, detail: `A link to ${short(t)} is broken (${known.get(t) ?? 'no answer'}). It is linked from ${srcs.size} page${srcs.size === 1 ? '' : 's'}, such as ${short(Array.from(srcs)[0])}.`, fix: 'Update the link to the correct address, or restore or redirect the missing page.' });
  const extBroken = new Map<string, Set<string>>();
  for (const p of ok) for (const l of p.facts!.links) if (!l.internal) { const c = site.linkChecks[l.href]; if (c && c.external && (c.status === 404 || c.status === 410)) extBroken.set(l.href, (extBroken.get(l.href) ?? new Set()).add(p.url)); }
  for (const [t, srcs] of Array.from(extBroken)) add({ code: 'broken_link_external', severity: 'low', url: t, detail: `A link to ${short(t)} no longer works (it answers 404). It appears on ${short(Array.from(srcs)[0])}.`, fix: 'Remove the link or point it to a working page.' });
  const inboundCount: Record<string, number> = {};
  for (const p of indexable) {
    const k = pageKey(canonicalize(p.url) ?? new URL(p.url)); const n = inbound.get(k)?.size ?? 0; inboundCount[p.url] = n;
    if (!isHome(p.url) && n === 0) add({ code: 'orphan_page', severity: 'medium', url: p.url, detail: 'No other page on the site links to this page.', fix: 'Link to it from a related page or from your menu. Pages nobody links to are hard for visitors and search engines to find.' });
  }

  // Internal linking opportunities: weakly linked pages that other pages' topics match
  const opportunities: Opportunity[] = [];
  for (const t of indexable.filter((x) => !isHome(x.url) && (inboundCount[x.url] ?? 0) <= 1)) {
    const tt = tokenSet(t.facts!.title || path(t.url)); if (tt.size < 2) continue;
    const cands = indexable.filter((s) => s.url !== t.url && !s.facts!.links.some((l) => canonicalize(l.href) && pageKey(canonicalize(l.href)!) === pageKey(canonicalize(t.url) ?? new URL(t.url))))
      .map((s) => { const st = tokenSet(s.facts!.topic); const shared = Array.from(tt).filter((w) => st.has(w)); return { s, shared }; }).filter((c) => c.shared.length >= 2).sort((a, b) => b.shared.length - a.shared.length).slice(0, 2);
    for (const c of cands) opportunities.push({ from: c.s.url, to: t.url, reason: `Both pages cover "${c.shared.slice(0, 3).join(' ')}". Link from ${short(c.s.url)} to ${short(t.url)}.` });
    if (opportunities.length >= 15) break;
  }

  // Score: each kind of problem costs by severity, more when it is widespread.
  const byCode = new Map<string, { sev: Severity; n: number }>();
  for (const i of issues) { const c = byCode.get(i.code) ?? { sev: i.severity, n: 0 }; c.n++; byCode.set(i.code, c); }
  const denom = Math.max(1, indexable.length);
  const penalty = Array.from(byCode.values()).reduce((s, c) => s + SEV_WEIGHT[c.sev] * Math.min(1, 0.3 + c.n / denom), 0);
  const score = ok.length ? Math.max(0, Math.round(100 - penalty)) : 0;
  return { issues, score, stats: { pages: ok.length, indexable: indexable.length, withIssues: new Set(issues.map((i) => i.url).filter(Boolean)).size, inboundLinks: inboundCount }, linkOpportunities: opportunities.slice(0, 15) };
}
