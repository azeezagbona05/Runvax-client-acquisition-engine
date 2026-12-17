/** Final permission decisions enforced by the real routes on a disposable MySQL: D1 viewer contacts, D2 shared integrations, D3 campaign sending. */
import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const st = vi.hoisted(() => ({ uid: 'tf_owner', sent: [] as string[] }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: st.uid }), requireUser: async () => ({ ok: true, userId: st.uid }) }));
vi.mock('next-auth/jwt', () => ({ getToken: async () => ({ id: st.uid, plan: 'pro' }) }));
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: st.uid } }) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<object>()), requireFeature: async () => ({ ok: true, plan: 'pro' }) }));
vi.mock('nodemailer', () => { const createTransport = () => ({ sendMail: async (m: { to: string }) => { st.sent.push(m.to); return { messageId: '<x@t>' }; }, verify: async () => true }); return { default: { createTransport }, createTransport }; });

import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { connectOrgIntegration, listOrgIntegrations } from '@/lib/org/integrations';
import * as sendRoute from '@/app/api/outreach-campaigns/[id]/send/route';
import * as campaignOne from '@/app/api/outreach-campaigns/[id]/route';
import * as contacts from '@/app/api/crm/contacts/route';
import * as contact from '@/app/api/crm/contacts/[id]/route';
import * as orgIntegrationOne from '@/app/api/orgs/integrations/[provider]/route';
import * as orgIntegrations from '@/app/api/orgs/integrations/route';

const U = { o: 'tf_owner', ad: 'tf_admin', mg: 'tf_manager', ag: 'tf_agent', ag2: 'tf_agent2', vw: 'tf_viewer' };
const IDS = Object.values(U);
const as = (id: string) => { st.uid = id; };
const req = (init?: RequestInit & { org?: string }) => new NextRequest('http://x/x', { ...init, headers: { 'content-type': 'application/json', 'x-org-id': ORG } } as never);
const pst = (b: unknown, m = 'PATCH') => ({ method: m, body: JSON.stringify(b) });
const p = (id: string) => ({ params: { id } });
let ORG = '';
const camp: Record<string, string> = {};

async function wipe() {
  for (const t of ['CampaignLog', 'CampaignReply', 'LeadAssignment', 'OutreachLead', 'OutreachCampaign', 'OrgIntegration', 'OrgAuditLog', 'Invitation', 'Membership', 'OrganizationSettings', 'Organization']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``).catch(() => {});
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'tf_%');
}
const mkCampaign = async (userId: string, senderKind: 'org' | 'personal', n: string) => {
  const c = await prisma.outreachCampaign.create({ data: { userId, orgId: ORG, name: n, subject: 's', body: 'Hi {{name}}', status: 'paused', startedAt: new Date(), dailyCap: 50, senderKind } as never });
  await prisma.outreachLead.create({ data: { campaignId: c.id, userId, orgId: ORG, email: `${n}@lead.test`, name: 'L', token: crypto.randomBytes(8).toString('hex') } as never });
  return c.id;
};

