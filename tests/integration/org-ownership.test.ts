/**
 * Phase 2, first tranche, on a REAL disposable MySQL: new rows record their organization, reads can be switched to organization scope
 * (flag), a business organization starts empty, and the backfill is resumable, idempotent and keeps leads with their campaign.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_own_a' as string }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => ({ ok: true, userId: authed.userId })),
  requireUser: vi.fn(),
}));
void NextResponse;

import { prisma } from '@/lib/prisma';
import { ensurePersonalOrg } from '@/lib/org/personal';
import { buildScope } from '@/lib/org/scope';
import { backfillOwnership, ownershipReport } from '@/lib/org/ownership';
import { addLeads } from '@/lib/outreachLeads';
import { GET as listAgents, POST as createAgent } from '@/app/api/client-acquisition/agents/route';
import { GET as getAgent } from '@/app/api/client-acquisition/agents/[id]/route';

const A = 'u_own_a', B = 'u_own_b';

async function wipe() {
  for (const t of ['LeadWhatsApp', 'OutreachLead', 'OutreachCampaign', 'CampaignTemplate', 'CustomAgentChat', 'CustomAgentPost', 'CustomAgent', 'OrgAuditLog', 'OrganizationSettings', 'Membership', 'Organization', 'BackfillCheckpoint']) {
    await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``).catch(() => {});
  }
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'u_own_%');
}
const agentReq = (org?: string) => new NextRequest('http://localhost/api/client-acquisition/agents', { headers: org ? { 'x-org-id': org } : {} });
const mkAgent = (userId: string, orgId: string | null, name = 'Bot') => prisma.customAgent.create({ data: { userId, orgId, kind: 'visibility', name, publicKey: `k_${Math.random().toString(36).slice(2)}`, config: {} } });
const mkCampaign = (userId: string, orgId: string | null) => prisma.outreachCampaign.create({ data: { userId, orgId, name: 'C', subject: 's', body: 'b' } });

beforeEach(async () => {
  await wipe();
  await prisma.user.create({ data: { id: A, email: 'a@own.test', name: 'Ada', emailVerified: new Date(), plan: 'pro' } });
  await prisma.user.create({ data: { id: B, email: 'b@own.test', name: 'Bo', emailVerified: new Date(), plan: 'pro' } });
  authed.userId = A;
});
afterEach(() => { delete process.env.ORG_SCOPED_READS; });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('buildScope', () => {
  it('flag off: reads stay account-scoped; writes still record the organization', () => {
    const s = buildScope('u1', { orgId: 'o1', orgKind: 'business' }, false);
    expect(s.where).toEqual({ userId: 'u1' });
    expect(s.create).toEqual({ userId: 'u1', orgId: 'o1' });
  });
  it('flag on: a business org reads only its rows; a personal org also keeps its own un-stamped rows', () => {
    expect(buildScope('u1', { orgId: 'o1', orgKind: 'business' }, true).where).toEqual({ OR: [{ orgId: 'o1' }] });
    expect(buildScope('u1', { orgId: 'p1', orgKind: 'personal' }, true).where).toEqual({ OR: [{ orgId: 'p1' }, { orgId: null, userId: 'u1' }] });
  });
  it('no organization available: falls back to the account scope with a null orgId', () => {
    const s = buildScope('u1', null, true);
    expect(s.where).toEqual({ userId: 'u1' });
    expect(s.create.orgId).toBeNull();
  });
});

describe('agents: dual-write and organization-scoped reads', () => {
  const body = { kind: 'visibility', name: 'Visibility bot', config: {} };
  const post = (org?: string) => createAgent(new NextRequest('http://localhost/api/client-acquisition/agents', { method: 'POST', body: JSON.stringify(body), headers: org ? { 'x-org-id': org } : {} }));
  const names = async (r: Response) => ((await r.json()).agents as Array<{ id: string }>).map((a) => a.id);

  it('a new agent is stamped with the active organization (even with reads still account-wide)', async () => {
    const personal = (await ensurePersonalOrg(A))!.orgId;
    const biz = await prisma.organization.create({ data: { name: 'Biz', slug: 'biz-own', kind: 'business', createdById: A } });
    await prisma.membership.create({ data: { orgId: biz.id, userId: A, role: 'owner' } });
    expect((await post()).status).toBe(201);
    expect((await post(biz.id)).status).toBe(201);
    const rows = await prisma.customAgent.findMany({ where: { userId: A }, orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.orgId).sort()).toEqual([personal, biz.id].sort());
  });

  it('a new business org starts empty, with the read flag off or on', async () => {
    const personal = (await ensurePersonalOrg(A))!.orgId;
    const biz = await prisma.organization.create({ data: { name: 'Biz', slug: 'biz-own2', kind: 'business', createdById: A } });
    await prisma.membership.create({ data: { orgId: biz.id, userId: A, role: 'owner' } });
    const mine = await mkAgent(A, personal, 'Personal bot');
    expect(await names(await listAgents(agentReq(biz.id)))).toEqual([]); // agents do not wait for the read flag
    expect(await names(await listAgents(agentReq(personal)))).toEqual([mine.id]);

    process.env.ORG_SCOPED_READS = '1';
    expect(await names(await listAgents(agentReq(biz.id)))).toEqual([]);
    expect(await names(await listAgents(agentReq(personal)))).toEqual([mine.id]);
    const inBiz = await mkAgent(A, biz.id, 'Biz bot');
    expect(await names(await listAgents(agentReq(biz.id)))).toEqual([inBiz.id]);
  });

  it('flag on: a personal org still sees agents that have no orgId yet; a business org does not; detail respects scope', async () => {
    const personal = (await ensurePersonalOrg(A))!.orgId;
    const biz = await prisma.organization.create({ data: { name: 'Biz', slug: 'biz-own3', kind: 'business', createdById: A } });
    await prisma.membership.create({ data: { orgId: biz.id, userId: A, role: 'owner' } });
    const legacy = await mkAgent(A, null, 'Legacy');
    process.env.ORG_SCOPED_READS = '1';
    expect(await names(await listAgents(agentReq(personal)))).toEqual([legacy.id]);
    expect(await names(await listAgents(agentReq(biz.id)))).toEqual([]);
    const ctx = (org: string) => ({ params: Promise.resolve({ id: legacy.id }), org });
    const inPersonal = await getAgent(agentReq(personal), ctx(personal) as never);
    const inBiz = await getAgent(agentReq(biz.id), ctx(biz.id) as never);
    expect(inPersonal.status).toBe(200);
    expect(inBiz.status).toBe(404);
  });

  it('flag on: someone else\'s organization id is ignored (falls back to the caller\'s own org)', async () => {
    const personalA = (await ensurePersonalOrg(A))!.orgId;
    const personalB = (await ensurePersonalOrg(B))!.orgId;
    await mkAgent(B, personalB, 'B bot');
    const mineA = await mkAgent(A, personalA, 'A bot');
    process.env.ORG_SCOPED_READS = '1';
    expect(await names(await listAgents(agentReq(personalB)))).toEqual([mineA.id]);
  });
});

describe('leads follow their campaign', () => {
  it('addLeads stamps the campaign\'s organization on new leads', async () => {
    const org = (await ensurePersonalOrg(A))!.orgId;
    const c = await mkCampaign(A, org);
    const r = await addLeads(c.id, A, [{ email: 'x@lead.test' }, { email: 'y@lead.test' }]);
    expect(r.added).toBe(2);
    expect((await prisma.outreachLead.findMany({ where: { campaignId: c.id } })).every((l) => l.orgId === org)).toBe(true);
  });
});

describe('ownership backfill', () => {
  const seed = async () => {
    const pa = (await ensurePersonalOrg(A))!.orgId;
    const pb = (await ensurePersonalOrg(B))!.orgId;
    const cA = await mkCampaign(A, null); const cB = await mkCampaign(B, null);
    for (const [c, u, e] of [[cA, A, 'a1'], [cA, A, 'a2'], [cB, B, 'b1']] as const) await prisma.outreachLead.create({ data: { campaignId: c.id, userId: u, email: `${e}@l.test`, token: `t_${e}_${Math.random()}` } });
    await mkAgent(A, null, 'a'); await mkAgent(B, null, 'b');
    await prisma.campaignTemplate.create({ data: { userId: A, name: 't', industry: 'x', data: {} } });
    return { pa, pb, cA, cB };
  };

  it('dry run changes nothing; a real run stamps the owner\'s personal org; leads copy their campaign; re-run is a no-op', async () => {
    const { pa, pb, cA, cB } = await seed();
    const dry = await backfillOwnership('OutreachCampaign', { dryRun: true });
    expect(dry.updated).toBe(2);
    expect(await prisma.outreachCampaign.count({ where: { orgId: null } })).toBe(2);

    // Leads before their campaigns are stamped can't be resolved yet: reported as unmatched, not guessed.
    const early = await backfillOwnership('OutreachLead');
    expect(early.updated).toBe(0);
    expect(early.unmatched).toBe(3);

    for (const t of ['OutreachCampaign', 'CampaignTemplate', 'CustomAgent'] as const) expect((await backfillOwnership(t)).done).toBe(true);
    const leads = await backfillOwnership('OutreachLead', { restart: true });
    expect(leads.updated).toBe(3);
    expect((await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: cA.id } })).orgId).toBe(pa);
    expect((await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: cB.id } })).orgId).toBe(pb);
    const aLeads = await prisma.outreachLead.findMany({ where: { campaignId: cA.id } });
    expect(aLeads.every((l) => l.orgId === pa)).toBe(true);
    const rep = await ownershipReport();
    // Only the tables this test seeds: other suites leave their own CRM / prospect rows in the shared database.
    expect((['OutreachCampaign', 'CampaignTemplate', 'CustomAgent', 'OutreachLead'] as const).every((t) => rep[t].withoutOrg === 0)).toBe(true);
    expect((await backfillOwnership('OutreachCampaign', { restart: true })).updated).toBe(0);
  });

  it('is resumable in small batches and leaves rows whose owner has no organization untouched', async () => {
    await seed();
    await prisma.user.create({ data: { id: 'u_own_c', email: 'c@own.test' } });
    await prisma.outreachCampaign.create({ data: { userId: 'u_own_c', name: 'orphan', subject: 's', body: 'b' } });
    const p1 = await backfillOwnership('OutreachCampaign', { batchSize: 1, maxBatches: 1 });
    expect(p1.done).toBe(false);
    const p2 = await backfillOwnership('OutreachCampaign', { batchSize: 1, maxBatches: 10 });
    expect(p2.done).toBe(true);
    expect(await prisma.outreachCampaign.count({ where: { orgId: null } })).toBe(1);
    expect(p1.updated + p2.updated).toBe(2);
    expect(p1.unmatched + p2.unmatched).toBe(1);
  });
});
