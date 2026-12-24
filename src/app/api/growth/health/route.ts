import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { crawlBatch, pageSpeed, siteFiles } from '@/lib/growth/siteCrawl';
import { inspectUrl, searchConsoleMissing } from '@/lib/growth/google';
import { SITE_URL } from '@/lib/seo';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET ?offset=0&limit=10  audits that slice of our own sitemap (the page loops until the end)
 * GET ?files=1            robots.txt and sitemap.xml
 * GET ?speed=<path>       PageSpeed Insights for one of our own pages
 * GET ?inspect=<path>     Google's own indexing verdict for one of our own pages
 * Only our own addresses are ever fetched: a path is appended to SITE_URL, never a full URL.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const q = req.nextUrl.searchParams;
  const headers = { 'Cache-Control': 'no-store' };
  const own = (path: string) => (/^\/[A-Za-z0-9\-._~/%]*$/.test(path) && !path.includes('//') ? `${SITE_URL}${path}` : null);

  if (q.get('files') === '1') return NextResponse.json(await siteFiles(), { headers });

  const speed = q.get('speed'); const inspect = q.get('inspect');
  if (speed !== null || inspect !== null) {
    if (!rateLimit(`growth-health:${admin.email}`, { maxRequests: 30, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Too many checks. Wait a minute.' }, { status: 429 });
    const url = own(speed ?? inspect ?? '');
    if (!url) return NextResponse.json({ error: 'Give a path on this site, such as /pricing.' }, { status: 400 });
    try {
      if (speed !== null) return NextResponse.json({ speed: await pageSpeed(url) }, { headers });
      const missing = searchConsoleMissing();
      if (missing.length) return NextResponse.json({ error: `Search Console is not connected (missing ${missing.join(', ')}).` }, { status: 409 });
      return NextResponse.json({ inspection: await inspectUrl(url) }, { headers });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'The check failed.' }, { status: 502 });
    }
  }

  const offset = Math.max(0, Math.floor(Number(q.get('offset')) || 0));
  const limit = Math.min(15, Math.max(1, Math.floor(Number(q.get('limit')) || 10)));
  if (offset === 0 && !rateLimit(`growth-crawl:${admin.email}`, { maxRequests: 5, windowMs: 600_000 }).ok) {
    return NextResponse.json({ error: 'The site was checked several times in the last ten minutes. Wait a little.' }, { status: 429 });
  }
  return NextResponse.json(await crawlBatch(offset, limit), { headers });
}
