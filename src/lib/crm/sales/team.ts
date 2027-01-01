/**
 * The sales team: who has which sales role, who reports to whom, and inviting people into a role. Membership itself stays where it always was
 * (src/lib/org): a sales role only adds to an agent or viewer, and is set together with their organization role so the two can never disagree.
 */
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { createTransporter } from '@/lib/email';
import { escapeHtml } from '@/lib/agents/html';
import { getAppName, getAppUrl } from '@/lib/url';
import { changeMemberRole } from '@/lib/org/members';
import { createInvitation } from '@/lib/org/invitations';
import { atLeast, grantableRoles, isRole, type Role } from '@/lib/org/roles';
import { sharedRateLimit } from '@/lib/sharedLimit';
import { CrmError, type Actor } from '../core/service';
import { cleanText, normEmail } from '../core/normalize';
import { missingTable } from './access';
import { ALL_PERMISSIONS, BASE_ROLES, BUILT_IN, builtIn, isPermission, PERMISSIONS, ROLE_DEFAULTS, SCOPES, within, type Permission } from './permissions';
import { adminOnly } from './route';
import { audit } from './sales';

type Tx = Prisma.TransactionClient;
const managerUp = (a: Actor) => { if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can see the team settings.'); };

/** What was picked in the role menu: an organization role by its own name, a ready-made sales role, or one the organization made. */
async function choice(orgId: string, v: unknown): Promise<{ role: Role; roleKey: string | null; name: string }> {
  if (isRole(v)) return { role: v, roleKey: null, name: BASE_ROLES.find((b) => b.role === v)!.name };
  const made = builtIn(String(v ?? ''));
  if (made) return { role: made.base, roleKey: made.key, name: made.name };
  const own = v ? await prisma.crmRole.findFirst({ where: { id: String(v), orgId } }) : null;
  if (!own) throw new CrmError(400, 'Choose a role.');
  return { role: own.base === 'viewer' ? 'viewer' : 'agent', roleKey: own.id, name: own.name };
}

export async function getTeam(a: Actor) {
  managerUp(a);
  const admin = a.role === 'owner' || a.role === 'admin';
  const [members, profiles, roles, invites, extra] = await Promise.all([
    prisma.membership.findMany({ where: { orgId: a.orgId }, orderBy: { joinedAt: 'asc' }, select: { userId: true, role: true, status: true, joinedAt: true, user: { select: { name: true, email: true } } } }),
    prisma.crmTeamProfile.findMany({ where: { orgId: a.orgId } }), prisma.crmRole.findMany({ where: { orgId: a.orgId }, orderBy: { name: 'asc' } }),
    admin ? prisma.invitation.findMany({ where: { orgId: a.orgId, status: 'pending' }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, email: true, role: true, expiresAt: true, createdAt: true } }) : [],
    admin ? prisma.crmTeamInvite.findMany({ where: { orgId: a.orgId } }) : [],
  ]);
  const nameOf = (role: string, key: string | null | undefined) => (key && !atLeast(role as Role, 'manager') ? builtIn(key)?.name ?? roles.find((r) => r.id === key)?.name : undefined) ?? BASE_ROLES.find((b) => b.role === role)?.name ?? role;
  return {
    me: a.userId, canManage: admin, grantable: grantableRoles(a.role),
    members: members.map((m) => { const p = profiles.find((x) => x.userId === m.userId), key = p?.roleKey && !atLeast(m.role as Role, 'manager') ? p.roleKey : null; return { userId: m.userId, name: m.user.name, email: m.user.email, status: m.status, joinedAt: m.joinedAt, role: m.role, choice: key ?? m.role, roleName: nameOf(m.role, key), reportsToId: p?.reportsToId ?? null }; }),
    invitations: invites.map((i) => { const x = extra.find((e) => e.invitationId === i.id); return { id: i.id, email: i.email, roleName: nameOf(i.role, x?.roleKey), choice: x?.roleKey ?? i.role, sentAt: x?.sentAt ?? null, createdAt: i.createdAt, expiresAt: i.expiresAt, expired: i.expiresAt < new Date() }; }),
    roles: { base: BASE_ROLES, ready: BUILT_IN.map((r) => ({ ...r, custom: false })), own: roles.map(roleView) },
    permissions: ALL_PERMISSIONS.map((key) => ({ key, ...PERMISSIONS[key] })), defaults: ROLE_DEFAULTS,
  };
}
const roleView = (r: { id: string; name: string; base: string; scope: string; permissions: unknown }) => ({ id: r.id, name: r.name, base: r.base, scope: r.scope, perms: (Array.isArray(r.permissions) ? r.permissions : []).filter(isPermission) as Permission[] });

