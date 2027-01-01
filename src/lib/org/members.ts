import { prisma } from '@/lib/prisma';
import { auditOrg } from './audit';
import { grantableRoles, isRole, rank, type Role } from './roles';
import { missingTable } from '@/lib/crm/sales/access';

export type MemberResult = { ok: true } | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN' | 'LAST_OWNER' | 'INVALID_ROLE' | 'INVALID_HEIR'; message: string };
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
export async function changeMemberRole(a: { orgId: string; actorId: string; actorRole: Role; targetUserId: string; role: string; /** Their role on the sales screens. Leaving it out clears any they had, so an earlier one never outlives a change of role. */ salesRole?: { key: string | null; name: string } }): Promise<MemberResult> {
  if (!isRole(a.role)) return no('INVALID_ROLE', 'Unknown role.');
  const newRole = a.role;
  if (!grantableRoles(a.actorRole).includes(newRole)) return no('FORBIDDEN', 'You cannot grant that role.');
  return prisma.$transaction(async (tx) => {
    await lockOrg(tx, a.orgId);
    const m = await tx.membership.findUnique({ where: { orgId_userId: { orgId: a.orgId, userId: a.targetUserId } } });
    if (!m || !isRole(m.role)) return no('NOT_FOUND', 'Member not found.');
    if (rank(m.role) > rank(a.actorRole)) return no('FORBIDDEN', 'You cannot change a member with a higher role.');
    if (m.role === 'owner' && newRole !== 'owner' && (await activeOwners(tx, a.orgId)) <= 1) return no('LAST_OWNER', 'An organization must keep at least one owner.');
    const sales = await setSalesRole(tx, a.orgId, a.targetUserId, a.salesRole?.key ?? null, m.role !== newRole || a.salesRole !== undefined);
    if (m.role === newRole && !sales) return { ok: true } as const;
    if (m.role !== newRole) await tx.membership.update({ where: { id: m.id }, data: { role: newRole } });
    await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.actorId, action: 'member.role_changed', targetType: 'user', targetId: a.targetUserId, before: { role: m.role, ...(sales ? { salesRole: sales.was } : {}) }, after: { role: newRole, ...(a.salesRole ? { salesRole: a.salesRole.name } : {}) } });
    return { ok: true } as const;
  });
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
/** Returns what they had when it changed. Before the sales tables exist there is nothing to change. */
async function setSalesRole(tx: Tx, orgId: string, userId: string, key: string | null, change: boolean): Promise<{ was: string | null } | null> {
  if (!change) return null;
  try {
    const p = await tx.crmTeamProfile.findUnique({ where: { orgId_userId: { orgId, userId } }, select: { roleKey: true } });
    if ((p?.roleKey ?? null) === key) return null;
    await tx.crmTeamProfile.upsert({ where: { orgId_userId: { orgId, userId } }, create: { orgId, userId, roleKey: key }, update: { roleKey: key } });
    return { was: p?.roleKey ?? null };
  } catch (e) { if (missingTable(e)) return null; throw e; }
}
/**
 * Hand over what someone was working on: to `to`, or to nobody, so the whole team can see it. Closed enquiries, deals and finished tasks keep their name on
 * them, so history and past results stay true. Nothing may stay with a person who has left: agents could not see it, and new enquiries would follow it.
 */
