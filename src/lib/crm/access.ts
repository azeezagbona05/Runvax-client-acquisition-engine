import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireVerifiedUser } from '@/lib/requireUser';
import { ORG_COOKIE, ORG_HEADER, resolveOrgContext } from '@/lib/org/context';
import { orgScopedReads, personalOrgIdOf } from '@/lib/org/scope';
import { atLeast, isRole, type Role } from '@/lib/org/roles';
import { restrictedWrite } from '@/lib/business/entitlements';

/**
 * Team access for the CRM. Two modes, switched by ORG_SCOPED_READS (default off = the original behaviour, untouched):
 *
 *  legacy  A workspace belongs to one account (the owner: whoever owns the campaigns). A teammate matches an invitation by VERIFIED email.
 *          Roles owner / admin / member. A member can view the whole workspace.
 *  org     The workspace is the ACTIVE ORGANIZATION, resolved on the server from the person's memberships (never from a browser id).
 *          Roles owner / admin / manager / agent / viewer.
 *            owner, admin, manager  see every contact in the organization and may assign any contact to any member;
 *            agent, viewer          see only contacts assigned to them plus unassigned ones (never contacts assigned exclusively to someone else);
 *            viewer                 is read-only everywhere;
 *            owner, admin           also manage the team.
 *
 * `role` keeps the old vocabulary (owner | admin | member) because the CRM screens read it; `orgRole` is the real role.
 */
export type CrmRole = 'owner' | 'admin' | 'member';
export interface CrmContext {
  userId: string; ownerId: string; role: CrmRole; email: string; name: string | null;
  mode: 'legacy' | 'org';
  orgId: string | null;
  /** 'personal' = the organization that mirrors the legacy account workspace; only those are mirrored into the legacy team table. */
  orgKind: 'personal' | 'business';
  orgRole: Role;
  /** Filter for OutreachLead rows this person may see (organization + visibility). */
  leadWhere: Record<string, unknown>;
  /** Filter for LeadAssignment / CrmTask / CrmNote rows (they carry ownerId + orgId). */
  rowWhere: Record<string, unknown>;
}
export const ROLES = ['admin', 'member'] as const;
export const canManage = (r: CrmRole) => r === 'owner' || r === 'admin';
export const cleanMemberEmail = (s: unknown) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
export const MEMBER_EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;

/** May reassign any contact to anyone / edit anyone's task. Managers can in org mode; in legacy mode only owner and admin. */
export const canAssignAny = (c: Pick<CrmContext, 'mode' | 'orgRole' | 'role'>) => (c.mode === 'org' ? atLeast(c.orgRole, 'manager') : canManage(c.role));
/** May invite, re-role or remove teammates. */
export const canManageTeam = (c: Pick<CrmContext, 'orgRole'>) => atLeast(c.orgRole, 'admin');
/** Viewers are read-only. */
export const canWrite = (c: Pick<CrmContext, 'mode' | 'orgRole'>) => c.mode === 'legacy' || c.orgRole !== 'viewer';
export const seesAll = (c: Pick<CrmContext, 'mode' | 'orgRole'>) => c.mode === 'legacy' || atLeast(c.orgRole, 'manager');

/** Read-only members get this on every write route. */
export const denyViewer = (c: Pick<CrmContext, 'mode' | 'orgRole'>) => (canWrite(c) ? null : NextResponse.json({ error: 'Your role is read-only.' }, { status: 403 }));
/** A lead this person may see, by id. */
export const leadById = (c: Pick<CrmContext, 'leadWhere'>, id: string) => ({ AND: [{ id }, c.leadWhere] });
/** Tasks and notes: agents/viewers see theirs, unassigned ones, and those on contacts they can see. */
export const taskVisibility = (c: CrmContext) => (seesAll(c) ? {} : { OR: [{ leadId: null, OR: [{ assigneeId: c.userId }, { assigneeId: null }, { createdBy: c.userId }] }, { lead: c.leadWhere }] });

const legacyRole = (r: Role): CrmRole => (r === 'owner' ? 'owner' : r === 'admin' ? 'admin' : 'member');

/** What an agent/viewer may see: contacts nobody owns plus their own. */
export const visibilityFilter = (userId: string) => ({ OR: [{ assignment: { is: null } }, { assignment: { is: { assigneeId: userId } } }] });

