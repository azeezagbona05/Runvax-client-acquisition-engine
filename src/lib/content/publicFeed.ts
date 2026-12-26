import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';
import { promoteDue } from './schedule';
import { resolveSiteId } from './siteId';

/** Every visitor of a website shares its ID, so the limit is higher than for a private key; the CDN absorbs most reads. */
export const PUBLIC_RATE_PER_MINUTE = 600;
const CORS = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' };
const err = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } });
export const publicNotFound = () => err(404, 'not_found', 'No published article was found.');

/** A read-only feed any browser may call. Published articles only; the organization comes from the site ID, never from the caller. */
export async function publicFeed(req: NextRequest, siteId: string, run: (orgId: string) => Promise<unknown | NextResponse>): Promise<NextResponse> {
  const t0 = Date.now();
  const site = await resolveSiteId(siteId);
  if (!site) {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
    return rateLimit(`feed-fail:${ip}`, { maxRequests: 60, windowMs: 60_000 }).ok ? err(404, 'unknown_site', 'This site ID is not active.') : err(429, 'rate_limited', 'Too many failed requests.');
  }
  const used = await prisma.contentApiRequestLog.count({ where: { keyId: site.keyId, at: { gte: new Date(Date.now() - 60_000) } } });
  if (used >= PUBLIC_RATE_PER_MINUTE) return err(429, 'rate_limited', 'Too many requests. Try again shortly.');
  const log = (status: number) => prisma.contentApiRequestLog.create({ data: { orgId: site.orgId, keyId: site.keyId, method: 'GET', path: new URL(req.url).pathname.replace(siteId, 'site').slice(0, 200), status, ms: Date.now() - t0 } }).catch(() => undefined);
  try {
    await promoteDue({ orgId: site.orgId, limit: 20 }).catch(() => undefined);
    const out = await run(site.orgId);
    if (out instanceof NextResponse) { await log(out.status); return out; }
    await log(200);
    return NextResponse.json(out, { headers: { ...CORS, 'Cache-Control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=300' } });
  } catch (e) {
    console.error('[public-feed] failed:', e instanceof Error ? e.message.slice(0, 200) : 'error');
    await log(500); return err(500, 'server_error', 'Something went wrong. Try again shortly.');
  }
}
