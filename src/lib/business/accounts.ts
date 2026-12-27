import { prisma } from '@/lib/prisma';

const isDup = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/**
 * The account a person pays from, created on first use. It takes in the workspaces that are unambiguously theirs: their personal one and
 * the business ones they created and still own. A workspace someone else created is never moved. Safe to call repeatedly.
 */
export async function ensureBusinessAccount(userId: string): Promise<string> {
  let acc = await prisma.businessAccount.findUnique({ where: { ownerUserId: userId }, select: { id: true } });
  if (!acc) {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true } });
    try {
      acc = await prisma.businessAccount.create({
        data: { ownerUserId: userId, name: (u.name?.trim() || u.email?.split('@')[0] || 'My business').slice(0, 160), members: { create: { userId, role: 'owner' } } },
        select: { id: true },
      });
    } catch (e) {
      if (!isDup(e)) throw e;
      acc = await prisma.businessAccount.findUniqueOrThrow({ where: { ownerUserId: userId }, select: { id: true } });
    }
  }
  await prisma.organization.updateMany({
    where: { businessAccountId: null, OR: [{ legacyOwnerUserId: userId }, { createdById: userId, kind: 'business', memberships: { some: { userId, role: 'owner', status: 'active' } } }] },
    data: { businessAccountId: acc.id },
  });
  return acc.id;
}

/** The caller's role on an account, or null. The only way an account id from a browser is ever accepted. */
export async function accountRole(userId: string, accountId: string): Promise<'owner' | 'billing_admin' | null> {
  const m = await prisma.businessAccountMember.findUnique({ where: { accountId_userId: { accountId, userId } }, select: { role: true } });
  return m?.role === 'owner' || m?.role === 'billing_admin' ? m.role : null;
}
