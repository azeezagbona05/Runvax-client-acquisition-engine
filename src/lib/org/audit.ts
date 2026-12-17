import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;
export interface AuditInput { orgId: string; actorType: 'user' | 'system' | 'admin'; actorId?: string | null; action: string; targetType?: string; targetId?: string; meta?: Prisma.InputJsonValue; ip?: string | null }

/** Appends one row to the org's audit trail. Never put secrets or tokens in `meta`. */
export async function auditOrg(db: Db, a: AuditInput): Promise<void> {
  await db.orgAuditLog.create({
    data: { orgId: a.orgId, actorType: a.actorType, actorId: a.actorId?.slice(0, 40) ?? null, action: a.action.slice(0, 48), targetType: a.targetType?.slice(0, 24), targetId: a.targetId?.slice(0, 40), meta: a.meta, ip: a.ip?.slice(0, 45) ?? null },
  });
}
