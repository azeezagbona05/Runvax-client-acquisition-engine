import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/requireUser';

export const dynamic = 'force-dynamic';
const H = { 'Cache-Control': 'no-store' };

/**
 * The signed-in person's own email preference. The only one the platform honours today is "tips and offers" (onboarding tips, re-engagement
 * and platform announcements): switching it off writes the same 'optout' marker the unsubscribe link writes, which every such send already
 * checks. Account emails (verification, security) are not affected and cannot be switched off. The person is always the session's, never a parameter.
 */
export async function GET(req: NextRequest) {
  const a = await requireUser(req); if (!a.ok) return a.response;
  const out = await prisma.lifecycleEmail.findUnique({ where: { userId_key: { userId: a.userId, key: 'optout' } }, select: { id: true } });
  return NextResponse.json({ tipsAndOffers: !out }, { headers: H });
}

/** PUT { tipsAndOffers: boolean } */
export async function PUT(req: NextRequest) {
  const a = await requireUser(req); if (!a.ok) return a.response;
  const b = (await req.json().catch(() => ({}))) as { tipsAndOffers?: unknown };
  if (typeof b.tipsAndOffers !== 'boolean') return NextResponse.json({ error: 'tipsAndOffers must be true or false.' }, { status: 400, headers: H });
  if (b.tipsAndOffers) await prisma.lifecycleEmail.deleteMany({ where: { userId: a.userId, key: 'optout' } });
  else await prisma.lifecycleEmail.upsert({ where: { userId_key: { userId: a.userId, key: 'optout' } }, create: { userId: a.userId, key: 'optout' }, update: {} });
  return NextResponse.json({ tipsAndOffers: b.tipsAndOffers }, { headers: H });
}
