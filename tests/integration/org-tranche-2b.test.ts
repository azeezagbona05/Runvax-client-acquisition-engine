/**
 * Phase 2, tranche 2b, on a REAL disposable MySQL: shared saved prospects, organization-owned integrations (owner/admin only, sealed, audited),
 * explicit campaign sender selection, inbound routing of the shared mailbox, calendar booking permissions, and organization-aware briefs.
 */
import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const st = vi.hoisted(() => ({ uid: 'tb_owner', inbox: [] as Array<{ uid: number; from: string; subject: string; text: string; messageId: string }>, fetches: [] as Array<{ url: string; body: string }> }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: st.uid }), requireUser: async () => ({ ok: true, userId: st.uid }) }));
vi.mock('next-auth/jwt', () => ({ getToken: async () => ({ id: st.uid, plan: 'pro' }) }));
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: st.uid } }) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<object>()), requireFeature: async () => ({ ok: true, plan: 'pro' }) }));
// A transport that only records: nothing in this file can deliver mail.
vi.mock('nodemailer', () => { const createTransport = (o: unknown) => ({ opts: o, sendMail: async () => ({}), verify: async () => true }); return { default: { createTransport }, createTransport }; });
vi.mock('imapflow', () => ({
  ImapFlow: class {
    async connect() {}
    async getMailboxLock() { return { release() {} }; }
    fetch() { const items = st.inbox; return (async function* () { for (const m of items) yield { uid: m.uid, envelope: { from: [{ address: m.from }], subject: m.subject } }; })(); }
    async fetchOne(u: string) { const m = st.inbox.find((x) => String(x.uid) === u)!; return { source: Buffer.from(`From: ${m.from}\r\nTo: shared@t.test\r\nSubject: ${m.subject}\r\nMessage-ID: ${m.messageId}\r\nDate: Mon, 14 Dec 2026 10:00:00 +0000\r\n\r\n${m.text}`) }; }
    async logout() {}
  },
}));

import { prisma } from '@/lib/prisma';
import { ensurePersonalOrg } from '@/lib/org/personal';
import { connectOrgIntegration, listOrgIntegrations, removeOrgIntegration, testOrgIntegration, loadOrgMailbox } from '@/lib/org/integrations';
import { putOrgIntegration } from '@/lib/org/integrationStore';
import { checkSenderChoice, mailboxForCampaign } from '@/lib/org/sender';
import { sendBatch } from '@/lib/outreachSender';
import { checkOrgInbox, checkInbox } from '@/lib/acqInboxReader';
import { sealSecret } from '@/lib/integrations/crypto';
import { backfillOwnership } from '@/lib/org/ownership';
import * as prospects from '@/app/api/prospects/route';
import * as prospectOne from '@/app/api/prospects/[id]/route';
import * as orgIntegrationsRoute from '@/app/api/orgs/integrations/route';
import * as orgIntegrationOne from '@/app/api/orgs/integrations/[provider]/route';
import * as campaignsRoute from '@/app/api/outreach-campaigns/route';
import * as campaignOne from '@/app/api/outreach-campaigns/[id]/route';
import * as repliesRoute from '@/app/api/client-acquisition/replies/route';
import * as book from '@/app/api/client-acquisition/replies/[id]/book/route';
import * as atlasBrief from '@/app/api/atlas/brief/route';
import * as billingBrief from '@/app/api/billing/brief/route';

const U = { o: 'tb_owner', ad: 'tb_admin', mg: 'tb_manager', ag: 'tb_agent', vw: 'tb_viewer', x: 'tb_outsider' };
const IDS = Object.values(U);
const as = (id: string) => { st.uid = id; };
const hdr = (org?: string) => ({ 'content-type': 'application/json', ...(org ? { 'x-org-id': org } : {}) });
const req = (url = '/x', init?: RequestInit & { org?: string }) => new NextRequest('http://x' + url, { ...init, headers: { ...hdr(init?.org), ...(init?.headers as object) } } as never);
const post = (b: unknown, org?: string, m = 'POST') => ({ method: m, body: JSON.stringify(b), org });
const p = (id: string) => ({ params: { id } });
const biz = (id: string, name = id) => ({ id, name, category: 'dentist', categoryTypes: [], address: 'a', rating: 4, reviewCount: 5 });
let P = '', PX = '', BIZ = '';

