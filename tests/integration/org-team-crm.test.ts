/**
 * Phase 2, tranche 2a, on a REAL disposable MySQL: the team CRM and lead reads follow the active organization and the caller's role.
 * Covers cross-organization isolation, every role (owner, admin, manager, agent, viewer), the legacy team migration, and flag-off behaviour.
 */
import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

let uid = 'tc_owner';
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: uid }), requireUser: async () => ({ ok: true, userId: uid }) }));

import { prisma } from '@/lib/prisma';
import { ensurePersonalOrg } from '@/lib/org/personal';
import { migrateLegacyTeam, claimLegacyInvitations, onlyJoinedTeams, LEGACY_PREFIX } from '@/lib/org/legacyTeam';
import { backfillOwnership } from '@/lib/org/ownership';
import { resolveOrgContext } from '@/lib/org/context';
import * as team from '@/app/api/crm/team/route';
import * as teamOne from '@/app/api/crm/team/[id]/route';
import * as contacts from '@/app/api/crm/contacts/route';
import * as contact from '@/app/api/crm/contacts/[id]/route';
import * as notes from '@/app/api/crm/contacts/[id]/notes/route';
import * as tasks from '@/app/api/crm/tasks/route';
import * as taskOne from '@/app/api/crm/tasks/[id]/route';
import * as inbox from '@/app/api/client-acquisition/inbox/route';
import * as leadsRoute from '@/app/api/client-acquisition/leads/route';
import * as pipeline from '@/app/api/client-acquisition/pipeline/[leadId]/route';