export async function handOverWork(tx: Tx, orgId: string, from: string, to: string | null) {
  const mine = { orgId, assigneeId: from }, data = { assigneeId: to };
  const n = {
    contacts: (await tx.crmContact.updateMany({ where: mine, data })).count,
    leads: (await tx.crmLead.updateMany({ where: { ...mine, status: { in: ['new', 'contacted', 'qualified'] } }, data })).count,
    opportunities: (await tx.crmOpportunity.updateMany({ where: { ...mine, status: 'open' }, data })).count,
    tasks: (await tx.crmContactTask.updateMany({ where: { ...mine, doneAt: null }, data })).count,
    companies: (await tx.crmCompany.updateMany({ where: mine, data })).count,
    conversations: (await tx.crmConversation.updateMany({ where: mine, data })).count,
  };
  // A chat they were answering: the AI is silent in it, so it goes to the new person, or back in the "needs a person" list.
  await tx.crmConversation.updateMany({ where: { orgId, takeoverBy: from, status: 'open' }, data: to ? { takeoverBy: to } : { takeoverBy: null, takeoverAt: null, handoffAt: new Date() } });
  // Their own notices about this organization's customers go with their access.
  await tx.crmNotification.deleteMany({ where: { orgId, userId: from } });
  await tx.crmNotificationPref.deleteMany({ where: { orgId, userId: from } });
  await tx.crmSavedFilter.deleteMany({ where: { orgId, userId: from, shared: false } }); // shared ones stay with the team
  // The campaign contacts screen has its own owners and tasks.
  if (to) await tx.leadAssignment.updateMany({ where: mine, data: { assigneeId: to } }); else await tx.leadAssignment.deleteMany({ where: mine });
  await tx.crmTask.updateMany({ where: { ...mine, doneAt: null }, data });
  // Sales that are not agreed yet go with the work. Agreed ones keep the name of whoever made them: results and commission stay true.
  try {
    await tx.crmSale.updateMany({ where: { orgId, salespersonId: from, status: { in: ['draft', 'pending'] } }, data: { salespersonId: to } });
    await tx.crmTeamProfile.deleteMany({ where: { orgId, userId: from } });
    await tx.crmTeamProfile.updateMany({ where: { orgId, reportsToId: from }, data: { reportsToId: null } });
    await tx.crmCommissionRule.updateMany({ where: { orgId, userId: from }, data: { active: false } });
  } catch (e) { if (!missingTable(e)) throw e; }
  return n;
}

/** Remove a member (or leave: actor === target). The last owner can't be removed. Their open work goes to `transferTo`, or to nobody. */
export async function removeMember(a: { orgId: string; actorId: string; actorRole: Role; targetUserId: string; transferTo?: string | null }): Promise<MemberResult> {
  let given = 0;
  const done: MemberResult = await prisma.$transaction(async (tx) => {
    await lockOrg(tx, a.orgId);
    const m = await tx.membership.findUnique({ where: { orgId_userId: { orgId: a.orgId, userId: a.targetUserId } } });
    if (!m || !isRole(m.role)) return no('NOT_FOUND', 'Member not found.');
    const leaving = a.actorId === a.targetUserId;
    if (!leaving && (rank(m.role) > rank(a.actorRole) || a.actorRole === 'agent' || a.actorRole === 'viewer' || a.actorRole === 'manager')) return no('FORBIDDEN', 'You cannot remove this member.');
    if (m.role === 'owner' && (await activeOwners(tx, a.orgId)) <= 1) return no('LAST_OWNER', 'An organization must keep at least one owner.');
    const to = !leaving && a.transferTo ? a.transferTo : null;
    if (to) {
      const heir = to === a.targetUserId ? null : await tx.membership.findUnique({ where: { orgId_userId: { orgId: a.orgId, userId: to } }, select: { role: true, status: true } });
      if (!heir || heir.status !== 'active' || heir.role === 'viewer') return no('INVALID_HEIR', 'Choose someone on the team who can work with customers.');
    }
    const moved = await handOverWork(tx, a.orgId, a.targetUserId, to);
    given = to ? moved.contacts + moved.leads + moved.opportunities + moved.tasks + moved.conversations : 0;
    await tx.membership.delete({ where: { id: m.id } });
    await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.actorId, action: leaving ? 'member.left' : 'member.removed', targetType: 'user', targetId: a.targetUserId, meta: { role: m.role, handedTo: to, ...moved } });
    return { ok: true } as const;
  }, { timeout: 20_000 });
  if (done.ok && given) await (await import('@/lib/crm/core/notify')).notifyAssigned(a.orgId, a.transferTo, a.actorId, { id: `handover:${a.targetUserId}`, label: `a colleague's work (${given} record${given === 1 ? '' : 's'})`, href: '/crm/tasks' });
  return done;
}

/** Everyone in the organization, oldest first. The caller has already checked the person asking is an agent or above. */
export const listMembers = (orgId: string) => prisma.membership.findMany({
  where: { orgId }, orderBy: { joinedAt: 'asc' },
  select: { userId: true, role: true, status: true, joinedAt: true, user: { select: { name: true, email: true } } },
});
