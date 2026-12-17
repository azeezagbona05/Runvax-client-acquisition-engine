import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireOrg } from '@/lib/org/context';
import { changeMemberRole, removeMember } from '@/lib/org/members';

export const dynamic = 'force-dynamic';
const status = { NOT_FOUND: 404, FORBIDDEN: 403, LAST_OWNER: 409, INVALID_ROLE: 400 } as const;

/** Members of the active organization. */
export async function GET(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'agent' });
  if (!g.ok) return g.response;
  const members = await prisma.membership.findMany({
    where: { orgId: g.ctx.orgId }, orderBy: { joinedAt: 'asc' },
    select: { userId: true, role: true, status: true, joinedAt: true, user: { select: { name: true, email: true } } },
  });
  return NextResponse.json({ members });
}

/** Change a member's role. Body: { userId, role }. */
export async function PATCH(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'admin' });
  if (!g.ok) return g.response;
  const b = (await req.json().catch(() => ({}))) as { userId?: string; role?: string };
  if (!b.userId || !b.role) return NextResponse.json({ error: 'userId and role required' }, { status: 400 });
  const r = await changeMemberRole({ orgId: g.ctx.orgId, actorId: g.ctx.userId, actorRole: g.ctx.role, targetUserId: b.userId, role: b.role });
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.message, code: r.code }, { status: status[r.code] });
}

/** Remove a member, or leave (userId = yourself). Body: { userId }. */
export async function DELETE(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'viewer' });
  if (!g.ok) return g.response;
  const b = (await req.json().catch(() => ({}))) as { userId?: string };
  if (!b.userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
  const r = await removeMember({ orgId: g.ctx.orgId, actorId: g.ctx.userId, actorRole: g.ctx.role, targetUserId: b.userId });
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.message, code: r.code }, { status: status[r.code] });
}
