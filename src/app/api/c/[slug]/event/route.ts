import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit, getIp } from '@/lib/rateLimiter';
import { isBot } from '@/lib/growth/sources';
import { ensureHostedForm } from '@/lib/studio/forms/hosted';
import { studioEnabled } from '@/lib/studio/flag';
import { validSlug } from '@/lib/studio/page/content';
import { cleanAttribution } from '@/lib/studio/page/capture';
import { EVENT_ID_RE, isBrowserKind } from '@/lib/studio/tracking/events';
import { HOURLY_EVENT_CAP, recordEvent, visitorHash } from '@/lib/studio/tracking/record';

export const dynamic = 'force-dynamic';
const done = () => new NextResponse(null, { status: 204 });

/**
 * PUBLIC: a landing page reports a view or a click. Always a quiet 204 so measuring can never break a page. Accepts only same-origin posts, only the
 * event kinds a browser is allowed to report, only for a published page; nothing is stored for bots or visitors sending Do Not Track / GPC.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    if (!studioEnabled()) return done();
    const { slug } = await params; if (!validSlug(slug)) return done();
    const origin = req.headers.get('origin');
    if (!origin || new URL(origin).host !== (req.headers.get('host') ?? '')) return done();
    const ua = req.headers.get('user-agent') ?? '';
    if (req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1' || isBot(ua)) return done();
    const ip = getIp(req);
    if (!rateLimit(`cp-event:${ip}`, { maxRequests: 60, windowMs: 60_000 }).ok) return done();
    const text = await req.text(); if (text.length > 2_000) return done();
    const b = JSON.parse(text) as { kind?: unknown; eventId?: unknown; attribution?: unknown };
    if (!isBrowserKind(b.kind) || typeof b.eventId !== 'string' || !EVENT_ID_RE.test(b.eventId)) return done();
    const page = await prisma.campaignPage.findUnique({ where: { slug }, select: { id: true, orgId: true, studioId: true, status: true, org: { select: { status: true } }, studio: { select: { name: true } } } });
    if (!page || page.status !== 'published' || page.org.status !== 'active') return done();
    if ((await prisma.campaignEvent.count({ where: { pageId: page.id, createdAt: { gt: new Date(Date.now() - 3_600_000) } } })) >= HOURLY_EVENT_CAP) return done();
    const form = await ensureHostedForm(page, page.studio.name);
    await recordEvent({ orgId: page.orgId, studioId: page.studioId, formId: form.id, pageId: page.id }, b.kind, b.eventId, visitorHash(ip, ua, slug), cleanAttribution(b.attribution));
  } catch (e) { console.error('[campaign-event]', e instanceof Error ? e.message.slice(0, 120) : 'error'); }
  return done();
}
