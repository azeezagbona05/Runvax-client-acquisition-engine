import { prisma } from '@/lib/prisma';
import { recordAuditSafe, reqMeta, type AuditEvent } from './service';

type RouteEvent = Omit<AuditEvent, 'orgId' | 'actorType' | 'actorId' | 'ip' | 'userAgent' | 'requestId'>;

/**
 * Account-level events (sign-in, password) belong to the person, not one organization, so they are filed in each organization
 * they are an active member of. Fire-and-forget safe; capped so a person in many organizations cannot multiply writes.
 */
export async function auditAccount(userId: string, e: RouteEvent, req?: { headers: { get(n: string): string | null } }): Promise<void> {
  try {
    const ms = await prisma.membership.findMany({ where: { userId, status: 'active', org: { status: 'active' } }, select: { orgId: true }, take: 10 });
    const m = req ? reqMeta(req) : {};
    for (const x of ms) await recordAuditSafe(prisma, { actorType: 'user', ...e, orgId: x.orgId, actorId: userId, ...m });
  } catch { /* never breaks sign-in */ }
}
