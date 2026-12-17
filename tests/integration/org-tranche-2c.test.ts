/**
 * Final review items, on a REAL disposable MySQL:
 *  1. saved prospects are unique PER ORGANIZATION (two organizations can each save the same business; one cannot save it twice; a 409 reveals nothing)
 *  2. saved-prospect deletion policy (owner/admin/manager yes; agent/viewer no), soft delete, who/when recorded, audited, re-save restores
 *  3. organization WhatsApp campaign sending: explicit sender, role + org checks, no silent fallback, per-number warm-up, reply routing, no credential leakage
 */
import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const st = vi.hoisted(() => ({ uid: 'tc_owner', fetches: [] as Array<{ url: string; auth: string; body: string }> }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: st.uid }), requireUser: async () => ({ ok: true, userId: st.uid }) }));
vi.mock('next-auth/jwt', () => ({ getToken: async () => ({ id: st.uid, plan: 'pro' }) }));
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: st.uid } }) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<object>()), requireFeature: async () => ({ ok: true, plan: 'pro' }) }));

import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { connectOrgIntegration, listOrgIntegrations, removeOrgIntegration } from '@/lib/org/integrations';
import { checkWaSenderChoice } from '@/lib/org/sender';
import { sendWhatsAppBatch, waState } from '@/lib/waCampaign';
import { orgVerifyToken } from '@/lib/waWebhook';
import * as prospects from '@/app/api/prospects/route';
import * as prospectOne from '@/app/api/prospects/[id]/route';
import * as campaignsRoute from '@/app/api/outreach-campaigns/route';
import * as campaignOne from '@/app/api/outreach-campaigns/[id]/route';
import * as waRoute from '@/app/api/outreach-campaigns/[id]/whatsapp/route';
import * as orgHook from '@/app/api/whatsapp/webhook/org/[orgId]/route';
import { sealSecret } from '@/lib/integrations/crypto';

const U = { o: 'tc_owner', ad: 'tc_admin', mg: 'tc_manager', ag: 'tc_agent', vw: 'tc_viewer', x: 'tc_other' };
const IDS = Object.values(U);
const as = (id: string) => { st.uid = id; };
const req = (url = '/x', init?: RequestInit & { org?: string }) => new NextRequest('http://x' + url, { ...init, headers: { 'content-type': 'application/json', ...(init?.org ? { 'x-org-id': init.org } : {}), ...(init?.headers as object) } } as never);
const post = (b: unknown, org?: string, m = 'POST') => ({ method: m, body: JSON.stringify(b), org });
const p = (id: string) => ({ params: { id } });
const biz = (id: string, name = id) => ({ id, name, category: 'dentist', categoryTypes: [], address: 'a', rating: 4, reviewCount: 5 });
let A = '', B = '';
const TOKEN = 'EAAG-org-whatsapp-token-0123456789';
const APP_SECRET = 'org-app-secret-xyz';

async function wipe() {
  for (const t of ['LeadWhatsApp', 'CampaignReply', 'CampaignLog', 'OutreachLead', 'OutreachCampaign', 'Conversation', 'ProspectMemory', 'Prospect', 'OrgIntegration', 'UserSettings', 'OrgAuditLog', 'Invitation', 'Membership', 'OrganizationSettings', 'Organization']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``).catch(() => {});
  await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'tc_%');
}
const fetchJson = async (url: string) => (url.includes('message_templates') ? { ok: true, body: { data: [{ name: 'hello_tpl', status: 'APPROVED' }] } } : { ok: true, body: { display_phone_number: '+1 555 0100' } });
const connectWa = (orgId: string, role: 'owner' | 'admin' | 'manager' | 'agent' | 'viewer' = 'owner', userId = U.o, templateName = 'hello_tpl') =>
  connectOrgIntegration({ orgId, actorId: userId, actorRole: role, provider: 'wa', input: { phoneNumberId: '1234567890', accessToken: TOKEN, wabaId: '999111', templateName, appSecret: APP_SECRET } }, { fetchJson });

