/**
 * Switching organization: the campaign list, Results, Appointments and the reschedule draft show only the selected organization,
 * including a teammate's contacts, and follow role visibility. On a REAL disposable MySQL.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const st = vi.hoisted(() => ({ uid: 'sw_owner' }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: st.uid }), requireUser: async () => ({ ok: true, userId: st.uid }) }));
vi.mock('next-auth/jwt', () => ({ getToken: async () => ({ id: st.uid, plan: 'pro' }) }));
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: st.uid } }) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));

import { prisma } from '@/lib/prisma';
import * as list from '@/app/api/outreach-campaigns/route';
import * as results from '@/app/api/client-acquisition/results/route';
import * as appts from '@/app/api/client-acquisition/appointments/route';
import * as reschedule from '@/app/api/client-acquisition/appointments/reschedule/route';

import * as conversations from '@/app/api/client-acquisition/agents/conversations/route';
import * as workforce from '@/app/api/client-acquisition/workforce/route';
import * as knowledge from '@/app/api/client-acquisition/knowledge/route';
import * as source from '@/app/api/client-acquisition/knowledge/[id]/route';
import * as drafts from '@/app/api/outreach-drafts/route';
import * as summary from '@/app/api/dashboard/summary/route';
import * as myAgents from '@/app/api/client-acquisition/agents/route';
import * as oneAgent from '@/app/api/client-acquisition/agents/[id]/route';

const U = { o: 'sw_owner', mate: 'sw_mate', vw: 'sw_viewer' };
let A = '', B = '';
const req = (org: string, body?: unknown) => new NextRequest('http://x/x', { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-org-id': org }, ...(body ? { body: JSON.stringify(body) } : {}) });

async function wipe() {
  for (const t of ['CampaignLog', 'OutreachDraft', 'Prospect', 'CustomAgentChat', 'CustomAgent', 'KnowledgeChunk', 'KnowledgeSource', 'LeadAppointment', 'OutreachLead', 'OutreachCampaign']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\` WHERE userId LIKE 'sw\\_%'`);
  await prisma.membership.deleteMany({ where: { userId: { startsWith: 'sw_' } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'sw-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'sw_' } } });
}

/** One campaign with one contact who missed a meeting. */
async function seed(key: string, userId: string, orgId: string) {
  const c = await prisma.outreachCampaign.create({ data: { userId, orgId, name: `Campaign ${key}`, subject: 's', body: 'b' } });
  const l = await prisma.outreachLead.create({ data: { userId, orgId, campaignId: c.id, email: `${key}@lead.test`, token: `sw_${key}`, sentAt: new Date(), stage: 'demo_booked', demoAt: new Date(Date.now() - 86_400_000) } });
  await prisma.leadAppointment.create({ data: { userId, leadId: l.id, outcome: 'missed' } });
  return l.id;
}

let leadA = '', leadMate = '', leadB = '';
beforeAll(async () => {
  process.env.ORG_SCOPED_READS = '1';
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date(), plan: 'pro' } });
  A = (await prisma.organization.create({ data: { name: 'A', slug: 'sw-a', kind: 'business' } })).id;
  B = (await prisma.organization.create({ data: { name: 'B', slug: 'sw-b', kind: 'business' } })).id;
  for (const [userId, orgId, role] of [[U.o, A, 'owner'], [U.o, B, 'owner'], [U.mate, A, 'manager'], [U.vw, A, 'viewer']]) await prisma.membership.create({ data: { userId, orgId, role } });
  leadA = await seed('a', U.o, A);
  leadMate = await seed('mate', U.mate, A);
  leadB = await seed('b', U.o, B);
});
afterAll(async () => { delete process.env.ORG_SCOPED_READS; await wipe(); await prisma.$disconnect(); });

describe.each([['A', () => A, ['a', 'mate']], ['B', () => B, ['b']]] as const)('acting in organization %s', (_n, org, keys) => {
  const names = keys.map((k) => `Campaign ${k}`).sort();

  it('campaign list: its campaigns, each with its own numbers', async () => {
    st.uid = U.o;
    const j = await (await list.GET(req(org()))).json();
    expect(j.campaigns.map((c: { name: string }) => c.name).sort()).toEqual(names);
    for (const c of j.campaigns) expect(c.stats.total).toBe(1);
  });

  it('results: totals count only its contacts', async () => {
    st.uid = U.o;
    const j = await (await results.GET(req(org()))).json();
    expect(j.totals.leads).toBe(keys.length);
    expect(j.rows.map((r: { name: string }) => r.name).sort()).toEqual(names);
  });

  it('appointments: only its meetings', async () => {
    st.uid = U.o;
    const j = await (await appts.GET(req(org()))).json();
    expect(j.rows.map((r: { email: string }) => r.email).sort()).toEqual(keys.map((k) => `${k}@lead.test`).sort());
  });
});

