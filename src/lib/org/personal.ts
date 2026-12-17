import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from './audit';
import { freeSlug } from './slug';

type Db = PrismaClient | Prisma.TransactionClient;
const isDup = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/**
 * The personal organization of an existing account: same person, same data, now with an org to hang it on.
 * Idempotent and race-safe: `legacyOwnerUserId` is unique, so two concurrent callers end up with ONE org.
 */
export async function ensurePersonalOrg(userId: string, db: PrismaClient = prisma): Promise<{ orgId: string; created: boolean } | null> {
  const found = await db.organization.findUnique({ where: { legacyOwnerUserId: userId }, select: { id: true } });
  if (found) { await ensureOwnerMembership(db, found.id, userId); return { orgId: found.id, created: false }; }

  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } });
  if (!user) return null;
  const label = user.name?.trim() || user.email?.split('@')[0] || 'my';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const orgId = await db.$transaction(async (tx) => {
        const org = await tx.organization.create({
          data: { name: `${label}'s workspace`.slice(0, 160), slug: await freeSlug(tx, label), kind: 'personal', legacyOwnerUserId: userId, createdById: userId },
          select: { id: true },
        });
        await tx.membership.create({ data: { orgId: org.id, userId, role: 'owner' } });
        await tx.organizationSettings.create({ data: { orgId: org.id, businessName: user.name ?? null } });
        await auditOrg(tx, { orgId: org.id, actorType: 'system', action: 'org.personal_created', targetType: 'user', targetId: userId });
        return org.id;
      });
      return { orgId, created: true };
    } catch (e) {
      if (!isDup(e)) throw e;
      // Either another caller won the race (legacyOwnerUserId) or the slug was taken a moment ago: look again, else retry with a new slug.
      const again = await db.organization.findUnique({ where: { legacyOwnerUserId: userId }, select: { id: true } });
      if (again) return { orgId: again.id, created: false };
    }
  }
  throw new Error('could not create a personal organization');
}

async function ensureOwnerMembership(db: Db, orgId: string, userId: string) {
  await db.membership.upsert({ where: { orgId_userId: { orgId, userId } }, create: { orgId, userId, role: 'owner' }, update: {} });
}
