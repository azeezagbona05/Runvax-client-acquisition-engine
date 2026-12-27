import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireOrg } from '@/lib/org/context';
import { createInvitation, revokeInvitation } from '@/lib/org/invitations';
import { getAppUrl } from '@/lib/url';

export const dynamic = 'force-dynamic';
const code = (c: string) => (c === 'FORBIDDEN' ? 403 : c === 'NOT_FOUND' ? 404 : c === 'ALREADY_MEMBER' ? 409 : c === 'PLAN_LIMIT' ? 402 : 400);

export async function GET(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'admin' });
  if (!g.ok) return g.response;
  const invitations = await prisma.invitation.findMany({
    where: { orgId: g.ctx.orgId, status: 'pending', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });
  return NextResponse.json({ invitations });
}

/** Invite by email. The join link is returned once, to the inviter, and only its hash is stored. Body: { email, role }. */
export async function POST(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'admin' });
  if (!g.ok) return g.response;
  const b = (await req.json().catch(() => ({}))) as { email?: string; role?: string };
  const r = await createInvitation({ orgId: g.ctx.orgId, actorId: g.ctx.userId, actorRole: g.ctx.role, email: b.email ?? '', role: b.role ?? 'agent' });
  if (!r.ok) return NextResponse.json({ error: r.message, code: r.code }, { status: code(r.code) });
  return NextResponse.json({ invitationId: r.invitationId, expiresAt: r.expiresAt, joinUrl: `${getAppUrl()}/join?token=${r.token}` }, { status: 201 });
}

/** Cancel a pending invitation. Body: { invitationId }. */
export async function DELETE(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'admin' });
  if (!g.ok) return g.response;
  const b = (await req.json().catch(() => ({}))) as { invitationId?: string };
  if (!b.invitationId) return NextResponse.json({ error: 'invitationId required' }, { status: 400 });
  const r = await revokeInvitation({ orgId: g.ctx.orgId, actorId: g.ctx.userId, invitationId: b.invitationId });
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.message, code: r.code }, { status: code(r.code) });
}