/** Changes that touch records need a base that can change records; a viewer with "record sales" would be refused further down anyway. */
const NEEDS_AGENT: Permission[] = ['sales.create'];
export async function saveRole(a: Actor, id: string | null, p: { name?: unknown; base?: unknown; scope?: unknown; perms?: unknown }) {
  adminOnly(a, 'change roles');
  const was = id ? await prisma.crmRole.findFirst({ where: { id, orgId: a.orgId } }) : null;
  if (id && !was) throw new CrmError(404, 'Role not found');
  const name = cleanText(p.name ?? was?.name, 60); if (!name) throw new CrmError(400, 'Give the role a name.');
  if ([...BASE_ROLES.map((b) => b.name), ...BUILT_IN.map((b) => b.name)].some((n) => n.toLowerCase() === name.toLowerCase())) throw new CrmError(409, 'That name is already used by a ready-made role.');
  const base = (p.base ?? was?.base) === 'viewer' ? 'viewer' : 'agent', scope = SCOPES.find((s) => s === (p.scope ?? was?.scope)) ?? 'own';
  const perms = Array.from(new Set((Array.isArray(p.perms) ? p.perms : was ? roleView(was).perms : []).filter(isPermission)));
  if (!within(perms, a.access?.perms ?? new Set(ROLE_DEFAULTS[a.role].perms))) throw new CrmError(403, 'You cannot give a role more than you have yourself.');
  if (base === 'viewer' && perms.some((x) => NEEDS_AGENT.includes(x))) throw new CrmError(400, 'Somebody who records sales has to be able to change customers too. Choose "can change customers".');
  if (!id && (await prisma.crmRole.count({ where: { orgId: a.orgId } })) >= 30) throw new CrmError(409, 'You can have up to 30 roles of your own.');
  try {
    return await prisma.$transaction(async (tx) => {
      const r = id ? await tx.crmRole.update({ where: { id }, data: { name, base, scope, permissions: perms } }) : await tx.crmRole.create({ data: { orgId: a.orgId, name, base, scope, permissions: perms, createdById: a.userId } });
      // Its holders' organization role follows the base, so nobody keeps more than the role now gives.
      if (was && was.base !== base) { const holders = (await tx.crmTeamProfile.findMany({ where: { orgId: a.orgId, roleKey: id }, select: { userId: true } })).map((h) => h.userId); await tx.membership.updateMany({ where: { orgId: a.orgId, userId: { in: holders }, role: { in: ['viewer', 'agent'] } }, data: { role: base } }); }
      await audit(tx, a, 'crm.role.saved', { type: 'crm_role', id: r.id, name }, { ...(was ? { before: { base: was.base, scope: was.scope, permissions: roleView(was).perms } } : {}), after: { base, scope, permissions: perms } });
      return roleView(r);
    });
  } catch (e) { if ((e as { code?: string })?.code === 'P2002') throw new CrmError(409, 'You already have a role with that name.'); throw e; }
}
export async function deleteRole(a: Actor, id: string) {
  adminOnly(a, 'remove roles');
  await prisma.$transaction(async (tx) => {
    const r = await tx.crmRole.findFirst({ where: { id, orgId: a.orgId } }); if (!r) throw new CrmError(404, 'Role not found');
    const n = (await tx.crmTeamProfile.count({ where: { orgId: a.orgId, roleKey: id } })) + (await tx.crmTeamInvite.count({ where: { orgId: a.orgId, roleKey: id, sentAt: { gt: new Date(Date.now() - 8 * 86_400_000) } } }));
    if (n) throw new CrmError(409, `${n === 1 ? 'Somebody has' : `${n} people have`} this role. Give them another one first.`);
    await tx.crmRole.delete({ where: { id } });
    await audit(tx, a, 'crm.role.removed', { type: 'crm_role', id, name: r.name });
  });
}

