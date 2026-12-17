/**
 * Rollback safety for team invitations: whatever happens in organization mode must remain valid if ORG_SCOPED_READS is switched back off,
 * and switching it on again must not duplicate anything. The legacy team table (CrmMember) is the shared record while both modes exist.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

let uid = 'ir_owner';
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: uid }), requireUser: async () => ({ ok: true, userId: uid }) }));

import { prisma } from '@/lib/prisma';
import { ensurePersonalOrg } from '@/lib/org/personal';
import { resolveOrgContext } from '@/lib/org/context';
import { expireStaleInvitations, migrateLegacyTeam, syncLegacyForUser, claimLegacyInvitations } from '@/lib/org/legacyTeam';
import * as team from '@/app/api/crm/team/route';
import * as teamOne from '@/app/api/crm/team/[id]/route';
import * as contacts from '@/app/api/crm/contacts/route';

const O = 'ir_owner', M = 'ir_mate', B = 'ir_bizowner';
const req = (url = '/x', init?: RequestInit) => new NextRequest('http://x' + url, init as never);
const body = (b: unknown, m = 'POST') => ({ method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const p = (id: string) => ({ params: { id } });
let P = '';

async function wipe() {
  for (const t of ['CrmNote', 'CrmTask', 'LeadAssignment', 'OutreachLead', 'OutreachCampaign', 'CrmMember', 'OrgAuditLog', 'Invitation', 'Membership', 'OrganizationSettings', 'Organization', 'BackfillCheckpoint']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``).catch(() => {});
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'ir_%');
}
const sees = async (id: string) => { uid = id; const j = await (await contacts.GET(req())).json(); return (j.contacts as unknown[]).length as number; };
const invite = async (email: string, role = 'agent') => { uid = O; return team.POST(req('/x', body({ email, role }))); };
const counts = async () => ({
  inv: await prisma.invitation.count({ where: { orgId: P, email: 'ir_mate@t.test' } }),
  crm: await prisma.crmMember.count({ where: { ownerId: O, email: 'ir_mate@t.test' } }),
  mem: await prisma.membership.count({ where: { orgId: P, userId: M } }),
});

beforeEach(async () => {
  await wipe();
  for (const id of [O, M, B]) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date(), plan: 'pro' } });
  P = (await ensurePersonalOrg(O))!.orgId;
  const c = await prisma.outreachCampaign.create({ data: { userId: O, orgId: P, name: 'C', subject: 's', body: 'b' } });
  await prisma.outreachLead.create({ data: { campaignId: c.id, userId: O, orgId: P, email: 'l@c.test', business: 'L', token: 'tok_ir_1', status: 'sent', sentAt: new Date() } });
  process.env.ORG_SCOPED_READS = '1';
});
afterEach(() => { delete process.env.ORG_SCOPED_READS; });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('invitation created in organization mode', () => {
  it('is mirrored to the legacy team table, so legacy mode can accept it (rollback after create)', async () => {
    expect((await invite('ir_mate@t.test')).status).toBe(201);
    expect(await counts()).toEqual({ inv: 1, crm: 1, mem: 0 });
    delete process.env.ORG_SCOPED_READS;                              // roll back
    expect(await sees(M)).toBe(1);                                    // legacy sign-in with the verified address joins the workspace
    expect((await prisma.crmMember.findFirstOrThrow({ where: { ownerId: O, email: 'ir_mate@t.test' } })).status).toBe('active');
  });
  it('after a legacy-mode acceptance, enabling organization mode again shows one membership and no live invitation', async () => {
    await invite('ir_mate@t.test');
    delete process.env.ORG_SCOPED_READS; await sees(M);
    process.env.ORG_SCOPED_READS = '1';
    await resolveOrgContext(M, null); await migrateLegacyTeam({ restart: true, maxBatches: 100 }); await migrateLegacyTeam({ restart: true, maxBatches: 100 });
    expect(await counts()).toEqual({ inv: 1, crm: 1, mem: 1 });
    expect((await prisma.invitation.findFirstOrThrow({ where: { orgId: P } })).status).toBe('accepted');
    expect(await sees(M)).toBe(1);
  });
  it('a business organization invitation is NOT mirrored, so a rollback never gives the invitee the owner\'s personal workspace', async () => {
    const biz = await prisma.organization.create({ data: { name: 'Biz', slug: 'ir-biz', kind: 'business' } as never });
    await prisma.membership.create({ data: { orgId: biz.id, userId: B, role: 'owner' } });
    uid = B;
    const r = await team.POST(req('/x', { ...body({ email: 'ir_mate@t.test', role: 'agent' }), headers: { 'content-type': 'application/json', 'x-org-id': biz.id } }));
    expect(r.status).toBe(201);
    expect(await prisma.crmMember.count({ where: { email: 'ir_mate@t.test' } })).toBe(0);
    expect(await prisma.invitation.count({ where: { orgId: biz.id, email: 'ir_mate@t.test', status: 'pending' } })).toBe(1);
  });
});

describe('invitation accepted in organization mode', () => {
  it('stays valid after a rollback (the legacy row becomes active too)', async () => {
    await invite('ir_mate@t.test');
    expect(await claimLegacyInvitations(M)).toBe(1);
    expect(await counts()).toEqual({ inv: 1, crm: 1, mem: 1 });
    expect((await prisma.crmMember.findFirstOrThrow({ where: { email: 'ir_mate@t.test' } })).status).toBe('active');
    delete process.env.ORG_SCOPED_READS; expect(await sees(M)).toBe(1);
    process.env.ORG_SCOPED_READS = '1'; await syncLegacyForUser(M); await migrateLegacyTeam({ restart: true, maxBatches: 100 });
    expect(await counts()).toEqual({ inv: 1, crm: 1, mem: 1 });
  });
});

describe('invitation cancelled', () => {
  it('in organization mode: gone from both tables, and legacy mode cannot join with it', async () => {
    const id = (await (await invite('ir_mate@t.test')).json()).id;
    uid = O; expect((await teamOne.DELETE(req(), p(id))).status).toBe(200);
    expect(await counts()).toEqual({ inv: 1, crm: 0, mem: 0 });
    expect((await prisma.invitation.findFirstOrThrow({ where: { orgId: P } })).status).toBe('revoked');
    delete process.env.ORG_SCOPED_READS; expect(await sees(M)).toBe(0);
    process.env.ORG_SCOPED_READS = '1'; await migrateLegacyTeam({ restart: true, maxBatches: 100 });
    expect(await counts()).toEqual({ inv: 1, crm: 0, mem: 0 });
  });
  it('in legacy mode: the matching organization invitation is revoked, and re-enabling does not bring it back', async () => {
    await invite('ir_mate@t.test');
    delete process.env.ORG_SCOPED_READS;
    const row = await prisma.crmMember.findFirstOrThrow({ where: { email: 'ir_mate@t.test' } });
    uid = O; expect((await teamOne.DELETE(req(), p(row.id))).status).toBe(200);
    process.env.ORG_SCOPED_READS = '1'; await migrateLegacyTeam({ restart: true, maxBatches: 100 });
    expect(await counts()).toEqual({ inv: 1, crm: 0, mem: 0 });
    expect((await prisma.invitation.findFirstOrThrow({ where: { orgId: P } })).status).toBe('revoked');
  });
  it('can be re-sent after cancelling, without a duplicate', async () => {
    const id = (await (await invite('ir_mate@t.test')).json()).id;
    uid = O; await teamOne.DELETE(req(), p(id));
    expect((await invite('ir_mate@t.test')).status).toBe(201);
    expect(await prisma.invitation.count({ where: { orgId: P, status: 'pending' } })).toBe(1);
    expect(await prisma.crmMember.count({ where: { ownerId: O } })).toBe(1);
  });
});

describe('invitation expired', () => {
  it('is removed from the legacy table too, so a rollback cannot accept it', async () => {
    await invite('ir_mate@t.test');
    await prisma.invitation.updateMany({ where: { orgId: P }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await expireStaleInvitations()).toBe(1);
    expect(await counts()).toEqual({ inv: 1, crm: 0, mem: 0 });
    expect((await prisma.invitation.findFirstOrThrow({ where: { orgId: P } })).status).toBe('expired');
    delete process.env.ORG_SCOPED_READS; expect(await sees(M)).toBe(0);
    expect(await claimLegacyInvitations(M)).toBe(0);
  });
  it('an expired invitation is cleaned up when the team list is read', async () => {
    await invite('ir_mate@t.test');
    await prisma.invitation.updateMany({ where: { orgId: P }, data: { expiresAt: new Date(Date.now() - 1000) } });
    uid = O; const j = await (await team.GET(req())).json();
    expect((j.members as Array<{ status: string; email: string }>).some((m) => m.email === 'ir_mate@t.test' && m.status === 'invited')).toBe(false);
    expect(await prisma.crmMember.count({ where: { ownerId: O, email: 'ir_mate@t.test' } })).toBe(0);
  });
});

describe('role change on a pending invitation', () => {
  it('is mirrored to the legacy row', async () => {
    const id = (await (await invite('ir_mate@t.test', 'agent')).json()).id;
    uid = O; expect((await teamOne.PATCH(req('/x', body({ role: 'admin' }, 'PATCH')), p(id))).status).toBe(200);
    expect((await prisma.crmMember.findFirstOrThrow({ where: { email: 'ir_mate@t.test' } })).role).toBe('admin');
  });
});
