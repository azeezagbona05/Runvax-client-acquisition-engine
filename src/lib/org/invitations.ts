import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { auditOrg } from './audit';
import { grantableRoles, isRole, type Role } from './roles';
import { limitReached } from '@/lib/business/entitlements';

export const INVITE_DAYS = 7;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const isDup = (e: unknown) => (e as { code?: string })?.code === 'P2002';

export type InviteError = 'INVALID_EMAIL' | 'INVALID_ROLE' | 'FORBIDDEN' | 'ALREADY_MEMBER' | 'NOT_FOUND' | 'EXPIRED' | 'EMAIL_MISMATCH' | 'REVOKED' | 'ALREADY_USED' | 'PLAN_LIMIT';
type Fail = { ok: false; code: InviteError; message: string };
const fail = (code: InviteError, message: string): Fail => ({ ok: false, code, message });

/**
 * Invite an email address. The raw token is returned ONCE (to be emailed) and only its hash is stored. A second invite to the same
 * address replaces the first (the unique `pendingKey` allows one live invite per address per org).
 */
export async function createInvitation(a: { orgId: string; actorId: string; actorRole: Role; email: string; role: string }): Promise<{ ok: true; token: string; invitationId: string; expiresAt: Date } | Fail> {
  const email = a.email.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 190) return fail('INVALID_EMAIL', 'Enter a valid email address.');
  if (!isRole(a.role)) return fail('INVALID_ROLE', 'Unknown role.');
  if (!grantableRoles(a.actorRole).includes(a.role)) return fail('FORBIDDEN', 'You cannot invite someone with that role.');

  const existing = await prisma.membership.findFirst({ where: { orgId: a.orgId, user: { email } }, select: { id: true } });
  if (existing) return fail('ALREADY_MEMBER', 'That person is already a member.');

  const full = await limitReached(a.orgId, 'teamSeats');
  if (full) return fail('PLAN_LIMIT', full);

  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
  const pendingKey = `${a.orgId}:${email}`.slice(0, 250);
  const inv = await prisma.$transaction(async (tx) => {
    await tx.invitation.updateMany({ where: { pendingKey }, data: { status: 'revoked', pendingKey: null } }); // replace any earlier live invite
    const row = await tx.invitation.create({ data: { orgId: a.orgId, email, role: a.role, tokenHash: hashToken(token), pendingKey, invitedById: a.actorId, expiresAt } });
    await auditOrg(tx, { orgId: a.orgId, actorType: 'user', actorId: a.actorId, action: 'invitation.created', targetType: 'invitation', targetId: row.id, meta: { role: a.role } });
    return row;
  });
  return { ok: true, token, invitationId: inv.id, expiresAt };
}

export async function revokeInvitation(a: { orgId: string; actorId: string; invitationId: string }): Promise<{ ok: true } | Fail> {
  const r = await prisma.invitation.updateMany({ where: { id: a.invitationId, orgId: a.orgId, status: 'pending' }, data: { status: 'revoked', pendingKey: null } });
  if (r.count !== 1) return fail('NOT_FOUND', 'No pending invitation found.');
  await auditOrg(prisma, { orgId: a.orgId, actorType: 'user', actorId: a.actorId, action: 'invitation.revoked', targetType: 'invitation', targetId: a.invitationId });
  return { ok: true };
}

/**
 * Accept an invitation as a signed-in user. The signed-in account's email must equal the invited address (so a forwarded link is
 * useless to anyone else) and be verified. Single use: the claim is a conditional update.
 */
export async function acceptInvitation(a: { userId: string; token: string }): Promise<{ ok: true; orgId: string; role: Role } | Fail> {
  const inv = await prisma.invitation.findUnique({ where: { tokenHash: hashToken(a.token) } });
  if (!inv) return fail('NOT_FOUND', 'This invitation link is not valid.');
  if (inv.status === 'revoked') return fail('REVOKED', 'This invitation was cancelled.');
  if (inv.status === 'accepted') return fail('ALREADY_USED', 'This invitation was already used.');
  if (inv.expiresAt.getTime() < Date.now()) return fail('EXPIRED', 'This invitation has expired. Ask for a new one.');
  const user = await prisma.user.findUnique({ where: { id: a.userId }, select: { email: true, emailVerified: true } });
  if (!user?.email || !user.emailVerified || user.email.toLowerCase() !== inv.email) return fail('EMAIL_MISMATCH', `Sign in with ${inv.email} (verified) to accept this invitation.`);
  if (!isRole(inv.role)) return fail('INVALID_ROLE', 'Invitation role is invalid.');
  const role: Role = inv.role;

  try {
    return await prisma.$transaction(async (tx) => {
      const claimed = await tx.invitation.updateMany({ where: { id: inv.id, status: 'pending', expiresAt: { gt: new Date() } }, data: { status: 'accepted', pendingKey: null, acceptedByUserId: a.userId, acceptedAt: new Date() } });
      if (claimed.count !== 1) return fail('ALREADY_USED', 'This invitation was already used.');
      await tx.membership.upsert({ where: { orgId_userId: { orgId: inv.orgId, userId: a.userId } }, create: { orgId: inv.orgId, userId: a.userId, role, invitedById: inv.invitedById }, update: {} });
      await (await import('@/lib/crm/sales/team')).applyInvite(tx, inv, a.userId);
      await auditOrg(tx, { orgId: inv.orgId, actorType: 'user', actorId: a.userId, action: 'invitation.accepted', targetType: 'invitation', targetId: inv.id, meta: { role } });
      return { ok: true, orgId: inv.orgId, role } as const;
    });
  } catch (e) {
    if (isDup(e)) return fail('ALREADY_USED', 'This invitation was already used.');
    throw e;
  }
}