export async function changeMember(a: Actor, userId: string, p: { choice?: unknown; reportsToId?: unknown }) {
  adminOnly(a, 'change the team');
  if (p.reportsToId !== undefined) await setReportsTo(a, userId, p.reportsToId ? String(p.reportsToId) : null);
  if (p.choice !== undefined) {
    const c = await choice(a.orgId, p.choice);
    const r = await changeMemberRole({ orgId: a.orgId, actorId: a.userId, actorRole: a.role, targetUserId: userId, role: c.role, salesRole: { key: c.roleKey, name: c.name } });
    if (!r.ok) throw new CrmError(r.code === 'NOT_FOUND' ? 404 : r.code === 'LAST_OWNER' ? 409 : r.code === 'INVALID_ROLE' ? 400 : 403, r.message);
  }
}
async function setReportsTo(a: Actor, userId: string, to: string | null) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Organization WHERE id = ${a.orgId} FOR UPDATE`; // two changes at once must not make a circle between them
    const here = await tx.membership.findMany({ where: { orgId: a.orgId, userId: { in: [userId, ...(to ? [to] : [])] } }, select: { userId: true, status: true } });
    if (!here.some((m) => m.userId === userId)) throw new CrmError(404, 'Member not found.');
    if (to && !here.some((m) => m.userId === to && m.status === 'active')) throw new CrmError(400, 'That person is not in this organization.');
    if (to) { // nobody can end up above themselves
      const up = new Map((await tx.crmTeamProfile.findMany({ where: { orgId: a.orgId, reportsToId: { not: null } }, select: { userId: true, reportsToId: true } })).map((p) => [p.userId, p.reportsToId!]));
      for (let x: string | undefined = to, i = 0; x && i < 500; x = up.get(x), i++) if (x === userId) throw new CrmError(409, 'That would make two people report to each other.');
    }
    await tx.crmTeamProfile.upsert({ where: { orgId_userId: { orgId: a.orgId, userId } }, create: { orgId: a.orgId, userId, reportsToId: to }, update: { reportsToId: to } });
    await audit(tx, a, 'crm.team.reports_to', { type: 'user', id: userId, name: 'Team member' }, { after: { reportsTo: to } });
  });
}

// ── Inviting ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Invites by email and sends the link. The link works once, for a week, and only for somebody signed in with that address. */
export async function inviteMember(a: Actor, p: { email?: unknown; choice?: unknown; reportsToId?: unknown }): Promise<{ invitationId: string; sent: boolean; joinUrl: string }> {
  adminOnly(a, 'invite people');
  const email = normEmail(p.email); if (!email) throw new CrmError(400, 'Enter a valid email address.');
  const c = await choice(a.orgId, p.choice), to = p.reportsToId ? String(p.reportsToId) : null;
  if (to && !(await prisma.membership.count({ where: { orgId: a.orgId, userId: to, status: 'active' } }))) throw new CrmError(400, 'That person is not in this organization.');
  if (!(await sharedRateLimit(`team-invite:${a.orgId}`, { maxRequests: 50, windowMs: 86_400_000 })).ok) throw new CrmError(429, 'Too many invitations today. Try again tomorrow.');
  const r = await createInvitation({ orgId: a.orgId, actorId: a.userId, actorRole: a.role, email, role: c.role });
  if (!r.ok) throw new CrmError(r.code === 'FORBIDDEN' ? 403 : r.code === 'ALREADY_MEMBER' ? 409 : r.code === 'PLAN_LIMIT' ? 402 : 400, r.message);
  await prisma.crmTeamInvite.create({ data: { invitationId: r.invitationId, orgId: a.orgId, roleKey: c.roleKey, reportsToId: to } });
  const joinUrl = `${getAppUrl()}/join?token=${r.token}`, sent = await mailInvite(a, email, c.name, joinUrl);
  if (sent) await prisma.crmTeamInvite.update({ where: { invitationId: r.invitationId }, data: { sentAt: new Date() } });
  return { invitationId: r.invitationId, sent, joinUrl };
}
async function mailInvite(a: Actor, to: string, role: string, url: string): Promise<boolean> {
  if (!(process.env.RESEND_API_KEY || process.env.SMTP_HOST)) return false;
  const [org, me] = await Promise.all([prisma.organization.findUnique({ where: { id: a.orgId }, select: { name: true } }), prisma.user.findUnique({ where: { id: a.userId }, select: { name: true } })]);
  const biz = (org?.name ?? 'A team').replace(/[\r\n]+/g, ' '), by = me?.name ? `${me.name} has` : 'You have been';
  try {
    await createTransporter().sendMail({ from: `"${getAppName()}" <${process.env.SMTP_FROM ?? process.env.SMTP_USER ?? 'no-reply@runvax.com'}>`, to, subject: `Join ${biz} on ${getAppName()}`,
      html: `<div style="font-family:system-ui,sans-serif;max-width:520px"><h2 style="margin:0 0 10px">Join ${escapeHtml(biz)}</h2><p>${me?.name ? `${escapeHtml(by)} invited you` : 'You have been invited'} to work with ${escapeHtml(biz)} on ${escapeHtml(getAppName())} as <strong>${escapeHtml(role)}</strong>.</p><p style="margin:16px 0"><a href="${escapeHtml(url)}" style="background:#6d28d9;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none">Accept the invitation</a></p><p style="color:#64748b;font-size:12px">The link works for 7 days, and only for ${escapeHtml(to)}. If you were not expecting this, you can ignore it.</p></div>` });
    return true;
  } catch { return false; }
}
/** Called inside the acceptance: the person gets the sales role they were invited to. */
export async function applyInvite(tx: Tx, inv: { id: string; orgId: string }, userId: string) {
  try {
    const x = await tx.crmTeamInvite.findUnique({ where: { invitationId: inv.id } });
    if (!x) return;
    const key = x.roleKey && (builtIn(x.roleKey) || (await tx.crmRole.count({ where: { id: x.roleKey, orgId: inv.orgId } }))) ? x.roleKey : null;
    const to = x.reportsToId && x.reportsToId !== userId && (await tx.membership.count({ where: { orgId: inv.orgId, userId: x.reportsToId } })) ? x.reportsToId : null;
    await tx.crmTeamProfile.upsert({ where: { orgId_userId: { orgId: inv.orgId, userId } }, create: { orgId: inv.orgId, userId, roleKey: key, reportsToId: to }, update: { roleKey: key, reportsToId: to } });
    await tx.crmTeamInvite.delete({ where: { invitationId: inv.id } });
  } catch (e) { if (!missingTable(e)) throw e; }
}