async function wipe() {
  for (const t of ['OrgBrief', 'OrgIntegration', 'CampaignReply', 'CampaignLog', 'OutreachLead', 'OutreachCampaign', 'Conversation', 'ProspectMemory', 'Prospect', 'UserSettings', 'OrgAuditLog', 'Invitation', 'Membership', 'OrganizationSettings', 'Organization', 'BackfillCheckpoint', 'AtlasBrief', 'BillingBrief']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``).catch(() => {});
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'tb_%');
}
const verify = async () => ({ ok: true, message: 'Sending and reading replies both work.' });
const MAILBOX = { email: 'shared@t.test', password: 'S3cret-pass-word', host: 'smtp.example.com', port: 587, businessName: 'Acme Team' };

beforeAll(async () => {
  await wipe();
  for (const id of IDS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  P = (await ensurePersonalOrg(U.o))!.orgId; PX = (await ensurePersonalOrg(U.x))!.orgId;
  // P is a personal org; make a business org for the integration tests (the personal one stays the legacy mirror).
  const b = await prisma.organization.create({ data: { name: 'Acme', slug: 'tb-acme', kind: 'business' } as never }); BIZ = b.id;
  for (const [k, role] of [['o', 'owner'], ['ad', 'admin'], ['mg', 'manager'], ['ag', 'agent'], ['vw', 'viewer']] as const) {
    await prisma.membership.create({ data: { orgId: BIZ, userId: U[k], role } });
    await prisma.membership.create({ data: { orgId: P, userId: U[k], role } }).catch(() => {});
  }
});
afterEach(() => { delete process.env.ORG_SCOPED_READS; vi.unstubAllGlobals(); st.inbox = []; st.fetches = []; });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('shared saved prospects', () => {
  it('are shared inside the organization, deduplicated per organization, and isolated from others', async () => {
    process.env.ORG_SCOPED_READS = '1';
    as(U.ag); const r1 = await prospects.POST(req('/x', post({ business: biz('b1', 'Alpha Dental') }, BIZ)));
    expect(r1.status).toBe(201);
    expect((await prisma.prospect.findFirstOrThrow({ where: { businessId: 'b1' } })).orgId).toBe(BIZ);
    as(U.mg); const r2 = await prospects.POST(req('/x', post({ business: biz('b1', 'Alpha Dental') }, BIZ)));      // same business, teammate
    expect(r2.status).toBe(200); expect(await prisma.prospect.count({ where: { businessId: 'b1' } })).toBe(1);
    as(U.o); expect(((await (await prospects.GET(req('/x', { org: BIZ }))).json()) as unknown[]).length).toBe(1);
    as(U.x); expect(((await (await prospects.GET(req('/x'))).json()) as unknown[]).length).toBe(0);                  // outsider sees nothing
    const id = (await prisma.prospect.findFirstOrThrow({ where: { businessId: 'b1' } })).id;
    expect((await prospectOne.PATCH(req('/x', post({ notes: 'x' }, undefined, 'PATCH')), p(id))).status).toBe(404);
    expect((await prospectOne.DELETE(req('/x', { method: 'DELETE' }), p(id))).status).toBe(404);
  });
  it('viewers read but cannot save, edit or delete; agents edit but cannot delete others; managers can delete', async () => {
    process.env.ORG_SCOPED_READS = '1';
    const id = (await prisma.prospect.findFirstOrThrow({ where: { businessId: 'b1' } })).id;
    as(U.vw);
    expect(((await (await prospects.GET(req('/x', { org: BIZ }))).json()) as unknown[]).length).toBe(1);
    expect((await prospects.POST(req('/x', post({ business: biz('b2') }, BIZ)))).status).toBe(403);
    expect((await prospectOne.PATCH(req('/x', post({ notes: 'x' }, BIZ, 'PATCH')), p(id))).status).toBe(403);
    expect((await prospectOne.DELETE(req('/x', { method: 'DELETE', org: BIZ }), p(id))).status).toBe(403);
    await prisma.prospect.updateMany({ where: { id }, data: { userId: U.mg } }); // saved by the manager
    as(U.ag); expect((await prospectOne.PATCH(req('/x', post({ notes: 'mine too' }, BIZ, 'PATCH')), p(id))).status).toBe(200);
    expect((await prospectOne.DELETE(req('/x', { method: 'DELETE', org: BIZ }), p(id))).status).toBe(403);
    as(U.ad); expect((await prospectOne.DELETE(req('/x', { method: 'DELETE', org: BIZ }), p(id))).status).toBe(200);
  });
  it('flag off: reads stay account-level (legacy)', async () => {
    as(U.ag); await prospects.POST(req('/x', post({ business: biz('b3') }, BIZ)));
    as(U.o); expect(((await (await prospects.GET(req('/x'))).json()) as unknown[]).length).toBe(0);
  });
  it('backfill stamps existing prospects with the owner\'s personal organization and is idempotent', async () => {
    await prisma.prospect.create({ data: { userId: U.x, businessId: 'old1', businessName: 'Old', businessData: {} } });
    const r = await backfillOwnership('Prospect', { restart: true, maxBatches: 100 });
    expect(r.unmatched).toBe(0);
    expect((await prisma.prospect.findFirstOrThrow({ where: { businessId: 'old1' } })).orgId).toBe(PX);
    expect((await backfillOwnership('Prospect', { restart: true, maxBatches: 100 })).updated).toBe(0);
  });
});

describe('organization integrations', () => {
  const A = (role: 'owner' | 'admin' | 'manager' | 'agent' | 'viewer', userId = 'tb_owner') => ({ orgId: BIZ, actorId: userId, actorRole: role });
  it('only owners and admins can connect, test, replace or remove; every change is audited without secrets', async () => {
    for (const role of ['manager', 'agent', 'viewer'] as const) {
      expect((await connectOrgIntegration({ ...A(role), provider: 'mailbox', input: MAILBOX }, { verifyMailbox: verify })).ok).toBe(false);
      expect((await testOrgIntegration({ ...A(role), provider: 'mailbox' })).ok).toBe(false);
      expect((await removeOrgIntegration({ ...A(role), provider: 'mailbox' })).ok).toBe(false);
    }
    expect(await prisma.orgIntegration.count({ where: { orgId: BIZ } })).toBe(0);
    expect((await connectOrgIntegration({ ...A('owner'), provider: 'mailbox', input: MAILBOX }, { verifyMailbox: verify })).ok).toBe(true);
    expect((await connectOrgIntegration({ ...A('admin', U.ad), provider: 'mailbox', input: { ...MAILBOX, password: 'Another-pass-1' } }, { verifyMailbox: verify })).ok).toBe(true); // replace
    const logs = await prisma.orgAuditLog.findMany({ where: { orgId: BIZ, targetType: 'integration' }, orderBy: { at: 'asc' } });
    expect(logs.map((l) => l.action)).toEqual(['integration.connected', 'integration.replaced']);
    expect(JSON.stringify(logs)).not.toContain('S3cret'); expect(JSON.stringify(logs)).not.toContain('Another-pass');
  });
  it('secrets are sealed at rest and never appear in what members can read', async () => {
    const row = await prisma.orgIntegration.findFirstOrThrow({ where: { orgId: BIZ, provider: 'mailbox' } });
    expect(row.secret).toBeTruthy(); expect(row.secret).not.toContain('Another-pass'); expect(JSON.stringify(row.meta)).not.toContain('pass');
    for (const role of ['owner', 'admin', 'manager', 'agent'] as const) {
      const v = await listOrgIntegrations(BIZ, role);
      expect(JSON.stringify(v)).not.toMatch(/Another-pass|S3cret|secret|password/i);
      expect(v!.find((x) => x.provider === 'mailbox')?.state).toBe('connected');
    }
    expect(await listOrgIntegrations(BIZ, 'viewer')).toBeNull();
    expect((await listOrgIntegrations(BIZ, 'agent'))!.every((v) => !('connectedBy' in v))).toBe(true);
  });
  it('the HTTP routes enforce the same roles and are isolated per organization', async () => {
    as(U.ag);
    expect((await orgIntegrationOne.POST(req('/x', post({ action: 'connect', ...MAILBOX }, BIZ)), { params: { provider: 'mailbox' } })).status).toBe(403);
    expect((await orgIntegrationOne.POST(req('/x', post({ action: 'disconnect' }, BIZ)), { params: { provider: 'mailbox' } })).status).toBe(403);
    const list = await (await orgIntegrationsRoute.GET(req('/x', { org: BIZ }))).json();
    expect(list.canManage).toBe(false); expect(JSON.stringify(list)).not.toMatch(/Another-pass|secret/i);
    as(U.vw); expect((await orgIntegrationsRoute.GET(req('/x', { org: BIZ }))).status).toBe(403);
    as(U.x); const other = await (await orgIntegrationsRoute.GET(req('/x', { org: BIZ }))).json();           // not a member of BIZ: falls back to their own org
    expect((other.integrations as Array<{ provider: string; state: string }>).every((i) => i.state === 'not_connected')).toBe(true);
    as(U.ag); expect((await orgIntegrationOne.POST(req('/x', post({ action: 'connect' }, BIZ)), { params: { provider: 'nope' } })).status).toBe(403); // role gate runs before provider lookup
  });
  it('webhook and WhatsApp connect, validate with the provider, and keep credentials server-side', async () => {
    const w = await connectOrgIntegration({ ...A('owner'), provider: 'webhooks', input: { url: 'https://hooks.example.com/x' } }, { deliver: async () => ({ ok: true, status: 200 }) });
    expect(w.ok).toBe(true); expect(typeof w.data?.secret).toBe('string');
    expect((await connectOrgIntegration({ ...A('owner'), provider: 'webhooks', input: { url: 'http://insecure.example.com' } }, { deliver: async () => ({ ok: true, status: 200 }) })).ok).toBe(false);
    const bad = await connectOrgIntegration({ ...A('owner'), provider: 'wa', input: { phoneNumberId: '1234567890', accessToken: 'x'.repeat(30) } }, { fetchJson: async () => ({ ok: false, body: { error: {} } }) });
    expect(bad.ok).toBe(false);
    const good = await connectOrgIntegration({ ...A('owner'), provider: 'wa', input: { phoneNumberId: '1234567890', accessToken: 'TOKEN-'.repeat(8) } }, { fetchJson: async () => ({ ok: true, body: { display_phone_number: '+234 800 000 0000' } }) });
    expect(good.ok).toBe(true); expect(JSON.stringify(good)).not.toContain('TOKEN-');
    expect(JSON.stringify(await listOrgIntegrations(BIZ, 'admin'))).not.toContain('TOKEN-');
    const row = await prisma.orgIntegration.findFirstOrThrow({ where: { orgId: BIZ, provider: 'wa' } });
    expect(row.secret).not.toContain('TOKEN-');
  });
});

describe('campaign sender selection and routing', () => {
  let personalCamp = '', orgCamp = '';
  it('is explicit: personal by default; shared only by a role that may use it and only if the mailbox is connected', async () => {
    expect((await checkSenderChoice('org', { orgId: BIZ, role: 'agent' })).ok).toBe(true);
    expect((await checkSenderChoice('org', { orgId: BIZ, role: 'viewer' })).ok).toBe(false);
    expect((await checkSenderChoice('org', { orgId: PX, role: 'owner' })).ok).toBe(false);                    // an org with no shared mailbox
    expect((await checkSenderChoice('bogus', { orgId: BIZ, role: 'owner' })).ok).toBe(false);
    process.env.ORG_SCOPED_READS = '1'; as(U.ag);
    const created = await campaignsRoute.POST(req('/x', post({ name: 'Personal', subject: 'Hi', body: 'Hello there, short body text.' }, BIZ)));
    expect(created.status).toBe(201); personalCamp = (await created.json()).id;
    expect((await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: personalCamp } })).senderKind).toBe('personal');
    const org = await campaignsRoute.POST(req('/x', post({ name: 'Shared', subject: 'Hi', body: 'Hello there, short body text.', senderKind: 'org' }, BIZ)));
    expect(org.status).toBe(201); orgCamp = (await org.json()).id;
    expect((await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: orgCamp } })).senderKind).toBe('org');
    as(U.vw); expect((await campaignsRoute.POST(req('/x', post({ name: 'V', subject: 'Hi', body: 'Hello there, short body text.', senderKind: 'org' }, BIZ)))).status).toBe(403);
  });
  it('never falls back silently between personal and shared senders', async () => {
    await prisma.userSettings.upsert({ where: { userId: U.ag }, create: { userId: U.ag, smtpHost: 'smtp.example.com', smtpPort: 587, smtpUser: 'agent@t.test', smtpPass: sealSecret('pw'), senderName: 'Agent' }, update: { smtpHost: 'smtp.example.com', smtpUser: 'agent@t.test', smtpPass: sealSecret('pw'), senderName: 'Agent' } });
    const personal = await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: personalCamp } });
    const shared = await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: orgCamp } });
    expect((await mailboxForCampaign(personal, U.ag))?.fromAddress).toBe('agent@t.test');
    expect((await mailboxForCampaign(shared, U.ag))?.fromAddress).toBe('shared@t.test');
    await prisma.orgIntegration.updateMany({ where: { orgId: BIZ, provider: 'mailbox' }, data: { status: 'error' } });
    expect(await mailboxForCampaign(shared, U.ag)).toBeNull();                                           // the creator's personal mailbox is NOT used instead
    const lead = await prisma.outreachLead.create({ data: { campaignId: orgCamp, userId: U.ag, orgId: BIZ, email: 'queued@x.test', token: 'tok_tb_q', status: 'queued' } });
    await prisma.outreachCampaign.update({ where: { id: orgCamp }, data: { status: 'running', startedAt: new Date() } });
    const out = await sendBatch({ campaignId: orgCamp, userId: U.ag, kind: 'initial', max: 5 });
    expect(out.aborted).toBe('no_mailbox'); expect(out.message).toMatch(/shared mailbox/i);
    expect((await prisma.outreachLead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('queued');
    await prisma.orgIntegration.updateMany({ where: { orgId: BIZ, provider: 'mailbox' }, data: { status: 'connected' } });
  });
  it('removing the shared mailbox pauses the campaigns that send from it', async () => {
    await prisma.outreachCampaign.update({ where: { id: orgCamp }, data: { status: 'running' } });
    expect((await removeOrgIntegration({ orgId: BIZ, actorId: U.o, actorRole: 'owner', provider: 'mailbox' })).ok).toBe(true);
    expect((await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: orgCamp } })).status).toBe('paused');
    await connectOrgIntegration({ orgId: BIZ, actorId: U.o, actorRole: 'owner', provider: 'mailbox', input: MAILBOX }, { verifyMailbox: verify });
  });
  it('replies arriving in the shared mailbox are filed on the right contact and campaign creator, visible to the organization, and not to others', async () => {
    process.env.ORG_SCOPED_READS = '1';
    const lead = await prisma.outreachLead.create({ data: { campaignId: orgCamp, userId: U.ag, orgId: BIZ, email: 'buyer@x.test', token: 'tok_tb_b', status: 'sent', sentAt: new Date(Date.now() - 86_400_000) } });
    // The same address in ANOTHER organization's campaign must not be claimed by this mailbox.
    const campX = await prisma.outreachCampaign.create({ data: { userId: U.x, orgId: PX, name: 'X', subject: 's', body: 'b' } });
    const leadX = await prisma.outreachLead.create({ data: { campaignId: campX.id, userId: U.x, orgId: PX, email: 'buyer@x.test', token: 'tok_tb_x', status: 'sent', sentAt: new Date(Date.now() - 86_400_000) } });
    st.inbox = [{ uid: 1, from: 'buyer@x.test', subject: 'Re: Hi', text: 'Yes, interested. Call me tomorrow.', messageId: '<m1@x.test>' }];
    const personalFirst = await checkInbox(U.ag);                                                      // the creator's own inbox: this campaign is not theirs to read
    expect(personalFirst.ok ? personalFirst.replies : 0).toBe(0);
    const r = await checkOrgInbox(BIZ);
    expect(r.ok && r.replies).toBe(1);
    const reply = await prisma.campaignReply.findFirstOrThrow({ where: { leadId: lead.id } });
    expect(reply.userId).toBe(U.ag); expect(reply.campaignId).toBe(orgCamp);
    expect(await prisma.campaignReply.count({ where: { leadId: leadX.id } })).toBe(0);
    const again = await checkOrgInbox(BIZ); expect(again.ok && again.replies).toBe(0);                  // idempotent
    as(U.mg); const seen = await (await repliesRoute.GET(req('/x', { org: BIZ }))).json();
    expect((seen.replies as Array<{ leadId: string }>).some((x) => x.leadId === lead.id)).toBe(true);
    as(U.x); const other = await (await repliesRoute.GET(req('/x'))).json();
    expect((other.replies as Array<{ leadId: string }>).some((x) => x.leadId === lead.id)).toBe(false);
  });
});