describe('the other organization-owned reads', () => {
  const agentIn = async (key: string, orgId: string) => {
    const a = await prisma.customAgent.create({ data: { userId: U.o, orgId, kind: 'assistant', name: `Agent ${key}`, publicKey: `sw_${key}`, config: {} } });
    await prisma.customAgentChat.create({ data: { userId: U.o, agentId: a.id, channel: 'website', externalId: key, messages: [] } });
    await prisma.campaignLog.create({ data: { userId: U.o, campaignId: null, agent: 'strategist', action: `account ${key}` } });
    const p = await prisma.prospect.create({ data: { userId: U.o, orgId, businessId: `sw_${key}`, businessName: `Biz ${key}`, businessData: { id: `sw_${key}`, name: `Biz ${key}` }, stage: 'interested' } });
    await prisma.outreachDraft.create({ data: { userId: U.o, prospectId: p.id, channel: 'email' } });
  };
  beforeAll(async () => { await agentIn('one', A); await agentIn('two', B); });

  it('conversations, dashboard and drafts follow the organization', async () => {
    st.uid = U.o;
    for (const [org, key] of [[A, 'one'], [B, 'two']]) {
      expect((await (await conversations.GET(req(org))).json()).chats.map((c: { agentName: string }) => c.agentName)).toEqual([`Agent ${key}`]);
      expect((await (await drafts.GET(req(org))).json()).drafts.map((d: { prospect: { businessName: string } }) => d.prospect.businessName)).toEqual([`Biz ${key}`]);
      expect((await (await summary.GET(req(org))).json()).metrics).toMatchObject({ dealsInProgress: 1, pitchesReady: 1 });
    }
  });

  it('the agent list: each workspace shows only its own, with the read flag on or off', async () => {
    const P = (await prisma.organization.create({ data: { name: 'P', slug: 'sw-p', kind: 'personal', legacyOwnerUserId: U.o } })).id;
    await prisma.membership.create({ data: { userId: U.o, orgId: P, role: 'owner' } });
    await prisma.customAgent.create({ data: { userId: U.o, orgId: P, kind: 'assistant', name: 'Agent mine', publicKey: 'sw_mine', config: {} } });
    const names = async (org: string) => (await (await myAgents.GET(req(org))).json()).agents.map((a: { name: string }) => a.name).sort();
    for (const flag of ['1', '0']) {
      process.env.ORG_SCOPED_READS = flag; st.uid = U.o;
      expect(await names(A)).toEqual(['Agent one']);
      expect(await names(B)).toEqual(['Agent two']);
      expect(await names(P)).toEqual(['Agent mine']); // never an organization's
    }
    process.env.ORG_SCOPED_READS = '1';
    const id = (await prisma.customAgent.findFirstOrThrow({ where: { publicKey: 'sw_one' } })).id;
    const ctx = { params: Promise.resolve({ id }) };
    st.uid = U.vw;
    expect((await oneAgent.DELETE(req(A), ctx)).status).toBe(403);
    st.uid = U.o;
    expect((await oneAgent.GET(req(B), ctx)).status).toBe(404);
    expect((await oneAgent.GET(req(P), ctx)).status).toBe(404);
    // Knowledge follows the same rule, with the read flag off too.
    process.env.ORG_SCOPED_READS = '0';
    const added = await knowledge.POST(req(A, { kind: 'text', name: 'A only', text: 'We deliver across Lagos from Monday to Saturday.' }));
    expect(added.status).toBe(201);
    const sourceNames = async (org: string) => (await (await knowledge.GET(req(org))).json()).sources.map((s: { name: string }) => s.name);
    expect(await sourceNames(P)).toEqual([]);
    expect(await sourceNames(A)).toEqual(['A only']);
    st.uid = U.vw;
    expect((await knowledge.POST(req(A, { kind: 'text', name: 'no', text: 'A viewer cannot add knowledge here.' }))).status).toBe(403);
    process.env.ORG_SCOPED_READS = '1';
    await prisma.knowledgeChunk.deleteMany({ where: { orgId: A } });
    await prisma.knowledgeSource.deleteMany({ where: { orgId: A } });
  });

  it('account-only agent log rows stay out of a business organization', async () => {
    st.uid = U.o;
    const j = await (await workforce.GET(req(A))).json();
    expect(j.log.filter((r: { campaignId: string | null }) => r.campaignId === null)).toEqual([]);
  });

  it('knowledge added in an organization stays in it', async () => {
    st.uid = U.o;
    const added = await knowledge.POST(req(B, { kind: 'text', name: 'B notes', text: 'Opening hours are nine to five, Monday to Friday.' }));
    expect(added.status).toBe(201);
    const id = (await added.json()).source.id;
    const names = async (org: string) => (await (await knowledge.GET(req(org))).json()).sources.map((s: { name: string }) => s.name);
    expect(await names(B)).toEqual(['B notes']);
    expect(await names(A)).toEqual([]);
    const ctx = { params: Promise.resolve({ id }) };
    expect((await source.GET(req(A), ctx)).status).toBe(404);
    expect((await source.GET(req(B), ctx)).status).toBe(200);
    st.uid = U.vw;
    expect((await knowledge.POST(req(A, { kind: 'text', name: 'no', text: 'A viewer cannot add knowledge here.' }))).status).toBe(403);
  });
});

describe('reschedule draft', () => {
  it('ignores contacts from another organization', async () => {
    st.uid = U.o;
    expect((await reschedule.POST(req(B, { leadIds: [leadA, leadMate] }))).status).toBe(400);
    const r = await reschedule.POST(req(A, { leadIds: [leadA, leadMate, leadB] }));
    expect(r.status).toBe(201);
    const made = await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: (await r.json()).id }, include: { leads: true } });
    expect(made.orgId).toBe(A);
    expect(made.leads.map((l) => l.email).sort()).toEqual(['a@lead.test', 'mate@lead.test']);
  });

  it('is refused for a viewer', async () => {
    st.uid = U.vw;
    expect((await reschedule.POST(req(A, { leadIds: [leadA] }))).status).toBe(403);
  });
});
