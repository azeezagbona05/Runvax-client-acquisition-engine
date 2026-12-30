import { sharedRateLimit } from '@/lib/sharedLimit';
import { NextRequest, NextResponse } from 'next/server';
import { getIp } from '@/lib/rateLimiter';
import { studioEnabled } from '@/lib/studio/flag';
import { validSlug } from '@/lib/studio/page/content';
import { MAX_BODY, captureLead } from '@/lib/studio/page/capture';
import { visitorHash } from '@/lib/studio/tracking/record';
import { isBot } from '@/lib/growth/sources';

export const dynamic = 'force-dynamic';
const json = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * PUBLIC: a landing-page visitor sends an enquiry. Guards: feature flag, same-origin only, small body, rate limits per visitor and per page, then every
 * field is re-validated against the published page's own form (see captureLead). The organization is found from the page address, never from the request.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  if (!studioEnabled()) return json(404, { ok: false, error: 'Not found' });
  const { slug } = await params;
  if (!validSlug(slug)) return json(404, { ok: false, error: 'Not found' });
  const origin = req.headers.get('origin'); const host = req.headers.get('host') ?? '';
  try { if (!origin || new URL(origin).host !== host) return json(403, { ok: false, error: 'Not allowed.' }); } catch { return json(403, { ok: false, error: 'Not allowed.' }); }
  const ip = getIp(req);
  if (!(await sharedRateLimit(`lead:${ip}`, { maxRequests: 6, windowMs: 60_000 })).ok || !(await sharedRateLimit(`lead-page:${slug}`, { maxRequests: 120, windowMs: 60_000 })).ok) return json(429, { ok: false, error: 'Too many attempts. Please wait a minute and try again.' });
  const text = await req.text().catch(() => '');
  if (text.length > MAX_BODY) return json(413, { ok: false, error: 'That is too much text.' });
  let body: unknown; try { body = JSON.parse(text); } catch { return json(400, { ok: false, error: 'Please check your details and try again.' }); }
  const ua = req.headers.get('user-agent') ?? '';
  const optedOut = req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1' || isBot(ua);
  try { const r = await captureLead(slug, body, optedOut ? null : visitorHash(ip, ua, slug)); return json(r.status, r.body as Record<string, unknown>); }
  catch (e) { console.error('[campaign-lead]', e instanceof Error ? e.message.slice(0, 160) : 'error'); return json(500, { ok: false, error: 'Something went wrong. Please try again, or contact us directly.' }); }
}
