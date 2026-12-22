import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, getIp } from '@/lib/rateLimiter';
import { embedEnabled } from '@/lib/studio/forms/flag';
import { loadToken } from '@/lib/studio/forms/guard';
import { publishedForm } from '@/lib/studio/forms/embed';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
const out = (status: number, body: Record<string, unknown>, cache = 'no-store') => NextResponse.json(body, { status, headers: { ...CORS, 'Cache-Control': cache } });

export const OPTIONS = () => new NextResponse(null, { status: 204, headers: { ...CORS, 'Access-Control-Max-Age': '86400' } });

/** PUBLIC: what the embed script needs to draw a published form. Contains only wording and field names, no ids and no organization details. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  if (!embedEnabled()) return out(404, { ok: false });
  if (!rateLimit(`form-cfg:${getIp(req)}`, { maxRequests: 120, windowMs: 60_000 }).ok) return out(429, { ok: false });
  const key = (await params).key;
  const f = await publishedForm(key);
  if (!f) return out(404, { ok: false });
  // Which website it is on is noted for the owner ("last seen on"); it is never used to allow or refuse the form.
  const host = (() => { try { return new URL(req.headers.get('origin') || req.headers.get('referer') || '').hostname.replace(/^www\./, '').slice(0, 191) || null; } catch { return null; } })();
  if (host) void prisma.campaignForm.update({ where: { id: f.id }, data: { lastSeenHost: host, lastSeenAt: new Date() } }).catch(() => null);
  return out(200, { ok: true, form: f.form, token: loadToken(key) }, 'public, max-age=0, s-maxage=30');
}
