import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, getIp } from '@/lib/rateLimiter';
import { isBot } from '@/lib/growth/sources';
import { embedEnabled } from '@/lib/studio/forms/flag';
import { cleanPageUrl, publishedForm, validFormKey } from '@/lib/studio/forms/embed';
import { cleanAttribution } from '@/lib/studio/forms/submit';
import { EVENT_ID_RE } from '@/lib/studio/tracking/events';
import { HOURLY_EVENT_CAP, recordEvent, visitorHash } from '@/lib/studio/tracking/record';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
const done = () => new NextResponse(null, { status: 204, headers: CORS });
export const OPTIONS = () => new NextResponse(null, { status: 204, headers: { ...CORS, 'Access-Control-Max-Age': '86400' } });

/**
 * PUBLIC: a form on another website reports that it was shown. A quiet 204 always, so measuring can never break a site. Only `form_viewed` is accepted from
 * a browser (a submission is recorded by the server when it accepts the form). Nothing is stored for bots or visitors sending Do Not Track / GPC.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  try {
    if (!embedEnabled()) return done();
    const key = (await params).key; if (!validFormKey(key)) return done();
    const ua = req.headers.get('user-agent') ?? '';
    if (req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1' || isBot(ua)) return done();
    const ip = getIp(req);
    if (!rateLimit(`form-ev:${ip}`, { maxRequests: 60, windowMs: 60_000 }).ok) return done();
    const text = await req.text(); if (text.length > 2_000) return done();
    const b = JSON.parse(text) as { kind?: unknown; eventId?: unknown; attribution?: unknown; pageUrl?: unknown };
    if (b.kind !== 'form_viewed' || typeof b.eventId !== 'string' || !EVENT_ID_RE.test(b.eventId)) return done();
    const f = await publishedForm(key); if (!f) return done();
    if ((await prisma.campaignEvent.count({ where: { formId: f.id, createdAt: { gt: new Date(Date.now() - 3_600_000) } } })) >= HOURLY_EVENT_CAP) return done();
    await recordEvent({ orgId: f.orgId, studioId: f.studioId, formId: f.id, pageId: null, pageUrl: cleanPageUrl(b.pageUrl) }, 'form_viewed', b.eventId, visitorHash(ip, ua, key), cleanAttribution(b.attribution));
  } catch (e) { console.error('[website-form-event]', e instanceof Error ? e.message.slice(0, 120) : 'error'); }
  return done();
}