beforeAll(async () => {
  await wipe();
  for (const id of IDS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  A = (await prisma.organization.create({ data: { name: 'Org A', slug: 'tc-a', kind: 'business' } as never })).id;
  B = (await prisma.organization.create({ data: { name: 'Org B', slug: 'tc-b', kind: 'business' } as never })).id;
  for (const [k, role] of [['o', 'owner'], ['ad', 'admin'], ['mg', 'manager'], ['ag', 'agent'], ['vw', 'viewer']] as const) await prisma.membership.create({ data: { orgId: A, userId: U[k], role } });
  await prisma.membership.create({ data: { orgId: B, userId: U.x, role: 'owner' } });
  await prisma.membership.create({ data: { orgId: B, userId: U.o, role: 'owner' } }); // the owner of A also owns B
});
afterEach(() => { delete process.env.ORG_SCOPED_READS; vi.unstubAllGlobals(); st.fetches = []; });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('saved prospects are unique per organization', () => {
  it('two organizations independently save the same business; neither sees or learns about the other', async () => {
    process.env.ORG_SCOPED_READS = '1';
    as(U.o);
    expect((await prospects.POST(req('/x', post({ business: biz('shared-1', 'Same Clinic') }, A)))).status).toBe(201);
    expect((await prospects.POST(req('/x', post({ business: biz('shared-1', 'Same Clinic') }, B)))).status).toBe(201); // same person, other org: allowed
    as(U.x);
    expect((await prospects.POST(req('/x', post({ business: biz('shared-1', 'Same Clinic') }, B)))).status).toBe(200); // teammate in B gets B's record
    const rows = await prisma.prospect.findMany({ where: { businessId: 'shared-1' }, orderBy: { orgId: 'asc' } });
    expect(rows.map((r) => r.orgId).sort()).toEqual([A, B].sort());
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
    // Independent ownership: working the record in A does not touch B's.
    const inA = rows.find((r) => r.orgId === A)!, inB = rows.find((r) => r.orgId === B)!;
    as(U.ag); expect((await prospectOne.PATCH(req('/x', post({ stage: 'won', notes: 'A only' }, A, 'PATCH')), p(inA.id))).status).toBe(200);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: inB.id } })).stage).not.toBe('won');
    // An agent of A cannot reach B's record by id.
    expect((await prospectOne.PATCH(req('/x', post({ notes: 'x' }, A, 'PATCH')), p(inB.id))).status).toBe(404);
    expect((await prospectOne.DELETE(req('/x', { method: 'DELETE', org: A }), p(inB.id))).status).toBe(404);
  });
  it('the database itself refuses a second live record for one business in one organization, and the 409 says nothing about other organizations', async () => {
    process.env.ORG_SCOPED_READS = '1';
    await expect(prisma.prospect.create({ data: { userId: U.ag, orgId: A, businessId: 'shared-1', businessName: 'dup', businessData: {} } })).rejects.toMatchObject({ code: 'P2002' });
    // Real conflict path: with organization reads off the app-level lookup only sees the caller's own rows, so a teammate's save reaches the database constraint.
    delete process.env.ORG_SCOPED_READS;
    as(U.mg);
    const r = await prospects.POST(req('/x', post({ business: biz('shared-1', 'Same Clinic') }, A)));
    expect(r.status).toBe(409);
    const j = await r.json();
    expect(j.code).toBe('PROSPECT_EXISTS');
    expect(JSON.stringify(j)).not.toMatch(/other organi|tc-b|Org B/i);
    expect(JSON.stringify(j)).not.toContain(B);
    expect(await prisma.prospect.count({ where: { businessId: 'shared-1', orgId: A } })).toBe(1);
  });
});

