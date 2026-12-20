import { prisma } from '@/lib/prisma';
import type { SourceCookie } from './sources';

/**
 * Records where a new account came from. Only for an account created after the visitor first arrived:
 * an existing customer opening the site on a new device must not be counted as a signup from that visit.
 * Returns true when this account needs no further checking.
 */
export async function attributeSignup(userId: string, cookie: SourceCookie): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { createdAt: true } });
  if (!user) return false;
  if (user.createdAt.getTime() < cookie.f.t - 5_000) return true;
  try {
    await prisma.growthAttribution.create({
      data: {
        userId,
        firstChannel: cookie.f.c, firstLandingPath: cookie.f.p, firstReferrerHost: cookie.f.r, firstCampaign: cookie.f.k, firstAt: new Date(cookie.f.t),
        lastChannel: cookie.l.c, lastLandingPath: cookie.l.p, lastReferrerHost: cookie.l.r, lastCampaign: cookie.l.k, lastAt: new Date(cookie.l.t),
      },
    });
  } catch (e) {
    if ((e as { code?: string }).code !== 'P2002') throw e; // already recorded
  }
  return true;
}
