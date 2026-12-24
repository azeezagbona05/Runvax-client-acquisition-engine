// Fetches RUNVAX's own public pages for the health check. Only addresses from our own sitemap are fetched.
import sitemap from '@/app/sitemap';
import { SITE_URL } from '@/lib/seo';
import { auditHtml, type PageAudit } from './auditShared';

export function siteUrls(): string[] {
  return Array.from(new Set(sitemap().map((e) => e.url)));
}

async function fetchOne(url: string): Promise<PageAudit> {
  const started = Date.now();
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'RunvaxSiteAudit/1.0' }, signal: AbortSignal.timeout(15_000), cache: 'no-store' });
    const html = res.headers.get('content-type')?.includes('text/html') ? (await res.text()).slice(0, 1_500_000) : '';
    return auditHtml({ url, status: res.status, finalUrl: res.url || url, ms: Date.now() - started, html, origin: new URL(url).origin });
  } catch (e) {
    return { url, status: 0, finalUrl: url, redirected: false, ms: Date.now() - started, title: '', description: '', h1Count: 0, canonical: '', noindex: false, words: 0, imagesMissingAlt: 0, hasJsonLd: false, hasOgImage: false, internalLinks: 0, fetchError: e instanceof Error ? e.message : 'Failed', issues: [{ code: 'unreachable', severity: 'error', message: 'The page could not be fetched.' }] };
  }
}

/** Audits a slice of the site, a few pages at a time. */
export async function crawlBatch(offset: number, limit: number) {
  const urls = siteUrls();
  const slice = urls.slice(offset, offset + limit);
  const pages: PageAudit[] = [];
  for (let i = 0; i < slice.length; i += 5) pages.push(...await Promise.all(slice.slice(i, i + 5).map(fetchOne)));
  return { total: urls.length, offset, pages, origin: SITE_URL };
}

/** robots.txt and the sitemap: the two files crawlers read first. */
export async function siteFiles() {
  const get = async (path: string) => {
    try { const r = await fetch(`${SITE_URL}${path}`, { signal: AbortSignal.timeout(10_000), cache: 'no-store' }); return { status: r.status, text: r.ok ? (await r.text()).slice(0, 200_000) : '' }; }
    catch { return { status: 0, text: '' }; }
  };
  const [robots, map] = await Promise.all([get('/robots.txt'), get('/sitemap.xml')]);
  return {
    robots: { status: robots.status, mentionsSitemap: /^\s*sitemap:/im.test(robots.text), blocksEverything: /^\s*disallow:\s*\/\s*$/im.test(robots.text) && /user-agent:\s*\*/i.test(robots.text) },
    sitemap: { status: map.status, urls: (map.text.match(/<loc>/g) ?? []).length },
  };
}

export interface PageSpeed { url: string; strategy: 'mobile'; performance: number | null; seo: number | null; accessibility: number | null; lcp: string | null; cls: string | null; tbt: string | null }

/** Google PageSpeed Insights for one of our own pages. A key (PAGESPEED_API_KEY) raises the free quota but is optional. */
export async function pageSpeed(url: string): Promise<PageSpeed> {
  const key = process.env.PAGESPEED_API_KEY ? `&key=${encodeURIComponent(process.env.PAGESPEED_API_KEY)}` : '';
  const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}&strategy=mobile&category=performance&category=seo&category=accessibility${key}`, { signal: AbortSignal.timeout(55_000) });
  if (res.status === 429) throw new Error('PageSpeed quota reached. Try again later, or set PAGESPEED_API_KEY.');
  if (!res.ok) throw new Error(`PageSpeed answered ${res.status}.`);
  const j = await res.json() as { lighthouseResult?: { categories?: Record<string, { score?: number | null }>; audits?: Record<string, { displayValue?: string }> } };
  const c = j.lighthouseResult?.categories ?? {}; const a = j.lighthouseResult?.audits ?? {};
  const pct = (k: string) => (typeof c[k]?.score === 'number' ? Math.round((c[k].score as number) * 100) : null);
  return { url, strategy: 'mobile', performance: pct('performance'), seo: pct('seo'), accessibility: pct('accessibility'), lcp: a['largest-contentful-paint']?.displayValue ?? null, cls: a['cumulative-layout-shift']?.displayValue ?? null, tbt: a['total-blocking-time']?.displayValue ?? null };
}
