/**
 * Organization core on a REAL disposable MySQL: personal orgs, who counts as a member, the "never trust a client org id" rule,
 * roles and the last-owner guard, single-use invitations, and the resumable backfill.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_org_a' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireUser: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { ensurePersonalOrg } from '@/lib/org/personal';
import { resolveOrgContext, requireOrg } from '@/lib/org/context';
import { changeMemberRole, removeMember } from '@/lib/org/members';
import { createInvitation, acceptInvitation, revokeInvitation } from '@/lib/org/invitations';
import { backfillPersonalOrgs, JOB } from '@/lib/org/backfill';
import { can, grantableRoles } from '@/lib/org/roles';
import { POST as switchOrg } from '@/app/api/orgs/switch/route';
import { GET as listMembers } from '@/app/api/orgs/members/route';

const A = 'u_org_a', B = 'u_org_b', C = 'u_org_c';
const ids = [A, B, C];

async function wipe() {
  await prisma.$executeRawUnsafe('DELETE FROM `OrgAuditLog`');
  await prisma.$executeRawUnsafe('DELETE FROM `CrmMember`');
  await prisma.$executeRawUnsafe('DELETE FROM `Invitation`');
  await prisma.$executeRawUnsafe('DELETE FROM `OrganizationSettings`');
  await prisma.$executeRawUnsafe('DELETE FROM `Membership`');
  await prisma.$executeRawUnsafe('DELETE FROM `Organization`');
  await prisma.$executeRawUnsafe('DELETE FROM `BackfillCheckpoint`');
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'u_org_%');
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'u_bf_%');
}
const mkUser = (id: string, verified = true) => prisma.user.create({ data: { id, email: `${id}@org.test`, name: id, emailVerified: verified ? new Date() : null } });
const biz = async (ownerId: string, name = 'Biz') => {
  const o = await prisma.organization.create({ data: { name, slug: `${name.toLowerCase()}-${Math.random().toString(36).slice(2, 7)}`, kind: 'business', createdById: ownerId } });
  await prisma.membership.create({ data: { orgId: o.id, userId: ownerId, role: 'owner' } });
  return o.id;
};

beforeEach(async () => { await wipe(); for (const id of ids) await mkUser(id); authed.userId = A; });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('roles', () => {
  it('higher roles include lower ones and admins cannot mint owners or admins', () => {
    expect(can('owner', 'billing.manage')).toBe(true);
    expect(can('admin', 'billing.manage')).toBe(false);
    expect(can('agent', 'member.invite')).toBe(false);
    expect(grantableRoles('admin')).not.toContain('owner');
    expect(grantableRoles('admin')).not.toContain('admin');
    expect(grantableRoles('agent')).toEqual([]);
  });
});

describe('personal organization', () => {
  it('creates one org with an owner membership, settings and an audit row', async () => {
    const r = await ensurePersonalOrg(A);
    expect(r?.created).toBe(true);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: r!.orgId }, include: { memberships: true, settings: true } });
    expect(org.kind).toBe('personal');
    expect(org.legacyOwnerUserId).toBe(A);
    expect(org.memberships).toMatchObject([{ userId: A, role: 'owner' }]);
    expect(org.settings).not.toBeNull();
    expect(await prisma.orgAuditLog.count({ where: { orgId: org.id, action: 'org.personal_created' } })).toBe(1);
  });

  it('is idempotent, and concurrent callers end up with exactly one org', async () => {
    const rs = await Promise.all(Array.from({ length: 8 }, () => ensurePersonalOrg(B)));
    expect(new Set(rs.map((r) => r!.orgId)).size).toBe(1);
    expect(await prisma.organization.count({ where: { legacyOwnerUserId: B } })).toBe(1);
    expect(await prisma.membership.count({ where: { userId: B } })).toBe(1);
  });

  it('gives two people with the same name different slugs; unknown user returns null', async () => {
    await prisma.user.update({ where: { id: B }, data: { name: 'Sam' } });
    await prisma.user.update({ where: { id: C }, data: { name: 'Sam' } });
    const [x, y] = await Promise.all([ensurePersonalOrg(B), ensurePersonalOrg(C)]);
    const slugs = await prisma.organization.findMany({ where: { id: { in: [x!.orgId, y!.orgId] } }, select: { slug: true } });
    expect(new Set(slugs.map((s) => s.slug)).size).toBe(2);
    expect(await ensurePersonalOrg('nobody')).toBeNull();
  });
});

describe('active organization is never taken on trust', () => {
  it('falls back to the personal org for an id the user does not belong to', async () => {
    const foreign = await biz(B, 'Foreign');
    const ctx = await resolveOrgContext(A, foreign);
    expect(ctx!.orgId).not.toBe(foreign);
    expect(ctx!.orgKind).toBe('personal');
    expect(ctx!.role).toBe('owner');
  });
  it('honours an org the user is an active member of, with that membership role', async () => {
    const org = await biz(B, 'Team');
    await prisma.membership.create({ data: { orgId: org, userId: A, role: 'viewer' } });
    expect(await resolveOrgContext(A, org)).toMatchObject({ orgId: org, role: 'viewer' });
  });
  it('ignores a suspended membership and a suspended organization', async () => {
    const org = await biz(B, 'Team');
    const m = await prisma.membership.create({ data: { orgId: org, userId: A, role: 'admin' } });
    await prisma.membership.update({ where: { id: m.id }, data: { status: 'suspended' } });
    expect((await resolveOrgContext(A, org))!.orgId).not.toBe(org);
    await prisma.membership.update({ where: { id: m.id }, data: { status: 'active' } });
    await prisma.organization.update({ where: { id: org }, data: { status: 'suspended' } });
    expect((await resolveOrgContext(A, org))!.orgId).not.toBe(org);
  });
  it('requireOrg uses the header only when valid, and enforces the minimum role', async () => {
    const org = await biz(B, 'Team');
    await prisma.membership.create({ data: { orgId: org, userId: A, role: 'agent' } });
    const mk = (h: Record<string, string>) => new NextRequest('http://localhost/x', { headers: h });
    const ok = await requireOrg(mk({ 'x-org-id': org }));
    expect(ok.ok && ok.ctx.orgId).toBe(org);
    const denied = await requireOrg(mk({ 'x-org-id': org }), { minRole: 'admin' });
    expect(denied.ok).toBe(false);
    expect(!denied.ok && denied.response.status).toBe(403);
    authed.userId = null;
    const out = await requireOrg(mk({}));
    expect(!out.ok && out.response.status).toBe(401);
  });
  it('the switch route refuses an org you are not in and sets the cookie for one you are', async () => {
    const mine = (await ensurePersonalOrg(A))!.orgId;
    const foreign = await biz(B, 'Foreign');
    const post = (orgId: string) => switchOrg(new NextRequest('http://localhost/api/orgs/switch', { method: 'POST', body: JSON.stringify({ orgId }) }));
    expect((await post(foreign)).status).toBe(403);
    const ok = await post(mine);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toContain('rvx_org=');
  });
  it('members list shows only the active org even if another is requested', async () => {
    const foreign = await biz(B, 'Foreign');
    const r = await listMembers(new NextRequest('http://localhost/api/orgs/members', { headers: { 'x-org-id': foreign } }));
    const body = await r.json();
    expect(body.members.map((m: { userId: string }) => m.userId)).toEqual([A]);
  });
});

describe('members', () => {
  it('protects the last owner (demote, remove, leave) and allows it once there are two', async () => {
    const org = await biz(A);
    expect(await changeMemberRole({ orgId: org, actorId: A, actorRole: 'owner', targetUserId: A, role: 'admin' })).toMatchObject({ ok: false, code: 'LAST_OWNER' });
    expect(await removeMember({ orgId: org, actorId: A, actorRole: 'owner', targetUserId: A })).toMatchObject({ ok: false, code: 'LAST_OWNER' });
    await prisma.membership.create({ data: { orgId: org, userId: B, role: 'owner' } });
    expect((await removeMember({ orgId: org, actorId: A, actorRole: 'owner', targetUserId: A })).ok).toBe(true);
  });
  it('two owners demoting each other at once cannot leave the org ownerless', async () => {
    const org = await biz(A);
    await prisma.membership.create({ data: { orgId: org, userId: B, role: 'owner' } });
    await Promise.all([
      changeMemberRole({ orgId: org, actorId: A, actorRole: 'owner', targetUserId: B, role: 'agent' }),
      changeMemberRole({ orgId: org, actorId: B, actorRole: 'owner', targetUserId: A, role: 'agent' }),
    ]);
    expect(await prisma.membership.count({ where: { orgId: org, role: 'owner' } })).toBeGreaterThanOrEqual(1);
  });
  it('an admin cannot promote to owner, touch an owner, or remove one', async () => {
    const org = await biz(A);
    await prisma.membership.create({ data: { orgId: org, userId: B, role: 'admin' } });
    await prisma.membership.create({ data: { orgId: org, userId: C, role: 'agent' } });
    expect(await changeMemberRole({ orgId: org, actorId: B, actorRole: 'admin', targetUserId: C, role: 'owner' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await changeMemberRole({ orgId: org, actorId: B, actorRole: 'admin', targetUserId: A, role: 'agent' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await removeMember({ orgId: org, actorId: B, actorRole: 'admin', targetUserId: A })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect((await changeMemberRole({ orgId: org, actorId: B, actorRole: 'admin', targetUserId: C, role: 'manager' })).ok).toBe(true);
  });
  it('a member cannot remove anyone else but can leave', async () => {
    const org = await biz(A);
    await prisma.membership.create({ data: { orgId: org, userId: B, role: 'agent' } });
    await prisma.membership.create({ data: { orgId: org, userId: C, role: 'agent' } });
    expect(await removeMember({ orgId: org, actorId: B, actorRole: 'agent', targetUserId: C })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect((await removeMember({ orgId: org, actorId: B, actorRole: 'agent', targetUserId: B })).ok).toBe(true);
  });
});

describe('invitations', () => {
  const invite = (org: string, email: string, role = 'agent') => createInvitation({ orgId: org, actorId: A, actorRole: 'owner', email, role });

  it('stores only a hash, and the invited verified user can join exactly once', async () => {
    const org = await biz(A);
    const inv = await invite(org, `${B}@org.test`);
    expect(inv.ok).toBe(true);
    if (!inv.ok) return;
    const row = await prisma.invitation.findUniqueOrThrow({ where: { id: inv.invitationId } });
    expect(JSON.stringify(row)).not.toContain(inv.token);
    const r = await acceptInvitation({ userId: B, token: inv.token });
    expect(r).toMatchObject({ ok: true, orgId: org, role: 'agent' });
    expect(await acceptInvitation({ userId: B, token: inv.token })).toMatchObject({ ok: false, code: 'ALREADY_USED' });
    expect(await prisma.membership.count({ where: { orgId: org, userId: B } })).toBe(1);
  });
  it('someone else holding the link cannot use it, nor can an unverified account', async () => {
    const org = await biz(A);
    const inv = await invite(org, `${B}@org.test`);
    if (!inv.ok) throw new Error('setup');
    expect(await acceptInvitation({ userId: C, token: inv.token })).toMatchObject({ ok: false, code: 'EMAIL_MISMATCH' });
    await prisma.user.update({ where: { id: B }, data: { emailVerified: null } });
    expect(await acceptInvitation({ userId: B, token: inv.token })).toMatchObject({ ok: false, code: 'EMAIL_MISMATCH' });
    expect(await prisma.membership.count({ where: { orgId: org, userId: B } })).toBe(0);
  });
  it('concurrent accepts create one membership', async () => {
    const org = await biz(A);
    const inv = await invite(org, `${B}@org.test`);
    if (!inv.ok) throw new Error('setup');
    const rs = await Promise.all(Array.from({ length: 5 }, () => acceptInvitation({ userId: B, token: inv.token })));
    expect(rs.filter((r) => r.ok).length).toBe(1);
    expect(await prisma.membership.count({ where: { orgId: org, userId: B } })).toBe(1);
  });
  it('rejects expired and revoked invitations and unknown tokens', async () => {
    const org = await biz(A);
    const a = await invite(org, `${B}@org.test`);
    if (!a.ok) throw new Error('setup');
    await prisma.invitation.update({ where: { id: a.invitationId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await acceptInvitation({ userId: B, token: a.token })).toMatchObject({ ok: false, code: 'EXPIRED' });
    const c = await invite(org, `${C}@org.test`);
    if (!c.ok) throw new Error('setup');
    expect((await revokeInvitation({ orgId: org, actorId: A, invitationId: c.invitationId })).ok).toBe(true);
    expect(await acceptInvitation({ userId: C, token: c.token })).toMatchObject({ ok: false, code: 'REVOKED' });
    expect(await acceptInvitation({ userId: C, token: 'nope' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
  it('re-inviting replaces the earlier link; roles are capped by the actor; members are not invited twice', async () => {
    const org = await biz(A);
    const first = await invite(org, `${B}@org.test`);
    const second = await invite(org, `${B}@org.test`);
    if (!first.ok || !second.ok) throw new Error('setup');
    expect(await acceptInvitation({ userId: B, token: first.token })).toMatchObject({ ok: false, code: 'REVOKED' });
    expect((await acceptInvitation({ userId: B, token: second.token })).ok).toBe(true);
    expect(await invite(org, `${B}@org.test`)).toMatchObject({ ok: false, code: 'ALREADY_MEMBER' });
    expect(await createInvitation({ orgId: org, actorId: B, actorRole: 'admin', email: 'x@y.test', role: 'owner' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await invite(org, 'not-an-email')).toMatchObject({ ok: false, code: 'INVALID_EMAIL' });
  });
});

describe('personal-org backfill', () => {
  const seed = async (n: number) => { for (let i = 0; i < n; i++) await prisma.user.create({ data: { id: `u_bf_${String(i).padStart(3, '0')}`, email: `bf${i}@org.test` } }); };
  const totalUsers = () => prisma.user.count();

  it('dry run changes nothing', async () => {
    await seed(5);
    const r = await backfillPersonalOrgs({ dryRun: true });
    expect(r.created).toBe(await totalUsers());
    expect(await prisma.organization.count()).toBe(0);
    expect(await prisma.backfillCheckpoint.count()).toBe(0);
  });
  it('is resumable: partial runs checkpoint, a later run finishes, and re-running creates nothing', async () => {
    await seed(7);
    const total = await totalUsers();
    const p1 = await backfillPersonalOrgs({ dryRun: false, batchSize: 3, maxBatches: 1 });
    expect(p1.done).toBe(false);
    expect((await prisma.backfillCheckpoint.findUniqueOrThrow({ where: { job: JOB } })).cursor).toBe(p1.cursor);
    const p2 = await backfillPersonalOrgs({ dryRun: false, batchSize: 3, maxBatches: 1000 });
    expect(p2.done).toBe(true);
    expect(await prisma.organization.count({ where: { kind: 'personal' } })).toBe(total);
    const again = await backfillPersonalOrgs({ dryRun: false, restart: true });
    expect(again.created).toBe(0);
    expect(again.existing).toBe(total);
    expect((await prisma.backfillCheckpoint.findUniqueOrThrow({ where: { job: JOB } })).status).toBe('done');
  });
  it('one failing user does not stop the rest', async () => {
    await seed(4);
    const real = prisma.organization.create.bind(prisma.organization);
    void real;
    const spy = vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('boom') as never);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await backfillPersonalOrgs({ dryRun: false });
    spy.mockRestore();
    expect(r.failed).toBe(1);
    expect(r.created).toBe((await totalUsers()) - 1);
    const fix = await backfillPersonalOrgs({ dryRun: false, restart: true });
    expect(fix.created).toBe(1);
  });
});