describe('saved-prospect deletion policy (soft delete)', () => {
  const del = (org: string, id: string) => prospectOne.DELETE(req('/x', { method: 'DELETE', org }), p(id));
  it('owner, admin and manager may delete; agent and viewer may not; the row survives as a tombstone with who and when', async () => {
    process.env.ORG_SCOPED_READS = '1';
    const mk = async (bid: string) => (await prisma.prospect.create({ data: { userId: U.ag, orgId: A, businessId: bid, businessName: bid, businessData: {} } })).id;
    const id = await mk('del-1');
    for (const u of [U.ag, U.vw]) { as(u); expect((await del(A, id)).status).toBe(403); } // even the agent who saved it
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id } })).deletedAt).toBeNull();
    for (const [u, bid] of [[U.o, 'del-o'], [U.ad, 'del-ad'], [U.mg, 'del-mg']] as const) {
      const rid = await mk(bid); as(u);
      expect((await del(A, rid)).status).toBe(200);
      const row = await prisma.prospect.findFirst({ where: { id: rid, deletedAt: { not: null } } });
      expect(row?.deletedById).toBe(u); expect(row?.deletedAt).toBeInstanceOf(Date);
      expect(await prisma.orgAuditLog.count({ where: { orgId: A, action: 'prospect.deleted', targetId: rid, actorId: u } })).toBe(1);
      as(U.ag); expect(((await (await prospects.GET(req('/x', { org: A }))).json()) as Array<{ id: string; _dbId?: string }>).some((x) => x._dbId === rid || x.id === rid)).toBe(false);
    }
  });
  it('deleting in one organization leaves the other organization\'s record and the business identity untouched', async () => {
    process.env.ORG_SCOPED_READS = '1';
    const inB = await prisma.prospect.findFirstOrThrow({ where: { orgId: B, businessId: 'shared-1' } });
    const inA = await prisma.prospect.findFirstOrThrow({ where: { orgId: A, businessId: 'shared-1' } });
    as(U.mg); expect((await del(A, inA.id)).status).toBe(200);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: inB.id } })).deletedAt).toBeNull();
    as(U.o); expect(((await (await prospects.GET(req('/x', { org: B }))).json()) as unknown[]).length).toBeGreaterThan(0);
  });
  it('saving the business again restores the deleted record (no duplicate) and is audited', async () => {
    process.env.ORG_SCOPED_READS = '1';
    as(U.ag);
    const r = await prospects.POST(req('/x', post({ business: biz('shared-1', 'Same Clinic') }, A)));
    expect(r.status).toBe(201);
    const rows = await prisma.prospect.findMany({ where: { orgId: A, businessId: 'shared-1' } });
    expect(rows).toHaveLength(1); expect(rows[0].deletedAt).toBeNull(); expect(rows[0].deletedById).toBeNull();
    expect(await prisma.orgAuditLog.count({ where: { orgId: A, action: 'prospect.restored', targetId: rows[0].id } })).toBe(1);
  });
  it('flag off (legacy): the row owner may delete their own, nobody else', async () => {
    const id = (await prisma.prospect.create({ data: { userId: U.ag, orgId: A, businessId: 'legacy-1', businessName: 'l', businessData: {} } })).id;
    as(U.mg); expect((await del(A, id)).status).toBe(404); // not theirs, and reads are account-level
    as(U.ag); expect((await del(A, id)).status).toBe(200);
    expect((await prisma.prospect.findFirst({ where: { id, deletedAt: { not: null } } }))?.deletedById).toBe(U.ag);
  });
});

