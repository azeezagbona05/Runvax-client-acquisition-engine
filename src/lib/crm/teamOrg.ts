import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { changeMemberRole, removeMember, type MemberResult } from '@/lib/org/members';
import { revokeInvitation } from '@/lib/org/invitations';
import { expireStaleInvitations, LEGACY_PREFIX } from '@/lib/org/legacyTeam';
import { grantableRoles, isRole, type Role } from '@/lib/org/roles';
import type { CrmContext } from './access';

/** Old role names from the team screen map onto the new ones: "member" is an agent. */
export const toOrgRole = (r: unknown): Role | null => (r === 'member' ? 'agent' : typeof r === 'string' && isRole(r) ? r : null);
const legacy = (r: string) => (r === 'owner' ? 'owner' : r === 'admin' ? 'admin' : 'member');

/** The team list in org mode: active members and pending invitations, ids being Membership / Invitation ids. */
export async function listOrgTeam(ctx: CrmContext) {
  await expireStaleInvitations(ctx.orgId!).catch(() => 0);
  const [ms, invs] = await Promise.all([
    prisma.membership.findMany({ where: { orgId: ctx.orgId! }, orderBy: { joinedAt: 'asc' }, select: { id: true, role: true, status: true, joinedAt: true, user: { select: { email: true } } } }),
    prisma.invitation.findMany({ where: { orgId: ctx.orgId!, status: 'pending', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true, role: true, createdAt: true } }),
  ]);
  return [
    ...ms.map((m) => ({ id: m.id, email: m.user.email ?? '', role: legacy(m.role), orgRole: m.role, status: 'active', invitedAt: m.joinedAt, joinedAt: m.joinedAt })),
    ...invs.map((i) => ({ id: i.id, email: i.email, role: legacy(i.role), orgRole: i.role, status: 'invited', invitedAt: i.createdAt, joinedAt: null })),
  ];
}

export type InviteOutcome = { ok: true; id: string } | { ok: false; status: number; error: string };

/**
 * Invite by email, claimed on sign-in with that VERIFIED address (the same behaviour the team screen always had; no email is sent).
 * The invitation uses a `legacy-` token hash so the existing claim path accepts it. Only roles the inviter may grant.
 */
export async function inviteToOrg(ctx: CrmContext, email: string, role: Role): Promise<InviteOutcome> {
  if (!grantableRoles(ctx.orgRole).includes(role)) return { ok: false, status: 403, error: 'You cannot invite someone with that role.' };
  const orgId = ctx.orgId!;
  if (await prisma.membership.findFirst({ where: { orgId, user: { email } }, select: { id: true } })) return { ok: false, status: 409, error: 'That person is already on the team.' };
  const pendingKey = `${orgId}:${email}`.slice(0, 250);
  if (await prisma.invitation.findUnique({ where: { pendingKey }, select: { id: true } })) return { ok: false, status: 409, error: 'That person is already invited.' };
  if (await prisma.membership.count({ where: { orgId } }) + await prisma.invitation.count({ where: { orgId, status: 'pending' } }) >= 26) return { ok: false, status: 400, error: 'A workspace can have 25 teammates.' };
  // Rollback safety: in a personal organization (the one that mirrors the legacy account workspace) the invitation is ALSO written to the legacy
  // team table, in the same transaction, and its token hash points at that row. Legacy mode can then see, accept and cancel it, and re-syncing
  // is idempotent. A business organization has no legacy equivalent, and mirroring would hand the invitee the owner's personal workspace, so it is not mirrored.
  const mirror = ctx.orgKind === 'personal';
  try {
    const inv = await prisma.$transaction(async (tx) => {
      const legacyRow = mirror ? await tx.crmMember.create({ data: { ownerId: ctx.ownerId, email, role: role === 'admin' ? 'admin' : 'member' } }) : null;
      const tokenHash = legacyRow ? `${LEGACY_PREFIX}${legacyRow.id}` : `${LEGACY_PREFIX}n${crypto.randomBytes(16).toString('hex')}`;
      const row = await tx.invitation.create({ data: { orgId, email, role, tokenHash, pendingKey, invitedById: ctx.userId, expiresAt: new Date(Date.now() + 30 * 86_400_000) } });
      await auditOrg(tx, { orgId, actorType: 'user', actorId: ctx.userId, action: 'invitation.created', targetType: 'invitation', targetId: row.id, meta: { role, via: 'team_crm' } });
      return row;
    });
    return { ok: true, id: inv.id };
  } catch (e) {
    if ((e as { code?: string })?.code === 'P2002') return { ok: false, status: 409, error: 'That person is already invited.' };
    throw e;
  }
}

