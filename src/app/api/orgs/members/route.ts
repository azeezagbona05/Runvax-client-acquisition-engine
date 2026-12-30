import { NextRequest, NextResponse } from 'next/server';
import { requireOrg } from '@/lib/org/context';
import { changeMemberRole, listMembers, removeMember } from '@/lib/org/members';

export const dynamic = 'force-dynamic';
const status = { NOT_FOUND: 404, FORBIDDEN: 403, LAST_OWNER: 409, INVALID_ROLE: 400, INVALID_HEIR: 400 } as const;

/** Members of the active organization. */
export async function GET(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'agent' });
  if (!g.ok) return g.response;
  return NextResponse.json({ members: await listMembers(g.ctx.orgId) });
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

/** Remove a member, or leave (userId = yourself). Body: { userId, transferTo? } where transferTo takes over their open work. */
export async function DELETE(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'viewer' });
  if (!g.ok) return g.response;
  const b = (await req.json().catch(() => ({}))) as { userId?: string; transferTo?: unknown };
  if (!b.userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
  const r = await removeMember({ orgId: g.ctx.orgId, actorId: g.ctx.userId, actorRole: g.ctx.role, targetUserId: b.userId, transferTo: typeof b.transferTo === 'string' ? b.transferTo : null });
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.message, code: r.code }, { status: status[r.code] });
}
