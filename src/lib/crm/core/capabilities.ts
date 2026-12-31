import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

/** Change part of an organization's CRM settings without losing what somebody else saves at the same moment. */
export async function changeCapabilities(orgId: string, change: (now: Record<string, unknown>) => Prisma.InputJsonObject): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.crmProfile.upsert({ where: { orgId }, create: { orgId }, update: {} });
    await tx.$queryRaw`SELECT id FROM CrmProfile WHERE orgId = ${orgId} FOR UPDATE`;
    const now = ((await tx.crmProfile.findUniqueOrThrow({ where: { orgId } })).capabilities ?? {}) as Record<string, unknown>;
    await tx.crmProfile.update({ where: { orgId }, data: { capabilities: change(now) } });
  });
}
