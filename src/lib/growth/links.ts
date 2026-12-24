// Backlink & Authority. No link-index provider is connected, so there are no authority scores or full backlink lists.
// What is real: the sites that already send visitors, and a register of links whose pages are checked on request.
import { prisma } from '@/lib/prisma';
import { safeFetch } from '@/lib/safeFetch';
import { SITE_URL } from '@/lib/seo';
import { windows } from './metrics';

export const LINK_KINDS = ['guest_post', 'directory', 'partner', 'mention', 'other'] as const;
export const LINK_STATUSES = ['idea', 'pitched', 'live', 'lost', 'rejected'] as const;

export const ownHost = (site = SITE_URL) => new URL(site).hostname.replace(/^www\./, '');

/** Does this page's HTML contain a link to our site? Also reports whether it is marked nofollow or sponsored. */
export function pageLinksTo(html: string, host: string): { found: boolean; follow: boolean } {
  let found = false; let follow = false;
  for (const a of html.match(/<a\b[^>]*>/gi) ?? []) {
    const href = a.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || !/^(https?:)?\/\//i.test(href)) continue;
    let h: string;
    try { h = new URL(href, 'https://x.invalid').hostname.replace(/^www\./, '').toLowerCase(); } catch { continue; }
    if (h !== host && !h.endsWith(`.${host}`)) continue;
    found = true;
    if (!/rel\s*=\s*["'][^"']*\b(nofollow|sponsored|ugc)\b/i.test(a)) follow = true;
  }
  return { found, follow };
}

export async function verifyLink(url: string): Promise<{ found: boolean; follow: boolean; status: number }> {
  const res = await safeFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RunvaxLinkCheck/1.0)' }, signal: AbortSignal.timeout(15_000) });
  const html = res.ok ? (await res.text()).slice(0, 2_000_000) : '';
  return { ...pageLinksTo(html, ownHost()), status: res.status };
}

/** Websites that sent visitors (not search engines, assistants or social networks), from our own counts. */
export async function referringSites(days: number, now = new Date()) {
  const { from, to } = windows(days, now);
  const rows = await prisma.$queryRaw<Array<{ host: string; visitors: bigint; landings: string }>>`
    SELECT referrerHost AS host, COUNT(DISTINCT day, visitor) AS visitors, SUBSTRING_INDEX(GROUP_CONCAT(DISTINCT path ORDER BY path SEPARATOR ' '), ' ', 3) AS landings
    FROM GrowthVisit WHERE createdAt >= ${from} AND createdAt < ${to} AND channel = 'referral' AND referrerHost IS NOT NULL AND isEntry = true
    GROUP BY referrerHost ORDER BY visitors DESC LIMIT 50`;
  return rows.map((r) => ({ host: r.host, visitors: Number(r.visitors), landings: String(r.landings ?? '').split(' ').filter(Boolean) }));
}