describe('calendar ownership and booking', () => {
  it('books on the explicitly chosen calendar only, for roles that may, on contacts they can see', async () => {
    process.env.ORG_SCOPED_READS = '1';
    const reply = await prisma.campaignReply.findFirstOrThrow({ where: { fromEmail: 'buyer@x.test', userId: U.ag } });
    const when = new Date(Date.now() + 3 * 86_400_000).toISOString();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      st.fetches.push({ url: String(url), body: String(init?.body ?? '') });
      if (String(url).includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
      return new Response(JSON.stringify({ htmlLink: 'https://cal/x', hangoutLink: 'https://meet/x' }), { status: 200 });
    }));
    // No organization calendar yet.
    as(U.mg); expect((await book.POST(req('/x', post({ start: when, calendar: 'org' }, BIZ)), p(reply.id))).status).toBe(409);
    await putOrgIntegration(BIZ, 'gcal', U.o, { refreshToken: 'ORG_REFRESH' }, { email: 'team@t.test', tz: 'UTC' });
    as(U.vw); expect((await book.POST(req('/x', post({ start: when, calendar: 'org' }, BIZ)), p(reply.id))).status).toBe(404);   // a viewer cannot even reach it
    as(U.mg); expect((await book.POST(req('/x', post({ start: when, calendar: 'bogus' }, BIZ)), p(reply.id))).status).toBe(400);
    const ok = await book.POST(req('/x', post({ start: when, calendar: 'org' }, BIZ)), p(reply.id));
    expect(ok.status).toBe(200);
    expect(st.fetches.some((f) => f.url.includes('oauth2') && f.body.includes('ORG_REFRESH'))).toBe(true);
    as(U.x); expect((await book.POST(req('/x', post({ start: when, calendar: 'org' })), p(reply.id))).status).toBe(404);          // another organization cannot book on it
  });
});

