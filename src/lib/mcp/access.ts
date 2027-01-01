import { prisma } from '@/lib/prisma';
import { orgRestriction } from '@/lib/business/entitlements';
import { atLeast, isRole, type Role } from '@/lib/org/roles';
import type { Actor } from '@/lib/crm/core/service';
import { resolveAccess } from '@/lib/crm/sales/access';
import { ToolError } from './errors';
import type { Session } from './oauth/tokens';

export interface OrgRef { id: string; name: string; role: Role }

/**
 * The organizations this connection can work in right now: shared by the person, not withdrawn, still active, still theirs, and still under
 * the Business Account they agreed to. Read on every call, so leaving a team or being removed takes effect at once.
 */
export async function reachableOrgs(s: Session): Promise<OrgRef[]> {
  const shared = await prisma.mcpConnectionOrg.findMany({ where: { connectionId: s.connectionId, revokedAt: null, org: { status: 'active', ...(s.accountId ? { businessAccountId: s.accountId } : {}) } }, select: { orgId: true } });
  const rows = await prisma.membership.findMany({ where: { userId: s.userId, status: 'active', orgId: { in: shared.map((x) => x.orgId) } }, select: { role: true, org: { select: { id: true, name: true } } }, orderBy: { joinedAt: 'asc' } });
  return rows.flatMap((r) => (isRole(r.role) ? [{ id: r.org.id, name: r.org.name, role: r.role }] : []));
}

/** Turns what the assistant asked for into a checked organization and role. The id it sends is only ever used to pick from the list above. */
export async function resolveActor(s: Session, asked: string | undefined, need: { minRole: Role; write: boolean }): Promise<{ actor: Actor; org: OrgRef }> {
  const orgs = await reachableOrgs(s);
  if (!orgs.length) throw new ToolError('org_unavailable', 'This connection has no organization it can use. The person needs to reconnect RUNVAX and choose one.');
  const org = asked ? orgs.find((o) => o.id === asked) : orgs.length === 1 ? orgs[0] : undefined;
  if (!org && asked) throw new ToolError('org_unavailable', 'That organization is not available to this connection. Call list_organizations to see which are.');
  if (!org) throw new ToolError('org_required', `Several organizations are connected. Ask the person which one, then pass organization_id: ${orgs.slice(0, 20).map((o) => `${o.name} (${o.id})`).join(', ')}.`);
  if (!atLeast(org.role, need.minRole)) throw new ToolError('forbidden', `The person's role in ${org.name} (${org.role}) does not allow this. It needs ${need.minRole} or above.`);
  if (need.write) { const why = await orgRestriction(org.id); if (why) throw new ToolError('plan_restricted', why); }
  return { org, actor: { orgId: org.id, userId: s.userId, role: org.role, access: await resolveAccess(org.id, s.userId, org.role) } };
}
