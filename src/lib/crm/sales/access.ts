/**
 * Works out what one person may do in one organization, from the database, on every request. Nothing here is taken from the browser.
 * Owners, admins and managers use their role's defaults; agents and viewers may also have a sales role (ready-made or the organization's own).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast, type Role } from '@/lib/org/roles';
import { builtIn, isPermission, ROLE_DEFAULTS, SCOPES, type Permission, type Scope } from './permissions';

export interface Access {
  perms: ReadonlySet<Permission>;
  scope: Scope;
  /** Whose records they see when they do not see everything: themselves, and for a team lead the people who report to them. */
  team: string[];
  /** Whether records assigned to nobody are shown to them too. */
  unassigned: boolean;
  roleKey: string | null;
  roleName: string | null;
}

/** The sales tables are not in this database yet (the code went out before its migration): everybody keeps what their role always had. */
export const missingTable = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2021' || e.code === 'P2022' || (e.code === 'P2010' && ['1146', '1054'].includes(String(e.meta?.code))));
const defaults = (userId: string, role: Role): Access => ({ perms: new Set(ROLE_DEFAULTS[role].perms), scope: ROLE_DEFAULTS[role].scope, team: [userId], unassigned: true, roleKey: null, roleName: null });

export async function resolveAccess(orgId: string, userId: string, role: Role): Promise<Access> {
  const base = defaults(userId, role);
  if (atLeast(role, 'manager')) return base;
  try {
    const [profile, settings] = await Promise.all([
      prisma.crmTeamProfile.findUnique({ where: { orgId_userId: { orgId, userId } }, select: { roleKey: true } }),
      prisma.crmSalesSettings.findUnique({ where: { orgId }, select: { strictAssignment: true } }),
    ]);
    base.unassigned = !settings?.strictAssignment;
    const key = profile?.roleKey;
    if (!key) return base;
    const made = builtIn(key), own = made ? null : await prisma.crmRole.findFirst({ where: { id: key, orgId } });
    if (!made && !own) return base; // the role was removed: back to the defaults, never to more
    const scope = made?.scope ?? SCOPES.find((s) => s === own!.scope) ?? 'own';
    const perms = made?.perms ?? (Array.isArray(own!.permissions) ? (own!.permissions as unknown[]).filter(isPermission) : []);
    const team = scope === 'team' ? await reports(orgId, userId) : [userId];
    return { perms: new Set(perms), scope, team, unassigned: base.unassigned, roleKey: key, roleName: made?.name ?? own!.name };
  } catch (e) { if (missingTable(e)) return base; throw e; }
}

/** The person and everyone who reports to them, directly or further down. */
async function reports(orgId: string, userId: string): Promise<string[]> {
  const rows = await prisma.crmTeamProfile.findMany({ where: { orgId, reportsToId: { not: null } }, select: { userId: true, reportsToId: true } });
  const out = [userId];
  for (let i = 0; i < out.length; i++) for (const r of rows) if (r.reportsToId === out[i] && !out.includes(r.userId)) out.push(r.userId);
  return out;
}
