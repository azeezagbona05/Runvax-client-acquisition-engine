import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { workspaceScope } from '@/lib/org/scope';
import type { CampaignUser } from '@/lib/campaignAuth';
import { recordAuditSafe, reqMeta, type AuditEvent } from './service';

export type RouteEvent = Omit<AuditEvent, 'orgId' | 'actorType' | 'actorId' | 'ip' | 'userAgent' | 'requestId'> & { actorType?: AuditEvent['actorType'] };

/**
 * Records what the signed-in person just did, from a route handler. The organization and the actor come from the server-side session
 * (never from the request body or headers the browser controls); request id, IP and browser come from the request itself.
 * Never throws: for changes that must not go unrecorded, call recordAudit(tx, …) inside the business transaction instead.
 */
export async function auditUser(req: NextRequest, u: Pick<CampaignUser, 'userId' | 'scope'>, e: RouteEvent): Promise<void> {
  try {
    const orgId = workspaceScope(await u.scope()).orgId;
    if (!orgId) return;
    await recordAuditSafe(prisma, { actorType: 'user', ...e, orgId, actorId: u.userId, ...reqMeta(req) });
  } catch { /* telemetry must never break the action */ }
}

/** Same as auditUser, for routes that already resolved the organization and user (CRM and prospecting guards). */
export async function auditOrgUser(req: { headers: { get(n: string): string | null } }, orgId: string, userId: string, e: RouteEvent): Promise<void> {
  try { await recordAuditSafe(prisma, { actorType: 'user', ...e, orgId, actorId: userId, ...reqMeta(req) }); } catch { /* never breaks the action */ }
}