describe('organization WhatsApp sending', () => {
  let campA = '', campPersonal = '', leadWa = '';
  const mkCampaign = async (data: Record<string, unknown>) => (await prisma.outreachCampaign.create({ data: { userId: U.ag, name: 'c', subject: 's', body: 'b', status: 'running', dailyCap: 50, ...data } as never })).id;
  const mkLead = async (campaignId: string, orgId: string | null, phone: string, userId = U.ag) => {
    const l = await prisma.outreachLead.create({ data: { campaignId, userId, orgId, email: `${phone}@lead.test`, name: 'Lead', business: 'Biz', token: crypto.randomBytes(8).toString('hex') } as never });
    await prisma.leadWhatsApp.create({ data: { userId, campaignId, leadId: l.id, phone } });
    return l.id;
  };
  const stubMeta = (ok = true) => vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { st.fetches.push({ url, auth: String((init.headers as Record<string, string>)?.Authorization), body: String(init.body) }); return new Response(JSON.stringify(ok ? { messages: [{ id: 'wamid.X' }] } : { error: { message: 'nope' } }), { status: ok ? 200 : 400 }); });
  const acc = (role: string | null, orgId: string | null) => ({ where: orgId ? { orgId } : { userId: U.ag }, role });

  it('only owners and admins can connect the organization number; secrets are sealed and never returned', async () => {
    for (const role of ['manager', 'agent', 'viewer'] as const) expect((await connectWa(A, role, U.mg)).ok).toBe(false);
    expect(await prisma.orgIntegration.count({ where: { orgId: A, provider: 'wa' } })).toBe(0);
    expect((await connectWa(A)).ok).toBe(true);
    const row = await prisma.orgIntegration.findFirstOrThrow({ where: { orgId: A, provider: 'wa' } });
    expect(JSON.stringify(row)).not.toContain(TOKEN); expect(JSON.stringify(row)).not.toContain(APP_SECRET);
    const view = await listOrgIntegrations(A, 'agent');
    expect(JSON.stringify(view)).not.toContain(TOKEN); expect(JSON.stringify(view)).not.toContain(APP_SECRET);
    expect((await listOrgIntegrations(A, 'viewer'))).toBeNull();
    const adminView = (await listOrgIntegrations(A, 'admin'))!.find((v) => v.provider === 'wa')!;
    expect(adminView.extra?.verifyToken).toBe(orgVerifyToken(A)); // the non-secret callback details are shown to managers of the integration only
    expect((await listOrgIntegrations(A, 'agent'))!.find((v) => v.provider === 'wa')!.extra).toBeUndefined();
    expect(await prisma.orgAuditLog.count({ where: { orgId: A, targetType: 'integration', targetId: 'wa' } })).toBe(1);
  });

  it('the campaign must CHOOSE the organization number; role, membership and connection are checked', async () => {
    expect((await checkWaSenderChoice('org', { orgId: A, role: 'viewer' })).ok).toBe(false);
    expect((await checkWaSenderChoice('org', { orgId: A, role: null })).ok).toBe(false);
    expect((await checkWaSenderChoice('org', { orgId: null, role: 'owner' })).ok).toBe(false);
    expect((await checkWaSenderChoice('org', { orgId: B, role: 'owner' })).ok).toBe(false); // B has no WhatsApp connected
    expect((await checkWaSenderChoice('bogus', { orgId: A, role: 'owner' })).ok).toBe(false);
    expect(await checkWaSenderChoice('org', { orgId: A, role: 'agent' })).toEqual({ ok: true, kind: 'org' });
    expect(await checkWaSenderChoice(undefined, { orgId: A, role: 'agent' })).toEqual({ ok: true, kind: undefined });
    // through the API
    process.env.ORG_SCOPED_READS = '1';
    as(U.vw); expect((await campaignsRoute.POST(req('/x', post({ name: 'n', subject: 's', body: 'b {{name}}', waSenderKind: 'org' }, A)))).status).toBeGreaterThanOrEqual(400);
    as(U.x); expect((await campaignsRoute.POST(req('/x', post({ name: 'n', subject: 's', body: 'b', waSenderKind: 'org' }, A)))).status).toBeGreaterThanOrEqual(400); // not a member of A
    as(U.ag);
    const r = await campaignsRoute.POST(req('/x', post({ name: 'WA org', subject: 'Hello', body: 'Hi {{name}}', waSenderKind: 'org' }, A)));
    expect(r.status).toBe(201);
    campA = (await r.json()).id;
    expect((await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: campA } })).waSenderKind).toBe('org');
    const d = await campaignsRoute.POST(req('/x', post({ name: 'WA personal', subject: 'Hello', body: 'Hi {{name}}' }, A)));
    campPersonal = (await d.json()).id;
    expect((await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: campPersonal } })).waSenderKind).toBe('personal'); // default: personal, never inferred
  });

  it('sends from the organization number with its own credentials, counts toward the org warm-up, and never uses the sender\'s personal settings', async () => {
    process.env.ORG_SCOPED_READS = '1';
    await prisma.userSettings.create({ data: { userId: U.ag, waPhoneNumberId: '5550001111', waAccessToken: 'PERSONAL-TOKEN-should-never-be-used', waTemplateName: 'personal_tpl', waTemplateStatus: 'APPROVED' } as never });
    await prisma.outreachCampaign.update({ where: { id: campA }, data: { status: 'running' } });
    leadWa = await mkLead(campA, A, '15550000001');
    stubMeta();
    as(U.mg);
    const r = await sendWhatsAppBatch(U.mg, campA, acc('manager', A));
    expect(r).toMatchObject({ sent: 1, failed: 0 });
    expect(st.fetches).toHaveLength(1);
    expect(st.fetches[0].url).toContain('/1234567890/messages'); expect(st.fetches[0].auth).toBe(`Bearer ${TOKEN}`); expect(st.fetches[0].body).toContain('hello_tpl');
    expect(JSON.stringify(st.fetches)).not.toContain('PERSONAL');
    expect((await prisma.leadWhatsApp.findUniqueOrThrow({ where: { leadId: leadWa } })).sentAt).not.toBeNull();
    // org warm-up counter is the organization's, independent of the creator's personal number
    const orgState = await waState(U.mg, campA, acc('manager', A));
    expect(orgState.sentToday).toBe(1);
    const personalState = await waState(U.ag, campPersonal, acc('agent', A));
    expect(personalState.sentToday).toBe(0);
  });

  it('rejects: viewer, outsider, other-organization access, and a teammate driving someone else\'s PERSONAL-number campaign', async () => {
    process.env.ORG_SCOPED_READS = '1'; stubMeta();
    await mkLead(campA, A, '15550000002');
    expect(await sendWhatsAppBatch(U.vw, campA, acc('viewer', A))).toMatchObject({ error: expect.stringMatching(/role/i) });
    expect(await sendWhatsAppBatch(U.x, campA, { where: { orgId: B }, role: 'owner' })).toEqual({ error: 'Campaign not found.' }); // B's scope cannot see A's campaign
    await prisma.outreachCampaign.update({ where: { id: campPersonal }, data: { status: 'running' } });
    await mkLead(campPersonal, A, '15550000003');
    expect(await sendWhatsAppBatch(U.mg, campPersonal, acc('manager', A))).toMatchObject({ error: expect.stringMatching(/creator/i) });
    expect(st.fetches).toHaveLength(0);
    // the same route-level checks
    as(U.vw); expect((await waRoute.POST(req('/x', { method: 'POST', org: A }), p(campA))).status).toBe(403);
  });

  it('no silent fallback: disconnected, errored or template-not-approved org number blocks sending, and personal WhatsApp is never used instead', async () => {
    process.env.ORG_SCOPED_READS = '1'; stubMeta();
    await prisma.outreachCampaign.update({ where: { id: campA }, data: { status: 'running' } });
    // errored
    await prisma.orgIntegration.updateMany({ where: { orgId: A, provider: 'wa' }, data: { status: 'error' } });
    expect(await sendWhatsAppBatch(U.ag, campA, acc('agent', A))).toMatchObject({ error: expect.stringMatching(/needs attention/i) });
    expect((await waState(U.ag, campA, acc('agent', A))).blocker).toMatch(/needs attention/i);
    await prisma.orgIntegration.updateMany({ where: { orgId: A, provider: 'wa' }, data: { status: 'connected' } });
    // template not approved
    const row = await prisma.orgIntegration.findFirstOrThrow({ where: { orgId: A, provider: 'wa' } });
    await prisma.orgIntegration.update({ where: { id: row.id }, data: { meta: { ...(row.meta as object), templateStatus: 'PENDING' } } });
    expect(await sendWhatsAppBatch(U.ag, campA, acc('agent', A))).toMatchObject({ error: expect.stringMatching(/template/i) });
    await prisma.orgIntegration.update({ where: { id: row.id }, data: { meta: row.meta as object } });
    // disconnected
    expect((await removeOrgIntegration({ orgId: A, actorId: U.ad, actorRole: 'admin', provider: 'wa' })).ok).toBe(true);
    expect(await sendWhatsAppBatch(U.ag, campA, acc('agent', A))).toMatchObject({ error: expect.stringMatching(/not connected/i) });
    expect(st.fetches).toHaveLength(0); // the creator's connected personal number was NOT used
    // and a campaign cannot be switched to the org number while it is disconnected
    expect((await checkWaSenderChoice('org', { orgId: A, role: 'owner' })).ok).toBe(false);
  });

  it('running campaigns cannot swap their WhatsApp number; personal WhatsApp sending still works exactly as before', async () => {
    process.env.ORG_SCOPED_READS = '1'; stubMeta();
    await connectWa(A);
    as(U.ag);
    expect((await campaignOne.PATCH(req('/x', post({ waSenderKind: 'personal' }, A, 'PATCH')), p(campA))).status).toBe(409);
    await prisma.outreachCampaign.update({ where: { id: campA }, data: { status: 'paused' } });
    expect((await campaignOne.PATCH(req('/x', post({ waSenderKind: 'personal' }, A, 'PATCH')), p(campA))).status).toBe(200);
    expect((await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: campA } })).waSenderKind).toBe('personal');
    await prisma.outreachCampaign.update({ where: { id: campA }, data: { status: 'running' } });
    await prisma.userSettings.update({ where: { userId: U.ag }, data: { waPhoneNumberId: '5550001111' } });
    const r = await sendWhatsAppBatch(U.ag, campA, acc('agent', A));
    expect(r).toMatchObject({ sent: 1 });
    expect(st.fetches[0].url).toContain('/5550001111/messages'); expect(st.fetches[0].auth).toContain('PERSONAL-TOKEN');
    await prisma.outreachCampaign.update({ where: { id: campA }, data: { waSenderKind: 'org' } });
  });

  it('inbound replies on the organization number are verified with the organization\'s secret and filed on the right organization\'s contact', async () => {
    process.env.ORG_SCOPED_READS = '1';
    const ok = (body: object, secret = APP_SECRET) => { const raw = JSON.stringify(body); return req(`/x`, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex') } }); };
    const payload = (from: string, id: string) => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '1234567890' }, messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Yes please, interested' } }] } }] }] });
    // verification handshake
    const good = await orgHook.GET(req(`/x?hub.mode=subscribe&hub.verify_token=${orgVerifyToken(A)}&hub.challenge=abc`), { params: { orgId: A } });
    expect(good.status).toBe(200); expect(await good.text()).toBe('abc');
    expect((await orgHook.GET(req(`/x?hub.mode=subscribe&hub.verify_token=${orgVerifyToken(A)}&hub.challenge=abc`), { params: { orgId: B } })).status).toBe(403); // A's token does not unlock B
    // bad signature
    expect((await orgHook.POST(ok(payload('15550000001', 'm0'), 'wrong'), { params: { orgId: A } })).status).toBe(403);
    // B has nothing connected: its endpoint refuses
    expect((await orgHook.POST(ok(payload('15550000001', 'm0')), { params: { orgId: B } })).status).toBe(403);
    // a good message from the org-sent contact is filed on that lead
    const before = await prisma.campaignReply.count({ where: { leadId: leadWa } });
    expect((await orgHook.POST(ok(payload('15550000001', 'm1')), { params: { orgId: A } })).status).toBe(200);
    expect(await prisma.campaignReply.count({ where: { leadId: leadWa } })).toBe(before + 1);
    // a message from a contact of a PERSONAL-number campaign is ignored by the organization endpoint
    const personalLead = await mkLead(await mkCampaign({ orgId: A, waSenderKind: 'personal' }), A, '15550000009');
    await prisma.leadWhatsApp.update({ where: { leadId: personalLead }, data: { sentAt: new Date() } });
    expect((await orgHook.POST(ok(payload('15550000009', 'm2')), { params: { orgId: A } })).status).toBe(200);
    expect(await prisma.campaignReply.count({ where: { leadId: personalLead } })).toBe(0);
  });
});
