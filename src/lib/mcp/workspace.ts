import { prisma } from '@/lib/prisma';
import type { Actor } from '@/lib/crm/core/service';
import { buildScope, orgScopedReads, type OwnerScope } from '@/lib/org/scope';

/**
 * The campaign and AI Workforce data one call may see: always limited to the organization the call was checked for. While the app itself
 * still shows people only their own campaigns (ORG_SCOPED_READS off), so does this: a connected assistant never sees more than the screens.
 */
export async function workspaceOf(actor: Actor): Promise<OwnerScope> {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: actor.orgId }, select: { kind: true, legacyOwnerUserId: true } });
  const s = buildScope(actor.userId, { orgId: actor.orgId, orgKind: org.kind, role: actor.role, foreign: org.kind === 'personal' && org.legacyOwnerUserId !== actor.userId }, true);
  if (orgScopedReads()) return s;
  const own = (w: Record<string, unknown>) => ({ AND: [w, { userId: actor.userId }] });
  return { ...s, where: own(s.where), leadWhere: own(s.leadWhere) };
}