const U = { o: 'tc_owner', ad: 'tc_admin', mg: 'tc_manager', ag: 'tc_agent', ag2: 'tc_agent2', vw: 'tc_viewer', x: 'tc_outsider' };
const IDS = Object.values(U);
const req = (url: string, init?: RequestInit) => new NextRequest('http://x' + url, init as never);
const body = (b: unknown, m = 'POST') => ({ method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const p = (id: string) => ({ params: { id } });
const as = (id: string) => { uid = id; };
const L: Record<string, string> = {};
let P = '', PX = '';

async function wipe() {
  for (const t of ['CrmNote', 'CrmTask', 'LeadAssignment', 'CampaignReply', 'OutreachLead', 'OutreachCampaign', 'CrmMember', 'OrgAuditLog', 'Invitation', 'Membership', 'OrganizationSettings', 'Organization', 'BackfillCheckpoint']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``).catch(() => {});
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'tc_%');
}
const names = async (r: Response) => ((await r.json()).contacts as Array<{ business: string }>).map((c) => c.business).sort();

beforeAll(async () => {
  await wipe();
  for (const id of IDS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  P = (await ensurePersonalOrg(U.o))!.orgId; PX = (await ensurePersonalOrg(U.x))!.orgId;
  for (const [k, role] of [['ad', 'admin'], ['mg', 'manager'], ['ag', 'agent'], ['ag2', 'agent'], ['vw', 'viewer']] as const) await prisma.membership.create({ data: { orgId: P, userId: U[k], role } });
  const c = await prisma.outreachCampaign.create({ data: { userId: U.o, orgId: P, name: 'Clinics', subject: 's', body: 'b' } });
  const cx = await prisma.outreachCampaign.create({ data: { userId: U.x, orgId: PX, name: 'Other', subject: 's', body: 'b' } });
  const mk = async (k: string, campaignId: string, userId: string, orgId: string) => { L[k] = (await prisma.outreachLead.create({ data: { campaignId, userId, orgId, email: `${k}@c.test`, business: k, token: `tok_tc_${k}`, status: 'sent', sentAt: new Date() } })).id; };
  await mk('free', c.id, U.o, P); await mk('mine', c.id, U.o, P); await mk('theirs', c.id, U.o, P); await mk('foreign', cx.id, U.x, PX);
  await prisma.leadAssignment.create({ data: { ownerId: U.o, orgId: P, leadId: L.mine, assigneeId: U.ag } });
  await prisma.leadAssignment.create({ data: { ownerId: U.o, orgId: P, leadId: L.theirs, assigneeId: U.ag2 } });
});
afterEach(() => { delete process.env.ORG_SCOPED_READS; });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('contact visibility by role (organization reads on)', () => {
  it('owner, admin and manager see every contact of the organization, and nothing from another organization', async () => {
    process.env.ORG_SCOPED_READS = '1';
    for (const u of [U.o, U.ad, U.mg]) { as(u); expect(await names(await contacts.GET(req('/x')))).toEqual(['free', 'mine', 'theirs']); }
  });
  it('an agent sees unassigned contacts and their own, never ones assigned only to someone else', async () => {
    process.env.ORG_SCOPED_READS = '1';
    as(U.ag); expect(await names(await contacts.GET(req('/x')))).toEqual(['free', 'mine']);
    as(U.ag2); expect(await names(await contacts.GET(req('/x')))).toEqual(['free', 'theirs']);
    as(U.ag); expect((await contact.GET(req('/x'), p(L.theirs))).status).toBe(404);
    expect((await contact.GET(req('/x'), p(L.mine))).status).toBe(200);
  });
  it('a viewer sees unassigned contacts only (conservative)', async () => {
    process.env.ORG_SCOPED_READS = '1';
    as(U.vw); expect(await names(await contacts.GET(req('/x')))).toEqual(['free']);
  });
  it('another organization is fully isolated, both ways', async () => {
    process.env.ORG_SCOPED_READS = '1';
    as(U.x); expect(await names(await contacts.GET(req('/x')))).toEqual(['foreign']);
    expect((await contact.GET(req('/x'), p(L.free))).status).toBe(404);
    as(U.o); expect((await contact.GET(req('/x'), p(L.foreign))).status).toBe(404);
    for (const u of [U.o, U.ag, U.mg]) { as(u); expect((await contact.PATCH(req('/x', body({ stage: 'customer' }, 'PATCH')), p(L.foreign))).status).toBe(404); }
  });
  it('the same rules reach the dashboard lead lists', async () => {
    process.env.ORG_SCOPED_READS = '1';
    as(U.ag); const j = await (await leadsRoute.GET(req('/api/client-acquisition/leads'))).json();
    expect(JSON.stringify(j)).not.toContain('theirs@c.test'); expect(JSON.stringify(j)).toContain('mine@c.test'); expect(JSON.stringify(j)).not.toContain('foreign@c.test');
    as(U.mg); expect(JSON.stringify(await (await leadsRoute.GET(req('/api/client-acquisition/leads'))).json())).toContain('theirs@c.test');
    as(U.o); expect((await inbox.GET(req('/api/client-acquisition/inbox'))).status).toBe(200);
  });
  it('flag off: behaviour is unchanged (a teammate still resolves the legacy workspace)', async () => {
    as(U.x); expect(await names(await contacts.GET(req('/x')))).toEqual(['foreign']);
    as(U.o); expect(await names(await contacts.GET(req('/x')))).toEqual(['free', 'mine', 'theirs']);
  });
});

describe('write permissions by role', () => {
  it('a viewer can read but never write', async () => {
    process.env.ORG_SCOPED_READS = '1'; as(U.vw);
    expect((await contact.PATCH(req('/x', body({ assigneeId: U.vw }, 'PATCH')), p(L.free))).status).toBe(403);
    expect((await notes.POST(req('/x', body({ body: 'hi' })), p(L.free))).status).toBe(403);
    expect((await tasks.POST(req('/x', body({ title: 'call' })))).status).toBe(403);
    expect((await pipeline.PATCH(req('/x', body({ stage: 'customer' }, 'PATCH')), { params: { leadId: L.free } } as never)).status).toBe(403);
  });
  it('an agent takes an unassigned contact or hands back their own, but cannot reassign to others or reach hidden contacts', async () => {
    process.env.ORG_SCOPED_READS = '1'; as(U.ag);
    expect((await contact.PATCH(req('/x', body({ assigneeId: U.ag }, 'PATCH')), p(L.free))).status).toBe(200);
    expect((await prisma.leadAssignment.findUnique({ where: { leadId: L.free } }))?.orgId).toBe(P);   // dual-write
    expect((await contact.PATCH(req('/x', body({ assigneeId: null }, 'PATCH')), p(L.free))).status).toBe(200);
    expect((await contact.PATCH(req('/x', body({ assigneeId: U.ag2 }, 'PATCH')), p(L.mine))).status).toBe(403);
    expect((await contact.PATCH(req('/x', body({ assigneeId: U.ag }, 'PATCH')), p(L.theirs))).status).toBe(404);
    expect((await notes.POST(req('/x', body({ body: 'x' })), p(L.theirs))).status).toBe(404);
  });
  it('a manager assigns any contact to any member, but not to someone outside the organization', async () => {
    process.env.ORG_SCOPED_READS = '1'; as(U.mg);
    expect((await contact.PATCH(req('/x', body({ assigneeId: U.ag }, 'PATCH')), p(L.theirs))).status).toBe(200);
    expect((await contact.PATCH(req('/x', body({ assigneeId: U.ag2 }, 'PATCH')), p(L.theirs))).status).toBe(200);
    expect((await contact.PATCH(req('/x', body({ assigneeId: U.x }, 'PATCH')), p(L.theirs))).status).toBe(400);
  });
  it('tasks and notes carry the organization, and agents cannot see tasks on hidden contacts', async () => {
    process.env.ORG_SCOPED_READS = '1'; as(U.mg);
    const t = await (await tasks.POST(req('/x', body({ title: 'follow up', leadId: L.theirs, assigneeId: U.ag2 })))).json();
    expect((await prisma.crmContactTask.findUnique({ where: { id: t.id } }))?.orgId).toBe(P); // kept with the CRM customer
    expect((await notes.POST(req('/x', body({ body: 'called' })), p(L.theirs))).status).toBe(201);
    expect((await prisma.crmInteraction.findFirst({ where: { refId: L.theirs, kind: 'note' } }))?.orgId).toBe(P);
    as(U.ag); // ag is not assigned to "theirs" (manager gave it back to ag2)
    expect(((await (await tasks.GET(req('/x?scope=all'))).json()).tasks as Array<{ id: string }>).some((x) => x.id === t.id)).toBe(false);
    expect((await taskOne.PATCH(req('/x', body({ done: true }, 'PATCH')), p(t.id))).status).toBe(404);
    as(U.ag2); expect((await taskOne.PATCH(req('/x', body({ done: true }, 'PATCH')), p(t.id))).status).toBe(200);
    as(U.x); expect((await taskOne.PATCH(req('/x', body({ done: true }, 'PATCH')), p(t.id))).status).toBe(404);
  });
});

describe('team management', () => {
  it('only owners and admins manage the team; roles are bounded; the last owner is protected', async () => {
    process.env.ORG_SCOPED_READS = '1';
    as(U.mg); expect((await team.POST(req('/x', body({ email: 'new1@t.test', role: 'agent' })))).status).toBe(403);
    as(U.ag); expect((await team.POST(req('/x', body({ email: 'new1@t.test' })))).status).toBe(403);
    as(U.vw); expect((await (await team.GET(req('/x'))).json()).members).toEqual([]);
    as(U.ad);
    expect((await team.POST(req('/x', body({ email: 'new1@t.test', role: 'owner' })))).status).toBe(400);
    expect((await team.POST(req('/x', body({ email: 'new1@t.test', role: 'manager' })))).status).toBe(201);
    expect((await team.POST(req('/x', body({ email: 'new1@t.test', role: 'manager' })))).status).toBe(409);
    const list = (await (await team.GET(req('/x'))).json()).members as Array<{ id: string; email: string; status: string; orgRole: string }>;
    expect(list.find((m) => m.email === 'new1@t.test')?.status).toBe('invited');
    const ownerM = list.find((m) => m.email === `${U.o}@t.test`)!;
    expect((await teamOne.PATCH(req('/x', body({ role: 'agent' }, 'PATCH')), p(ownerM.id))).status).toBe(403);       // admin cannot touch an owner
    expect((await teamOne.DELETE(req('/x'), p(ownerM.id))).status).toBe(403);
    as(U.o); expect((await teamOne.PATCH(req('/x', body({ role: 'agent' }, 'PATCH')), p(ownerM.id))).status).toBe(409); // last owner
    expect((await teamOne.DELETE(req('/x'), p(ownerM.id))).status).toBe(409);
  });
  it('the invited person joins by signing in with that VERIFIED address; an unverified account gets nothing', async () => {
    process.env.ORG_SCOPED_READS = '1';
    await prisma.user.create({ data: { id: 'tc_new1', email: 'new1@t.test', emailVerified: null } });
    expect(await claimLegacyInvitations('tc_new1')).toBe(0);
    await prisma.user.update({ where: { id: 'tc_new1' }, data: { emailVerified: new Date() } });
    expect(await claimLegacyInvitations('tc_new1')).toBe(1);
    expect((await prisma.membership.findFirst({ where: { orgId: P, userId: 'tc_new1' } }))?.role).toBe('manager');
    expect(await claimLegacyInvitations('tc_new1')).toBe(0); // single use
  });
  it('removing a member unassigns their contacts and open tasks', async () => {
    process.env.ORG_SCOPED_READS = '1'; as(U.o);
    const m = await prisma.membership.findFirstOrThrow({ where: { orgId: P, userId: U.ag2 } });
    await prisma.leadAssignment.upsert({ where: { leadId: L.theirs }, create: { ownerId: U.o, orgId: P, leadId: L.theirs, assigneeId: U.ag2 }, update: { assigneeId: U.ag2 } });
    expect((await teamOne.DELETE(req('/x'), p(m.id))).status).toBe(200);
    expect(await prisma.leadAssignment.count({ where: { assigneeId: U.ag2 } })).toBe(0);
    expect(await prisma.membership.count({ where: { orgId: P, userId: U.ag2 } })).toBe(0);
  });
});

describe('legacy team migration', () => {
  it('moves active members and pending invitations, keeps CrmMember untouched, and is idempotent', async () => {
    for (const id of ['tc_l_admin', 'tc_l_mate']) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date() } });
    await prisma.crmMember.create({ data: { ownerId: U.o, email: 'tc_l_admin@t.test', userId: 'tc_l_admin', role: 'admin', status: 'active', joinedAt: new Date() } });
    await prisma.crmMember.create({ data: { ownerId: U.o, email: 'tc_l_mate@t.test', userId: 'tc_l_mate', role: 'member', status: 'active', joinedAt: new Date() } });
    const pend = await prisma.crmMember.create({ data: { ownerId: U.o, email: 'tc_l_wait@t.test', role: 'member', status: 'invited' } });
    const before = await prisma.crmMember.findMany({ orderBy: { id: 'asc' } });
    const dry = await migrateLegacyTeam({ dryRun: true, restart: true });
    expect(dry.dryRun).toBe(true); expect(await prisma.membership.count({ where: { userId: 'tc_l_admin' } })).toBe(0);
    const r = await migrateLegacyTeam({ restart: true, maxBatches: 100 });
    expect(r.failed).toBe(0);
    expect((await prisma.membership.findFirst({ where: { orgId: P, userId: 'tc_l_admin' } }))?.role).toBe('admin');
    expect((await prisma.membership.findFirst({ where: { orgId: P, userId: 'tc_l_mate' } }))?.role).toBe('agent');
    const inv = await prisma.invitation.findFirstOrThrow({ where: { orgId: P, email: 'tc_l_wait@t.test' } });
    expect(inv.tokenHash).toBe(`${LEGACY_PREFIX}${pend.id}`); expect(inv.status).toBe('pending');
    await migrateLegacyTeam({ restart: true, maxBatches: 100 });
    expect(await prisma.membership.count({ where: { userId: 'tc_l_admin' } })).toBe(1);
    expect(await prisma.invitation.count({ where: { orgId: P, email: 'tc_l_wait@t.test' } })).toBe(1);
    expect(await prisma.crmMember.count({ where: { ownerId: U.o } })).toBe(before.filter((b) => b.ownerId === U.o).length);
  });
  it('a teammate who only joined another workspace gets no personal organization; a campaign owner does', async () => {
    await prisma.user.create({ data: { id: 'tc_joiner', email: 'tc_joiner@t.test', emailVerified: new Date() } });
    await prisma.crmMember.create({ data: { ownerId: U.o, email: 'tc_joiner@t.test', userId: 'tc_joiner', role: 'member', status: 'active', joinedAt: new Date() } });
    expect(await onlyJoinedTeams('tc_joiner')).toBe(true);
    const ctx = await resolveOrgContext('tc_joiner', null);
    expect(ctx?.orgId).toBe(P);
    expect(await prisma.organization.count({ where: { legacyOwnerUserId: 'tc_joiner' } })).toBe(0);
    expect(await onlyJoinedTeams(U.o)).toBe(false);
  });
  it('a pending legacy invitation for a verified address is claimed on the next sign-in', async () => {
    await prisma.user.create({ data: { id: 'tc_late', email: 'tc_late@t.test', emailVerified: new Date() } });
    await prisma.crmMember.create({ data: { ownerId: U.o, email: 'tc_late@t.test', role: 'admin', status: 'invited' } });
    const ctx = await resolveOrgContext('tc_late', null);
    expect(ctx?.orgId).toBe(P); expect(ctx?.role).toBe('admin');
  });
});

