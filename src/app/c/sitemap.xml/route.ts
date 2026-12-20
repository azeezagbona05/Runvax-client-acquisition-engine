import { prisma } from '@/lib/prisma';
import { SITE_URL } from '@/lib/seo';
import { studioEnabled } from '@/lib/studio/flag';
import { sanitizePageContent } from '@/lib/studio/page/content';
import { canonicalFor } from '@/lib/studio/page/seo';

export const dynamic = 'force-dynamic';

/** Only published pages whose business asked to be indexed, and whose canonical address is the page itself. */
export async function GET() {
  const pages = studioEnabled() ? await prisma.campaignPage.findMany({ where: { status: 'published', org: { status: 'active' } }, orderBy: { publishedAt: 'desc' }, take: 50_000, select: { slug: true, publishedContent: true, publishedAt: true } }) : [];
  const urls = pages.flatMap((p) => {
    const c = sanitizePageContent(p.publishedContent); const url = `${SITE_URL}/c/${p.slug}`;
    return c.seo.indexable && canonicalFor(c, url) === url ? [`<url><loc>${url}</loc>${p.publishedAt ? `<lastmod>${p.publishedAt.toISOString()}</lastmod>` : ''}</url>`] : [];
  });
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=300' } });
}