/** Which workspace this user works in (legacy mode): own workspace if they own any campaign; otherwise the one they were invited to. */
export async function resolveWorkspace(userId: string): Promise<CrmContext | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true, emailVerified: true } });
  if (!u?.email) return null;
  const email = u.email.trim().toLowerCase();
  const base = { userId, email, name: u.name };
  const mk = async (ownerId: string, role: CrmRole): Promise<CrmContext> => ({
    ...base, ownerId, role, mode: 'legacy', orgId: await personalOrgIdOf(ownerId), orgKind: 'personal', orgRole: role === 'member' ? 'agent' : role,
    leadWhere: { userId: ownerId }, rowWhere: { ownerId },
  });

  if (await prisma.outreachCampaign.count({ where: { userId } }) > 0) return mk(userId, 'owner');

  let m = await prisma.crmMember.findFirst({ where: { userId, status: 'active' }, orderBy: { joinedAt: 'desc' } });
  if (!m && u.emailVerified) {
    const pending = await prisma.crmMember.findFirst({ where: { email, status: 'invited' }, orderBy: { invitedAt: 'desc' } });
    if (pending) m = await prisma.crmMember.update({ where: { id: pending.id }, data: { userId, status: 'active', joinedAt: new Date() } });
  }
  if (m) return mk(m.ownerId, m.role === 'admin' ? 'admin' : 'member');
  return mk(userId, 'owner');                                   // a new account: its own (empty) workspace
}

/** The active organization as a CRM workspace (org mode). */
export async function resolveOrgWorkspace(userId: string, req: NextRequest | null): Promise<CrmContext | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
  if (!u?.email) return null;
  const requested = req ? (req.headers.get(ORG_HEADER) ?? req.cookies.get(ORG_COOKIE)?.value ?? null) : null;
  const org = await resolveOrgContext(userId, requested);
  if (!org || !isRole(org.role)) return null;
  const owner = await prisma.membership.findFirst({ where: { orgId: org.orgId, role: 'owner', status: 'active' }, orderBy: { joinedAt: 'asc' }, select: { userId: true } });
  const ownerId = owner?.userId ?? userId;
  const personal = org.orgKind === 'personal';
  const visible = seesAll({ mode: 'org', orgRole: org.role }) ? [] : [visibilityFilter(userId)];
  return {
    userId, ownerId, role: legacyRole(org.role), email: u.email.trim().toLowerCase(), name: u.name, mode: 'org', orgId: org.orgId, orgKind: personal ? 'personal' : 'business', orgRole: org.role,
    // Personal organization: rows that predate organizations (orgId NULL) still belong to the account that owns them, so nothing vanishes mid-backfill.
    leadWhere: { AND: [{ OR: [{ orgId: org.orgId }, ...(personal ? [{ orgId: null, userId: ownerId }] : [])] }, ...visible] },
    rowWhere: { OR: [{ orgId: org.orgId }, ...(personal ? [{ orgId: null, ownerId }] : [])] },
  };
}

export async function requireCrm(req: NextRequest): Promise<{ ok: true; ctx: CrmContext } | { ok: false; response: NextResponse }> {
  const u = await requireVerifiedUser(req); if (!u.ok) return u;
  let ctx: CrmContext | null = null;
  if (orgScopedReads()) {
    try { ctx = await resolveOrgWorkspace(u.userId, req); }
    catch (e) { console.error('[crm] organization workspace unavailable, using the account workspace:', e instanceof Error ? e.message.slice(0, 120) : 'error'); }
  }
  ctx ??= await resolveWorkspace(u.userId);
  if (!ctx) return { ok: false, response: NextResponse.json({ error: 'Your account has no email address.' }, { status: 400 }) };
  const blocked = await restrictedWrite(req.method, ctx.orgId);
  if (blocked) return { ok: false, response: blocked };
  return { ok: true, ctx };
}

export interface WorkspaceUser { id: string; name: string | null; email: string; role: CrmRole; orgRole: Role }

/** Everyone who may be assigned work in this workspace. */
export async function workspaceUsers(ctx: Pick<CrmContext, 'ownerId' | 'mode' | 'orgId'>): Promise<WorkspaceUser[]> {
  if (ctx.mode === 'org' && ctx.orgId) {
    const ms = await prisma.membership.findMany({ where: { orgId: ctx.orgId, status: 'active' }, select: { role: true, user: { select: { id: true, name: true, email: true } } }, orderBy: { joinedAt: 'asc' } });
    return ms.filter((m) => isRole(m.role)).map((m) => ({ id: m.user.id, name: m.user.name, email: m.user.email ?? '', role: legacyRole(m.role as Role), orgRole: m.role as Role }));
  }
  const ownerId = ctx.ownerId;
  const [owner, members] = await Promise.all([
    prisma.user.findUnique({ where: { id: ownerId }, select: { id: true, name: true, email: true } }),
    prisma.crmMember.findMany({ where: { ownerId, status: 'active', userId: { not: null } }, select: { userId: true, role: true } }),
  ]);
  const users = members.length ? await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId as string) } }, select: { id: true, name: true, email: true } }) : [];
  return [
    ...(owner ? [{ id: owner.id, name: owner.name, email: owner.email ?? '', role: 'owner' as CrmRole, orgRole: 'owner' as Role }] : []),
    ...users.map((x) => { const r = members.find((m) => m.userId === x.id)?.role === 'admin' ? 'admin' : 'member'; return { id: x.id, name: x.name, email: x.email ?? '', role: r as CrmRole, orgRole: (r === 'admin' ? 'admin' : 'agent') as Role }; }),
  ];
}
