import { prisma } from '@/lib/prisma';
import { recordAuditSafe } from '@/lib/audit/service';
import { atLeast, isRole, type Role } from '@/lib/org/roles';
import { cleanScopes } from './scopes';

/** The organizations a person may share, grouped by the Business Account that owns them. A connection covers one group only. */
export interface ShareableOrg { id: string; name: string; role: Role; kind: string }
export interface ShareableGroup { key: string; accountId: string | null; name: string; orgs: ShareableOrg[] }

export async function shareableGroups(userId: string): Promise<ShareableGroup[]> {
  const rows = await prisma.membership.findMany({ where: { userId, status: 'active', org: { status: 'active' } }, orderBy: { joinedAt: 'asc' }, select: { role: true, org: { select: { id: true, name: true, kind: true, businessAccountId: true } } } });
  const ids = Array.from(new Set(rows.map((r) => r.org.businessAccountId).filter((x): x is string => !!x)));
  const names = new Map((await prisma.businessAccount.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((a) => [a.id, a.name]));
  const groups = new Map<string, ShareableGroup>();
  for (const { role, org } of rows) {
    if (!isRole(role)) continue;
    // A workspace not yet attached to an account stands on its own rather than being lumped in with somebody else's.
    const key = org.businessAccountId ?? `org:${org.id}`;
    const g = groups.get(key) ?? { key, accountId: org.businessAccountId, name: (org.businessAccountId && names.get(org.businessAccountId)) || org.name, orgs: [] };
    g.orgs.push({ id: org.id, name: org.name, role, kind: org.kind });
    groups.set(key, g);
  }
  return Array.from(groups.values());
}

/** Saves what the person agreed to. The organizations are checked against their memberships here, whatever the browser sent. */
export async function createConnection(p: { userId: string; clientId: string; clientName: string; clientHost: string; orgIds: string[]; scopes: string[] }): Promise<{ id: string } | { error: string }> {
  const scopes = cleanScopes(p.scopes), want = Array.from(new Set(p.orgIds));
  if (!scopes.length) return { error: 'Choose at least one permission.' };
  if (!want.length) return { error: 'Choose at least one organization.' };
  const group = (await shareableGroups(p.userId)).find((g) => want.every((id) => g.orgs.some((o) => o.id === id)));
  if (!group) return { error: 'Choose organizations from one Business Account that you belong to.' };
  const c = await prisma.mcpConnection.create({
    data: { userId: p.userId, clientId: p.clientId, clientName: p.clientName, clientHost: p.clientHost.slice(0, 120), businessAccountId: group.accountId, scopes, orgs: { create: want.map((orgId) => ({ orgId })) } },
    select: { id: true },
  });
  await prisma.mcpClient.updateMany({ where: { clientId: p.clientId }, data: { lastUsedAt: new Date() } });
  for (const orgId of want) await recordAuditSafe(prisma, { orgId, actorType: 'user', actorId: p.userId, action: 'mcp.connected', targetType: 'mcp_connection', targetId: c.id, targetName: p.clientName, meta: { scopes, sentTo: p.clientHost } });
  return c;
}

/** Ends a connection at once: every token goes, and the next call is refused. */
export async function revokeConnection(id: string, byUserId: string | null, reason: string): Promise<boolean> {
  const r = await prisma.mcpConnection.updateMany({ where: { id, status: { not: 'revoked' } }, data: { status: 'revoked', revokedAt: new Date(), revokedById: byUserId, revokedReason: reason } });
  await prisma.mcpToken.deleteMany({ where: { connectionId: id } });
  if (!r.count) return false;
  const c = await prisma.mcpConnection.findUnique({ where: { id }, select: { clientName: true, orgs: { where: { revokedAt: null }, select: { orgId: true } } } });
  for (const o of c?.orgs ?? []) await recordAuditSafe(prisma, { orgId: o.orgId, actorType: byUserId ? 'user' : 'system', actorId: byUserId, action: 'mcp.revoked', targetType: 'mcp_connection', targetId: id, targetName: c?.clientName, meta: { reason } });
  return true;
}

/** An organization's owner or admin takes the organization out of somebody's connection. The person keeps their other organizations. */
export async function withdrawOrg(connectionId: string, orgId: string, byUserId: string): Promise<boolean> {
  const r = await prisma.mcpConnectionOrg.updateMany({ where: { connectionId, orgId, revokedAt: null, connection: { status: 'active' } }, data: { revokedAt: new Date(), revokedById: byUserId } });
  if (!r.count) return false;
  const c = await prisma.mcpConnection.findUnique({ where: { id: connectionId }, select: { clientName: true } });
  await recordAuditSafe(prisma, { orgId, actorType: 'user', actorId: byUserId, action: 'mcp.org_withdrawn', targetType: 'mcp_connection', targetId: connectionId, targetName: c?.clientName });
  if (!(await prisma.mcpConnectionOrg.count({ where: { connectionId, revokedAt: null } }))) await revokeConnection(connectionId, byUserId, 'no_organizations');
  return true;
}

const shape = { id: true, userId: true, clientName: true, clientHost: true, scopes: true, createdAt: true, lastUsedAt: true, orgs: { where: { revokedAt: null }, select: { org: { select: { id: true, name: true } } } } } as const;

/** What the settings page shows. Tokens never leave the server; nothing here is derived from one. */
export async function settingsView(userId: string, orgId: string, role: Role) {
  const admin = atLeast(role, 'admin');
  const [mine, others] = await Promise.all([
    prisma.mcpConnection.findMany({ where: { userId, status: 'active' }, orderBy: { createdAt: 'desc' }, take: 50, select: shape }),
    admin ? prisma.mcpConnection.findMany({ where: { userId: { not: userId }, status: 'active', orgs: { some: { orgId, revokedAt: null } } }, orderBy: { createdAt: 'desc' }, take: 100, select: shape }) : [],
  ]);
  // Own calls everywhere; an admin also sees everybody's calls in the selected organization.
  const calls = await prisma.mcpCallLog.findMany({ where: admin ? { OR: [{ userId }, { orgId }] } : { userId }, orderBy: { at: 'desc' }, take: 50 });
  const people = new Map((await prisma.user.findMany({ where: { id: { in: Array.from(new Set([...others.map((c) => c.userId), ...calls.map((c) => c.userId)])) } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u.name || u.email || 'A team member']));
  const orgs = new Map((await prisma.organization.findMany({ where: { id: { in: Array.from(new Set(calls.map((c) => c.orgId).filter((x): x is string => !!x))) } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  const present = (c: (typeof mine)[number], own: boolean) => ({
    id: c.id, app: c.clientName, sentTo: c.clientHost, scopes: cleanScopes(c.scopes), createdAt: c.createdAt, lastUsedAt: c.lastUsedAt, person: own ? null : people.get(c.userId) ?? 'A team member',
    // An admin of this organization has no business knowing which other organizations a colleague shares.
    organizations: c.orgs.map((o) => o.org).filter((o) => own || o.id === orgId),
  });
  return {
    admin, mine: mine.map((c) => present(c, true)), others: others.map((c) => present(c, false)),
    activity: calls.map((c) => ({ id: String(c.id), app: c.clientName, person: c.userId === userId ? 'You' : people.get(c.userId) ?? 'A team member', organization: c.orgId ? orgs.get(c.orgId) ?? null : null, tool: c.tool, action: c.action, status: c.status, error: c.error, ms: c.ms, at: c.at })),
  };
}
