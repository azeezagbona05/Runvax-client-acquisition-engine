import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAppToken as getToken } from '@/lib/session';
import { prisma } from '@/lib/prisma';
import { rateLimit, getIp } from '@/lib/rateLimiter';
import { attributeSignup } from '@/lib/growth/attribution';
import {
  ATTRIBUTION_COOKIE, ATTRIBUTION_DAYS, addTouch, channelOf, cleanPath, cleanUtm, hostOf, isBot, isPublicPage,
  readSourceCookie, writeSourceCookie, type SourceCookie,
} from '@/lib/growth/sources';

export const dynamic = 'force-dynamic';

const done = () => new NextResponse(null, { status: 204 });

/**
 * First-party page view beacon (see components/growth/GrowthTracker). Public by design, so it
 * accepts very little: same-origin posts only, rate limited, and every field is re-checked.
 * Nothing is recorded for bots, admins, or anyone sending Do Not Track / Global Privacy Control.
 * Tracking must never break a page, so every failure is a quiet 204.
 */
export async function POST(req: NextRequest) {
  try {
    if (process.env.GROWTH_TRACKING === 'off') return done();
    if (req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1') return done();
    const ua = req.headers.get('user-agent');
    if (isBot(ua)) return done();
    const host = req.headers.get('host') ?? '';
    const origin = req.headers.get('origin');
    if (!origin || new URL(origin).host !== host) return done();
    const ip = getIp(req);
    if (!rateLimit(`growth:${ip}`, { maxRequests: 120, windowMs: 60_000 }).ok) return done();

    const body = (await req.json().catch(() => null)) as { path?: unknown; referrer?: unknown; utm?: unknown; load?: unknown } | null;
    const path = cleanPath(body?.path);
    if (!path) return done();

    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    if (token?.isAdmin) return done();

    let cookie: SourceCookie | null = readSourceCookie(req.cookies.get(ATTRIBUTION_COOKIE)?.value);
    const before = cookie && writeSourceCookie(cookie);

    if (token?.sub) {
      // Signed in: not marketing traffic, but this is where a new account (including Google sign-ups) gets its source.
      if (cookie && cookie.u !== token.sub && (await attributeSignup(token.sub, cookie))) cookie = { ...cookie, u: token.sub };
    } else if (isPublicPage(path)) {
      const utm = cleanUtm(body?.utm);
      const referrer = typeof body?.referrer === 'string' ? body.referrer : '';
      // `load` is a fresh page load. Clicks within the app are not new arrivals, whatever document.referrer still says.
      const arrival = body?.load === true ? channelOf(referrer, utm, host) : null;
      const now = Date.now();
      if (arrival) cookie = addTouch(cookie, { c: arrival, p: path, r: hostOf(referrer), k: utm.campaign, t: now });
      else if (!cookie) cookie = addTouch(null, { c: 'direct', p: path, t: now });

      const day = new Date(now).toISOString().slice(0, 10);
      // The day is part of the hash, so the same person cannot be followed from one day to the next.
      const visitor = crypto.createHmac('sha256', process.env.NEXTAUTH_SECRET ?? '').update(`${day}|${ip}|${ua}`).digest('hex').slice(0, 32);
      await prisma.growthVisit.create({
        data: {
          day, visitor, path,
          channel: arrival ?? cookie!.l.c,
          isEntry: arrival !== null,
          referrerHost: arrival && arrival !== 'direct' ? hostOf(referrer) : null,
          utmSource: arrival ? utm.source : null,
          utmMedium: arrival ? utm.medium : null,
          utmCampaign: arrival ? utm.campaign : null,
        },
      });
    }

    const res = done();
    if (cookie && writeSourceCookie(cookie) !== before) {
      res.cookies.set(ATTRIBUTION_COOKIE, writeSourceCookie(cookie), {
        httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: ATTRIBUTION_DAYS * 86_400,
      });
    }
    return res;
  } catch (e) {
    // Before migration 23 is applied this is the expected path.
    console.error('[growth/collect]', e instanceof Error ? e.message.split('\n').pop() : e);
    return done();
  }
}