const map = (r: MemberResult): { status: number; error?: string } => (r.ok ? { status: 200 } : { status: r.code === 'NOT_FOUND' ? 404 : r.code === 'LAST_OWNER' ? 409 : r.code === 'INVALID_ROLE' ? 400 : 403, error: r.message });

/** Change the role of the membership or pending invitation with this id. */
export async function changeOrgRole(ctx: CrmContext, id: string, role: Role): Promise<{ status: number; error?: string }> {
  const orgId = ctx.orgId!;
  const m = await prisma.membership.findFirst({ where: { id, orgId }, select: { userId: true } });
  if (m) {
    const r = await changeMemberRole({ orgId, actorId: ctx.userId, actorRole: ctx.orgRole, targetUserId: m.userId, role });
    if (r.ok && ctx.orgKind === 'personal') await prisma.crmMember.updateMany({ where: { ownerId: ctx.ownerId, userId: m.userId, role: { in: ['admin', 'member'] } }, data: { role: role === 'admin' ? 'admin' : 'member' } }).catch(() => {});
    return map(r);
  }
  if (!grantableRoles(ctx.orgRole).includes(role)) return { status: 403, error: 'You cannot grant that role.' };
  const inv = await prisma.invitation.findFirst({ where: { id, orgId, status: 'pending' }, select: { tokenHash: true } });
  if (!inv) return { status: 404, error: 'Teammate not found.' };
  await prisma.invitation.update({ where: { id }, data: { role } });
  if (ctx.orgKind === 'personal' && inv.tokenHash.startsWith(LEGACY_PREFIX)) await prisma.crmMember.updateMany({ where: { id: inv.tokenHash.slice(LEGACY_PREFIX.length), status: 'invited' }, data: { role: role === 'admin' ? 'admin' : 'member' } }).catch(() => {});
  return { status: 200 };
}

/** Remove a member (their contacts and open work go to `transferTo`, or become unassigned) or cancel a pending invitation. */
export async function removeFromOrg(ctx: CrmContext, id: string, transferTo: string | null = null): Promise<{ status: number; error?: string }> {
  const orgId = ctx.orgId!;
  const m = await prisma.membership.findFirst({ where: { id, orgId }, select: { userId: true } });
  if (m) {
    const r = await removeMember({ orgId, actorId: ctx.userId, actorRole: ctx.orgRole, targetUserId: m.userId, transferTo });
    if (!r.ok) return map(r);
    await prisma.leadAssignment.deleteMany({ where: { ...ctx.rowWhere, assigneeId: m.userId } });
    await prisma.crmTask.updateMany({ where: { AND: [ctx.rowWhere, { assigneeId: m.userId, doneAt: null }] }, data: { assigneeId: null } });
    if (ctx.orgKind === 'personal') await prisma.crmMember.deleteMany({ where: { ownerId: ctx.ownerId, userId: m.userId } }).catch(() => {}); // else the legacy sync would re-add them
    return { status: 200 };
  }
  const inv = await prisma.invitation.findFirst({ where: { id, orgId, status: 'pending' }, select: { email: true } });
  if (!inv) return { status: 404, error: 'Teammate not found.' };
  const r = await revokeInvitation({ orgId, actorId: ctx.userId, invitationId: id });
  if (!r.ok) return { status: 404, error: r.message };
  if (ctx.orgKind === 'personal') await prisma.crmMember.deleteMany({ where: { ownerId: ctx.ownerId, email: inv.email, status: 'invited' } }).catch(() => {});
  return { status: 200 };
}
