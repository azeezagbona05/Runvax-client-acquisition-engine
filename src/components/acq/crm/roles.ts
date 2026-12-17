/**
 * What each organization role may do in the CRM, for DISPLAY only (hiding controls that would be refused). The server decides; every one of these
 * is re-checked there (src/lib/crm/access.ts). Keep this table in step with docs/multitenant/permission-matrix.md.
 */
export type OrgRole = 'owner' | 'admin' | 'manager' | 'agent' | 'viewer';
export interface MeLike { role?: string; orgRole?: string; mode?: string }

export const ROLE_LABEL: Record<OrgRole, string> = { owner: 'Owner', admin: 'Admin', manager: 'Manager', agent: 'Agent', viewer: 'Viewer' };
export const ROLE_BLURB: Record<OrgRole, string> = {
  owner: 'Full access: team, integrations, billing and organization settings.',
  admin: 'Manages the team and integrations, and has full CRM access.',
  manager: 'Sees every contact, assigns them and runs sales operations. Does not manage the team.',
  agent: 'Works contacts assigned to you and unassigned ones. You can claim an unassigned contact or hand one of yours back.',
  viewer: 'Read-only. You can see unassigned contacts but cannot change anything.',
};

/** Old accounts report owner | admin | member; org mode reports the real role as `orgRole`. */
export function roleOf(me: MeLike): OrgRole {
  const r = me.orgRole ?? (me.role === 'member' ? 'agent' : me.role);
  return (['owner', 'admin', 'manager', 'agent', 'viewer'] as const).find((x) => x === r) ?? 'agent';
}
export function capsOf(me: MeLike) {
  const role = roleOf(me); const org = me.mode === 'org';
  return {
    role,
    canWrite: role !== 'viewer',
    canAssignAny: org ? role === 'owner' || role === 'admin' || role === 'manager' : role === 'owner' || role === 'admin',
    canManageTeam: role === 'owner' || role === 'admin',
    seesEverything: org ? role === 'owner' || role === 'admin' || role === 'manager' : true,
    fiveRoles: org,
  };
}
