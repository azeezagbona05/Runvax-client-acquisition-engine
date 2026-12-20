import { sameSite } from '@/lib/acquisition/web/url';
import { canonicalize, isReadablePage } from './urls';
import { politeFetch, SITEMAP_MAX_BYTES, TEXT_TYPES, type FetchOptions } from './http';

/**
 * Sitemap and sitemap-index reading. The XML is read with plain pattern matching, never an XML engine, so entity expansion and external
 * entities (XXE) cannot happen. Only locations on the same site are kept. Compressed sitemaps (.gz) are noted and skipped in this version.
 */
export const SITEMAP_LIMITS = { files: 15, depth: 2, urls: 2000 } as const;
export interface SitemapEntry { url: string; lastmod: Date | null }
export interface ParsedSitemap { kind: 'index' | 'urlset' | 'unknown'; entries: SitemapEntry[] }

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();

export function parseSitemap(xml: string): ParsedSitemap {
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  const block = isIndex ? /<sitemap\b[^>]*>([\s\S]*?)<\/sitemap>/gi : /<url\b[^>]*>([\s\S]*?)<\/url>/gi;
  const entries: SitemapEntry[] = [];
  for (const m of Array.from(xml.matchAll(block))) {
    const loc = m[1].match(/<loc\b[^>]*>([\s\S]*?)<\/loc>/i)?.[1]; if (!loc) continue;
    const lm = m[1].match(/<lastmod\b[^>]*>([\s\S]*?)<\/lastmod>/i)?.[1];
    const d = lm ? new Date(decode(lm)) : null;
    entries.push({ url: decode(loc), lastmod: d && Number.isFinite(d.getTime()) ? d : null });
    if (entries.length >= SITEMAP_LIMITS.urls) break;
  }
  return { kind: isIndex ? 'index' : /<urlset[\s>]/i.test(xml) ? 'urlset' : 'unknown', entries };
}

/** Walks the given sitemap URLs (and the sitemaps they list), returning readable same-site pages and plain-language notes. */
export async function collectSitemapUrls(seeds: string[], o: Omit<FetchOptions, 'types' | 'maxBytes'>): Promise<{ entries: SitemapEntry[]; notes: string[] }> {
  const notes: string[] = []; const seen = new Set<string>(); const out = new Map<string, SitemapEntry>();
  let files = 0; let queue: Array<{ url: string; depth: number }> = seeds.map((url) => ({ url, depth: 0 }));
  while (queue.length && files < SITEMAP_LIMITS.files) {
    const { url, depth } = queue.shift()!;
    const cu = canonicalize(url); if (!cu || seen.has(cu.href)) continue; seen.add(cu.href);
    if (/\.gz$/i.test(cu.pathname)) { notes.push('A compressed sitemap was skipped.'); continue; }
    files++;
    const r = await politeFetch(cu, { ...o, types: TEXT_TYPES, maxBytes: SITEMAP_MAX_BYTES });
    if (r.kind !== 'ok' || !r.body) continue; // a missing sitemap is normal: discovery falls back to links
    const p = parseSitemap(r.body);
    if (p.kind === 'index') { if (depth < SITEMAP_LIMITS.depth) for (const e of p.entries) queue.push({ url: e.url, depth: depth + 1 }); continue; }
    for (const e of p.entries) {
      const u = canonicalize(e.url); if (!u || !sameSite(u, o.site) || !isReadablePage(u)) continue;
      if (!out.has(u.href)) out.set(u.href, { url: u.href, lastmod: e.lastmod });
    }
  }
  if (out.size >= SITEMAP_LIMITS.urls) notes.push(`The sitemap lists more than ${SITEMAP_LIMITS.urls} pages; only the first ${SITEMAP_LIMITS.urls} were considered.`);
  return { entries: Array.from(out.values()), notes };
}
