import { prisma } from '@/lib/prisma';
import { auditOrg } from './audit';
import { grantableRoles, isRole, rank, type Role } from './roles';

export type MemberResult = { ok: true } | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN' | 'LAST_OWNER' | 'INVALID_ROLE'; message: string };
const no = (code: Extract<MemberResult, { ok: false }>['code'], message: string): MemberResult => ({ ok: false, code, message });

/**
 * Serialises owner-affecting changes per organization. Without it two owners demoting each other at the same moment each see
 * "the other is still an owner" (REPEATABLE READ) and both succeed, leaving no owner. The row lock is taken BEFORE any read.
 */
async function lockOrg(tx: Pick<typeof prisma, '$queryRaw'>, orgId: string) {
  await tx.$queryRaw`SELECT id FROM Organization WHERE id = ${orgId} FOR UPDATE`;
}

/** Count of active owners, read inside the caller's transaction. */
async function activeOwners(tx: Pick<typeof prisma, 'membership'>, orgId: string) {
  return tx.membership.count({ where: { orgId, role: 'owner', status: 'active' } });
}

/** Change a member's role. Actors can't grant above themselves, can't touch someone ranked above them, and an org can never lose its last owner. */
export async function changeMemberRole(a: { orgId: string; actorId: string; actorRole: Role; targetUserId: string; role: string }): Promise<MemberResult> {
  if (!isRole(a.role)) return no('INVALID_ROLE', 'Unknown role.');
  const newRole = a.role;
  if (!grantableRoles(a.actorRole).includes(newRole)) return no('FORBIDDEN', 'You cannot grant that role.');
  return prisma.$transaction(async (tx) => {
    await lockOrg(tx, a.orgId);
    const m = await tx.membership.findUnique({ where: { orgId_userId: { orgId: a.orgId, userId: a.targetUserId } } });
    if (!m || !isRole(m.role)) return no('NOT_FOUND', 'Member not found.');
    if (rank(m.role) > rank(a.actorRole)) return no('FORBIDDEN', 'You cannot change a member with a higher role.');
    if (m.role === 'owner' && newRole !== 'owner' && (await activeOwners(tx, a.orgId)) <= 1) return no('LAST_OWNER', 'An organization must keep at least one owner.');
    if (m.role === newRole) return { ok: true } as const;
    await tx.membership.update({ where: { id: m.id }, data: { role: newRole } });
    await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.actorId, action: 'member.role_changed', targetType: 'user', targetId: a.targetUserId, before: { role: m.role }, after: { role: newRole } });
    return { ok: true } as const;
  });
}

/** Remove a member (or leave: actor === target). The last owner can't be removed. */
export async function removeMember(a: { orgId: string; actorId: string; actorRole: Role; targetUserId: string }): Promise<MemberResult> {
  return prisma.$transaction(async (tx) => {
    await lockOrg(tx, a.orgId);
    const m = await tx.membership.findUnique({ where: { orgId_userId: { orgId: a.orgId, userId: a.targetUserId } } });
    if (!m || !isRole(m.role)) return no('NOT_FOUND', 'Member not found.');
    const leaving = a.actorId === a.targetUserId;
    if (!leaving && (rank(m.role) > rank(a.actorRole) || a.actorRole === 'agent' || a.actorRole === 'viewer' || a.actorRole === 'manager')) return no('FORBIDDEN', 'You cannot remove this member.');
    if (m.role === 'owner' && (await activeOwners(tx, a.orgId)) <= 1) return no('LAST_OWNER', 'An organization must keep at least one owner.');
    await tx.membership.delete({ where: { id: m.id } });
    await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.actorId, action: leaving ? 'member.left' : 'member.removed', targetType: 'user', targetId: a.targetUserId, meta: { role: m.role } });
    return { ok: true } as const;
  });
}

/** Everyone in the organization, oldest first. The caller has already checked the person asking is an agent or above. */
export const listMembers = (orgId: string) => prisma.membership.findMany({
  where: { orgId }, orderBy: { joinedAt: 'asc' },
  select: { userId: true, role: true, status: true, joinedAt: true, user: { select: { name: true, email: true } } },
});
