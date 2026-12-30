import { sharedRateLimit } from '@/lib/sharedLimit';
import { NextRequest, NextResponse } from 'next/server';
import { getIp } from '@/lib/rateLimiter';
import { embedEnabled } from '@/lib/studio/forms/flag';
import { tokenOk } from '@/lib/studio/forms/guard';
import { captureFormLead, validFormKey } from '@/lib/studio/forms/embed';
import { MAX_BODY } from '@/lib/studio/forms/submit';
import { visitorHash } from '@/lib/studio/tracking/record';
import { isBot } from '@/lib/growth/sources';

export const dynamic = 'force-dynamic';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
const out = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } });

export const OPTIONS = () => new NextResponse(null, { status: 204, headers: { ...CORS, 'Access-Control-Max-Age': '86400' } });

/**
 * PUBLIC: an enquiry from a form on any website. By decision there is no domain allow-list, so the protection is: feature flag, small body, a signed load
 * token that cannot be used before a person could have filled the form in, rate limits per visitor and per form, a hidden field for bots, and the
 * organization taken only from the form key.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  if (!embedEnabled()) return out(404, { ok: false, error: 'This form is not available.' });
  const key = (await params).key;
  if (!validFormKey(key)) return out(404, { ok: false, error: 'This form is not available.' });
  const ip = getIp(req);
  if (!(await sharedRateLimit(`form:${ip}`, { maxRequests: 6, windowMs: 60_000 })).ok || !(await sharedRateLimit(`form-key:${key}`, { maxRequests: 120, windowMs: 60_000 })).ok) return out(429, { ok: false, error: 'Too many attempts. Please wait a minute and try again.' });
  const text = await req.text().catch(() => '');
  if (text.length > MAX_BODY) return out(413, { ok: false, error: 'That is too much text.' });
  let body: Record<string, unknown>; try { const j = JSON.parse(text); body = j && typeof j === 'object' ? j : {}; } catch { return out(400, { ok: false, error: 'Please check your details and try again.' }); }
  if (!tokenOk(key, body.token)) return out(400, { ok: false, error: 'Please wait a moment, then send the form again.' });
  const ua = req.headers.get('user-agent') ?? '';
  const optedOut = req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1' || isBot(ua);
  try { const r = await captureFormLead(key, body, optedOut ? null : visitorHash(ip, ua, key)); return out(r.status, r.body as Record<string, unknown>); }
  catch (e) { console.error('[website-form]', e instanceof Error ? e.message.slice(0, 160) : 'error'); return out(500, { ok: false, error: 'Something went wrong. Please try again later.' }); }
}
