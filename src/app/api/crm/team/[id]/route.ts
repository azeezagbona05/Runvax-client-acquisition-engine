import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { changeOrgRole, removeFromOrg, toOrgRole } from '@/lib/crm/teamOrg';
import { handOverWork } from '@/lib/org/members';
import { guardInstalled } from '@/lib/v2Setup';
import { canManageTeam, requireCrm, ROLES, type CrmContext } from '@/lib/crm/access';

export const dynamic = 'force-dynamic';

/** PATCH { role }: change a teammate's role. DELETE { transferTo? }: remove them (their open work goes to that teammate, or becomes unassigned). Owner or admin only. */
const guard = async (req: NextRequest, id: string, fn: (ctx: CrmContext) => Promise<NextResponse>) => {
  const a = await requireCrm(req); if (!a.ok) return a.response;
  if (!canManageTeam(a.ctx)) return NextResponse.json({ error: 'Only the owner or an admin can change the team.' }, { status: 403 });
  return fn(a.ctx);
};

const legacyMember = async (ctx: CrmContext, id: string) => prisma.crmMember.findFirst({ where: { id, ownerId: ctx.ownerId }, select: { id: true, userId: true } });
const reply = (r: { status: number; error?: string }) => (r.error ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ ok: true }));

export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => guardInstalled(() => guard(req, params.id, async (ctx) => {
  const b = await req.json().catch(() => ({})) as { role?: unknown };
  if (ctx.mode === 'org') { const role = toOrgRole(b.role); if (!role) return NextResponse.json({ error: 'Unknown role.' }, { status: 400 }); return reply(await changeOrgRole(ctx, params.id, role)); }
  if (!(ROLES as readonly unknown[]).includes(b.role)) return NextResponse.json({ error: 'Unknown role.' }, { status: 400 });
  const m = await legacyMember(ctx, params.id); if (!m) return NextResponse.json({ error: 'Teammate not found.' }, { status: 404 });
  await prisma.crmMember.update({ where: { id: m.id }, data: { role: b.role as string } });
  if (m.userId && ctx.orgId) await prisma.membership.updateMany({ where: { orgId: ctx.orgId, userId: m.userId, role: { in: ['admin', 'agent'] } }, data: { role: b.role === 'admin' ? 'admin' : 'agent' } }).catch(() => {}); // keep the organization copy in step
  return NextResponse.json({ ok: true });
}));

export const DELETE = (req: NextRequest, { params }: { params: { id: string } }) => guardInstalled(() => guard(req, params.id, async (ctx) => {
  const b = await req.json().catch(() => ({})) as { transferTo?: unknown };
  if (ctx.mode === 'org') return reply(await removeFromOrg(ctx, params.id, typeof b.transferTo === 'string' && b.transferTo ? b.transferTo : null));
  const m = await legacyMember(ctx, params.id); if (!m) return NextResponse.json({ error: 'Teammate not found.' }, { status: 404 });
  const ownerId = ctx.ownerId;
  if (m.userId) await prisma.leadAssignment.deleteMany({ where: { ownerId, assigneeId: m.userId } });
  if (m.userId) await prisma.crmTask.updateMany({ where: { ownerId, assigneeId: m.userId, doneAt: null }, data: { assigneeId: null } });
  await prisma.crmMember.delete({ where: { id: m.id } });
  if (ctx.orgId) { // keep the organization copy in step so a removed teammate does not come back when organization reads switch on
    if (m.userId) await prisma.$transaction((tx) => handOverWork(tx, ctx.orgId!, m.userId!, null), { timeout: 20_000 });
    if (m.userId) await prisma.membership.deleteMany({ where: { orgId: ctx.orgId, userId: m.userId, role: { in: ['admin', 'agent'] } } }).catch(() => {});
    await prisma.invitation.updateMany({ where: { orgId: ctx.orgId, tokenHash: `legacy-${m.id}`, status: 'pending' }, data: { status: 'revoked', pendingKey: null } }).catch(() => {});
  }
  return NextResponse.json({ ok: true });
}));