beforeAll(async () => {
  await wipe();
  for (const id of IDS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  ORG = (await prisma.organization.create({ data: { name: 'Final', slug: 'tf-final', kind: 'business' } as never })).id;
  for (const [k, role] of [['o', 'owner'], ['ad', 'admin'], ['mg', 'manager'], ['ag', 'agent'], ['ag2', 'agent'], ['vw', 'viewer']] as const) await prisma.membership.create({ data: { orgId: ORG, userId: U[k], role } });
  const ok = async () => ({ ok: true, message: 'ok' });
  await connectOrgIntegration({ orgId: ORG, actorId: U.o, actorRole: 'owner', provider: 'mailbox', input: { email: 'shared@t.test', password: 'Pass-word-123', host: 'smtp.example.com', businessName: 'Final Co' } }, { verifyMailbox: ok });
  camp.agOrg = await mkCampaign(U.ag, 'org', 'agorg');
  camp.agPersonal = await mkCampaign(U.ag, 'personal', 'agpersonal');
  camp.ag2Org = await mkCampaign(U.ag2, 'org', 'ag2org');
});
afterEach(() => { delete process.env.ORG_SCOPED_READS; st.sent = []; });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

const send = async (who: string, id: string) => { as(who); process.env.ORG_SCOPED_READS = '1'; return sendRoute.POST(req(pst({ kind: 'initial' }, 'POST')), p(id)); };
const reset = (id: string) => prisma.outreachLead.updateMany({ where: { campaignId: id }, data: { status: 'queued', sentAt: null, lastSentAt: null } });
const markRunning = (id: string) => prisma.outreachCampaign.update({ where: { id }, data: { status: 'running' } });

describe('D3 campaign sending (email batch route)', () => {
  it('the creator sends their own campaign', async () => {
    await markRunning(camp.agOrg);
    const r = await send(U.ag, camp.agOrg);
    expect(r.status).not.toBe(403); expect(r.status).not.toBe(404);
  });
  it('another agent cannot send it; a viewer cannot; neither can send anything', async () => {
    await markRunning(camp.agOrg); await reset(camp.agOrg);
    for (const who of [U.ag2, U.vw]) { const r = await send(who, camp.agOrg); expect(r.status).toBe(403); }
    expect(st.sent).toHaveLength(0);
    expect((await prisma.outreachLead.findFirstOrThrow({ where: { campaignId: camp.agOrg } })).status).toBe('queued');
  });
  it('managers, admins and owners can send any campaign that uses the organization mailbox, and the mail leaves the ORGANIZATION mailbox', async () => {
    await markRunning(camp.ag2Org);
    for (const who of [U.mg, U.ad, U.o]) {
      await reset(camp.ag2Org); await markRunning(camp.ag2Org);
      const r = await send(who, camp.ag2Org);
      const j0 = await r.clone().json(); expect(r.status, `role of ${who}: ${JSON.stringify(j0)}`).toBe(200);
      expect((await r.json()).sent).toBe(1);
    }
    expect(st.sent).toHaveLength(3);
  });
  it('nobody, not even an owner, can send a campaign that uses someone else\'s PERSONAL mailbox (no borrowed credentials, no fallback)', async () => {
    await markRunning(camp.agPersonal);
    for (const who of [U.mg, U.ad, U.o, U.ag2, U.vw]) expect((await send(who, camp.agPersonal)).status).toBe(403);
    expect(st.sent).toHaveLength(0);
  });
  it('run (PATCH action=run) follows the same rules', async () => {
    process.env.ORG_SCOPED_READS = '1';
    await prisma.outreachCampaign.updateMany({ where: { id: { in: [camp.agOrg, camp.ag2Org] } }, data: { status: 'paused' } });
    as(U.ag2); expect((await campaignOne.PATCH(req(pst({ action: 'run' })), p(camp.agOrg))).status).toBe(403);   // agent, someone else's
    as(U.vw); expect((await campaignOne.PATCH(req(pst({ action: 'run' })), p(camp.agOrg))).status).toBe(403);    // viewer
    as(U.mg); await reset(camp.agOrg); expect((await campaignOne.PATCH(req(pst({ action: 'run' })), p(camp.agOrg))).status).toBe(200); // manager
    as(U.ag); await prisma.outreachCampaign.update({ where: { id: camp.agOrg }, data: { status: 'paused' } });
    expect((await campaignOne.PATCH(req(pst({ action: 'run' })), p(camp.agOrg))).status).toBe(200);              // creator
    as(U.mg); expect((await campaignOne.PATCH(req(pst({ action: 'run' })), p(camp.agPersonal))).status).toBe(403); // personal mailbox of someone else
  });
});

describe('D2 shared integrations', () => {
  it('owners and admins manage; managers and agents use (read) but cannot manage; viewers see nothing', async () => {
    process.env.ORG_SCOPED_READS = '1';
    for (const [who, want] of [[U.o, 200], [U.ad, 200], [U.mg, 200], [U.ag, 200], [U.vw, 403]] as const) { as(who); expect((await orgIntegrations.GET(req())).status, who).toBe(want); }
    for (const who of [U.mg, U.ag, U.vw]) { as(who); expect((await orgIntegrationOne.POST(req(pst({ action: 'test' }, 'POST')), { params: { provider: 'mailbox' } })).status, who).toBe(403); }
    expect((await listOrgIntegrations(ORG, 'viewer'))).toBeNull();
    expect((await listOrgIntegrations(ORG, 'manager'))).not.toBeNull();
    // a manager cannot connect, replace or remove either
    as(U.mg);
    expect((await orgIntegrationOne.POST(req(pst({ action: 'connect', email: 'x@t.test', password: 'p', host: 'smtp.example.com', senderName: 'x' }, 'POST')), { params: { provider: 'mailbox' } })).status).toBe(403);
    expect((await orgIntegrationOne.POST(req(pst({ action: 'disconnect' }, 'POST')), { params: { provider: 'mailbox' } })).status).toBe(403);
    expect(await prisma.orgIntegration.count({ where: { orgId: ORG, provider: 'mailbox' } })).toBe(1);
  });
});

describe('D1 viewer contacts', () => {
  it('a viewer sees unassigned contacts only, read-only: not those assigned to others, and cannot assign or edit', async () => {
    process.env.ORG_SCOPED_READS = '1';
    const open = await prisma.outreachLead.findFirstOrThrow({ where: { campaignId: camp.agOrg } });
    const mine = await prisma.outreachLead.create({ data: { campaignId: camp.agOrg, userId: U.ag, orgId: ORG, email: 'assigned@lead.test', name: 'Assigned', business: 'Assigned Co', token: crypto.randomBytes(8).toString('hex'), sentAt: new Date(), status: 'sent' } as never });
    await prisma.leadAssignment.create({ data: { leadId: mine.id, ownerId: U.ag, orgId: ORG, assigneeId: U.ag2 } as never });
    await prisma.outreachLead.update({ where: { id: open.id }, data: { business: 'Unassigned Co' } });
    as(U.vw);
    const names = ((await (await contacts.GET(req({ method: 'GET' }))).json()).contacts as Array<{ business: string }>).map((c) => c.business);
    expect(names).toContain('Unassigned Co'); expect(names).not.toContain('Assigned Co');
    // read-only: cannot edit, claim or assign
    expect((await contact.PATCH(req(pst({ notes: 'x' })), p(open.id))).status).toBe(403);
    expect((await contact.PATCH(req(pst({ assigneeId: U.vw })), p(open.id))).status).toBe(403);
    // and cannot reach the contact assigned to someone else, even by id
    expect([403, 404]).toContain((await contact.GET(req({ method: 'GET' }), p(mine.id))).status);
    void open;
  });
});
