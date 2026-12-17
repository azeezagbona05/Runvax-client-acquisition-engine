import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireVerifiedUser } from '@/lib/requireUser';
import { ORG_COOKIE } from '@/lib/org/context';

export const dynamic = 'force-dynamic';

/** Make an organization the active one. Only an organization the user actively belongs to is accepted; the cookie is just a preference. */
export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (!auth.ok) return auth.response;
  const { orgId } = (await req.json().catch(() => ({}))) as { orgId?: string };
  if (!orgId || typeof orgId !== 'string') return NextResponse.json({ error: 'orgId required' }, { status: 400 });
  const m = await prisma.membership.findFirst({ where: { userId: auth.userId, orgId, status: 'active', org: { status: 'active' } }, select: { role: true } });
  if (!m) return NextResponse.json({ error: 'Not a member of that organization' }, { status: 403 });
  const res = NextResponse.json({ ok: true, activeOrgId: orgId, role: m.role });
  res.cookies.set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 365 });
  return res;
}