describe('organization-aware briefs', () => {
  it('a business organization gets its own private brief per person; personal history is untouched; nothing leaks across organizations', async () => {
    process.env.ORG_SCOPED_READS = '1';
    await prisma.prospect.create({ data: { userId: U.o, orgId: BIZ, businessId: 'brief1', businessName: 'Brief Co', businessData: {}, stage: 'found', updatedAt: new Date(Date.now() - 30 * 86_400_000) } });
    await prisma.atlasBrief.create({ data: { userId: U.ag, date: new Date().toISOString().split('T')[0], summary: 'PERSONAL HISTORY', recommendations: [] } });
    as(U.ag);
    const org = await (await atlasBrief.GET(req('/x', { org: BIZ }))).json();
    expect(org.summary).not.toContain('PERSONAL HISTORY');
    expect(await prisma.orgBrief.count({ where: { orgId: BIZ, userId: U.ag, kind: 'atlas' } })).toBe(1);
    const personal = await (await atlasBrief.GET(req('/x', { org: P }))).json();                          // the personal organization still uses the personal table
    expect(personal.summary).toBe('PERSONAL HISTORY');
    as(U.mg); await atlasBrief.GET(req('/x', { org: BIZ }));
    expect(await prisma.orgBrief.count({ where: { orgId: BIZ, kind: 'atlas' } })).toBe(2);                 // one each, never shared
    as(U.x); const x = await (await atlasBrief.GET(req('/x'))).json();
    expect(JSON.stringify(x)).not.toContain('Brief Co');
    as(U.ag); const bill = await (await billingBrief.GET(req('/x', { org: BIZ }))).json(); expect(bill).toHaveProperty('summary');
    expect(await prisma.orgBrief.count({ where: { orgId: BIZ, userId: U.ag, kind: 'billing' } })).toBe(1);
  });
  it('flag off: briefs behave exactly as before (personal tables only)', async () => {
    as(U.o); await atlasBrief.GET(req('/x', { org: BIZ }));
    expect(await prisma.orgBrief.count({ where: { userId: U.o } })).toBe(0);
    expect(await prisma.atlasBrief.count({ where: { userId: U.o } })).toBe(1);
  });
  it('wallets and credits are untouched by any of this', async () => {
    expect(await prisma.emailWallet.count({ where: { userId: { in: IDS } } })).toBe(0);
  });
});
void loadOrgMailbox;
