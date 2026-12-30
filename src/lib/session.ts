/**
 * The signed-in token for API routes: next-auth's getToken, plus a check that the session hasn't been ended
 * since it started (a password reset ends every earlier session). Use this instead of getToken in API code.
 */
import type { NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { prisma } from '@/lib/prisma';

const CACHE_MS = 30_000;
const cache = new Map<string, { validFrom: number; at: number }>();

export async function sessionEnded(userId: string, authAt: unknown): Promise<boolean> {
  let hit = cache.get(userId);
  if (!hit || Date.now() - hit.at > CACHE_MS) {
    try {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { sessionsValidFrom: true } });
      hit = { validFrom: u?.sessionsValidFrom?.getTime() ?? 0, at: Date.now() };
    } catch { return false; } // the database being down must not sign everyone out
    if (cache.size > 5000) cache.clear();
    cache.set(userId, hit);
  }
  // Tokens from before this existed carry no sign-in time: they count as older than any reset.
  return hit.validFrom > 0 && (typeof authAt === 'number' ? authAt : 0) < hit.validFrom;
}

export const forgetSessionCache = (userId: string) => cache.delete(userId);

export async function getAppToken(args: { req: NextRequest; secret?: string }) {
  const token = await getToken(args);
  const userId = (token?.id ?? token?.sub) as string | undefined;
  return userId && (await sessionEnded(userId, token!.authAt)) ? null : token;
}
