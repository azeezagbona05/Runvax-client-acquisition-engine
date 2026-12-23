import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireActivityAccess } from '@/lib/audit/access';
import { listActivity } from '@/lib/audit/query';

export const dynamic = 'force-dynamic';

/**
 * A team member's profile and their recent activity, for owners and admins. The member is looked up INSIDE the caller's organization,
 * so another organization's user id is simply "not found". "Last activity" is the time of their latest recorded action: there is no
 * presence or online status because RUNVAX has no reliable session tracking to base one on.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActivityAccess(req, 'read', 'security'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const m = await prisma.membership.findUnique({ where: { orgId_userId: { orgId: a.orgId, userId: id.slice(0, 40) } }, select: { role: true, status: true, joinedAt: true, user: { select: { name: true, email: true } } } });
  if (!m) return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
  const last = await prisma.orgAuditLog.findFirst({ where: { orgId: a.orgId, actorType: 'user', actorId: id.slice(0, 40) }, orderBy: { at: 'desc' }, select: { at: true } });
  const scope = { orgId: a.orgId, stream: 'activity' as const, categories: a.categories, sensitive: a.sensitive };
  // The member's own actions across both streams: their activity feed plus the security trail.
  const [feed, sec] = await Promise.all([listActivity(scope, { actorId: id }, 1, 15), listActivity({ ...scope, stream: 'security' }, { actorId: id }, 1, 15)]);
  const items = [...feed.items, ...sec.items].sort((x, y) => y.at.localeCompare(x.at)).slice(0, 20);
  return NextResponse.json({ member: { id, name: m.user.name, email: m.user.email, role: m.role, status: m.status, joinedAt: m.joinedAt.toISOString(), lastActivityAt: last?.at.toISOString() ?? null }, activity: items }, { headers: { 'Cache-Control': 'no-store' } });
}