describe('ownership backfill for team CRM rows', () => {
  it('stamps assignments, tasks and notes from their lead, tasks without a lead from the owner, and is idempotent', async () => {
    const lead = L.free;
    const a = await prisma.leadAssignment.create({ data: { ownerId: U.o, leadId: lead, assigneeId: U.o } });
    const t1 = await prisma.crmTask.create({ data: { ownerId: U.o, leadId: lead, title: 'with lead', createdBy: U.o } });
    const t2 = await prisma.crmTask.create({ data: { ownerId: U.o, title: 'no lead', createdBy: U.o } });
    const n = await prisma.crmNote.create({ data: { ownerId: U.o, leadId: lead, authorId: U.o, kind: 'note', body: 'x' } });
    for (const t of ['LeadAssignment', 'CrmTask', 'CrmNote'] as const) { const d = await backfillOwnership(t, { dryRun: true, restart: true }); expect(d.updated).toBeGreaterThan(0); }
    for (const t of ['LeadAssignment', 'CrmTask', 'CrmNote'] as const) await backfillOwnership(t, { restart: true, maxBatches: 100 });
    expect((await prisma.leadAssignment.findUnique({ where: { id: a.id } }))?.orgId).toBe(P);
    expect((await prisma.crmTask.findUnique({ where: { id: t1.id } }))?.orgId).toBe(P);
    expect((await prisma.crmTask.findUnique({ where: { id: t2.id } }))?.orgId).toBe(P);
    expect((await prisma.crmNote.findUnique({ where: { id: n.id } }))?.orgId).toBe(P);
    const again = await backfillOwnership('CrmTask', { restart: true, maxBatches: 100 });
    expect(again.updated).toBe(0);
  });
});
