/**
 * WhatsApp in the unified inbox and CRM, on a REAL disposable MySQL with the REAL agent engine (AI off, so the free built-in replies answer) and a fake Meta:
 * one conversation per customer per number, WhatsApp as the lead source, the customer's verified phone matched to ONE CRM contact (across channels, in any
 * phone format, never by name), human takeover silencing the AI, and organization isolation.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: false }) }));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import { POST } from '@/app/api/integrations/whatsapp/webhook/route';
import { setGraphTransport, type GraphRequest } from '@/lib/whatsapp/graph';
import { sealToken } from '@/lib/whatsapp/connections';
import { takeOver, releaseToAi, staffReply, TAKEOVER_ACK, listConversations } from '@/lib/crm/core/conversations';
import type { Actor } from '@/lib/crm/core/service';

const SECRET = 'wa_crm_secret_0123456789abcdef';
const ENV = { META_APP_ID: '4242', META_APP_SECRET: SECRET, META_GRAPH_VERSION: 'v99.0', META_EMBEDDED_SIGNUP_CONFIG_ID: '1' };
const USERS = ['u_wcrm_owner', 'u_wcrm_b'];
let orgA = '', orgB = '', agentA = '', phoneA = '', phoneA2 = '';
const WABA = '2100001', PN1 = '2100009', PN2 = '2100019', WABA_B = '2200001', PN_B = '2200009';
const sent: Array<{ to: string; text: string; pn: string }> = [];
let uid = 0;
const A = (role: Actor['role'] = 'owner'): Actor => ({ orgId: orgA, userId: 'u_wcrm_owner', role });
const sign = (raw: string) => 'sha256=' + crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
async function say(pn: string, waba: string, from: string, text: string, name = 'Ada') {
  const body = { object: 'whatsapp_business_account', entry: [{ id: waba, changes: [{ field: 'messages', value: { metadata: { phone_number_id: pn }, contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id: `wamid.C${++uid}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }] };
  const raw = JSON.stringify(body); return POST(new NextRequest('http://localhost/hook', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sign(raw) } }));
}
const chatOf = (phone: string, from: string) => prisma.customAgentChat.findFirstOrThrow({ where: { agentId: agentA, channel: 'whatsapp', externalId: `wa:${phone}:${from}` } });
const convOf = async (phone: string, from: string) => prisma.crmConversation.findUniqueOrThrow({ where: { chatId: (await chatOf(phone, from)).id } });

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'wcrm-' } }, select: { id: true } })).map((o) => o.id);
  await prisma.whatsAppEvent.deleteMany({ where: { phoneNumberId: { in: [PN1, PN2, PN_B] } } });
  if (orgs.length) {
    await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } });
    for (const t of ['whatsAppMessage', 'whatsAppContact', 'whatsAppDeployment', 'whatsAppPhoneNumber', 'whatsAppConnection', 'crmInteraction', 'crmLead', 'crmConversation', 'crmContact'] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { orgId: { in: orgs } } });
    await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.membership.deleteMany({ where: { orgId: { in: orgs } } });
  }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'wcrm-' } } }); await prisma.user.deleteMany({ where: { id: { in: USERS } } });
}
const wire = async (org: string, user: string, waba: string, pn: string, agent: string) => {
  const conn = await prisma.whatsAppConnection.create({ data: { orgId: org, wabaId: waba, liveKey: waba, status: 'connected', sealedToken: sealToken('EAAcrmtokenAAAAAAAAAAAAAAAAAAAA') } });
  const ph = await prisma.whatsAppPhoneNumber.create({ data: { orgId: org, connectionId: conn.id, phoneNumberId: pn, liveKey: pn, displayPhone: '+1 555 0100' } });
  await prisma.whatsAppDeployment.create({ data: { orgId: org, phoneRowId: ph.id, agentId: agent, name: 'WA', status: 'active', activeKey: ph.id } }); void user; return ph.id;
};
let saved: Record<string, string | undefined> = {};
beforeAll(async () => {
  for (const k of Object.keys(ENV)) saved[k] = process.env[k]; Object.assign(process.env, ENV); await wipe();
  for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@wcrm.test`, name: id, emailVerified: new Date() } });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'wcrm-a', kind: 'business', createdById: USERS[0] } })).id; orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'wcrm-b', kind: 'business', createdById: USERS[1] } })).id;
  await prisma.membership.create({ data: { orgId: orgA, userId: USERS[0], role: 'owner', status: 'active' } }); await prisma.membership.create({ data: { orgId: orgB, userId: USERS[1], role: 'owner', status: 'active' } });
  agentA = (await prisma.customAgent.create({ data: { userId: USERS[0], orgId: orgA, kind: 'assistant', name: 'Front desk', status: 'active', publicKey: 'rva_wcrmtestwcrmtest01', config: { business: { name: 'Clinic', about: 'A dental clinic.' } } } })).id;
  const agentB = (await prisma.customAgent.create({ data: { userId: USERS[1], orgId: orgB, kind: 'assistant', name: 'B desk', status: 'active', publicKey: 'rva_wcrmtestwcrmtest02', config: {} } })).id;
  phoneA = await wire(orgA, USERS[0], WABA, PN1, agentA); phoneA2 = await wire(orgA, USERS[0], '2100002', PN2, agentA); await wire(orgB, USERS[1], WABA_B, PN_B, agentB);
});
afterAll(async () => { setGraphTransport(null); await wipe(); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
beforeEach(async () => {
  Object.assign(process.env, ENV); sent.length = 0;
  setGraphTransport(async (req: GraphRequest) => { const m = /^(\d+)\/messages$/.exec(req.path); if (m) { const b = req.body as { to: string; text: { body: string } }; sent.push({ to: b.to, text: b.text.body, pn: m[1] }); return { status: 200, json: { messages: [{ id: `wamid.OUT${++uid}` }] } }; } return { status: 404, json: { error: { message: 'x', code: 100 } } }; });
  await prisma.whatsAppEvent.deleteMany({ where: { phoneNumberId: { in: [PN1, PN2, PN_B] } } });
  for (const t of ['whatsAppMessage', 'whatsAppContact', 'crmInteraction', 'crmLead', 'crmConversation', 'crmContact'] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { orgId: { in: [orgA, orgB] } } });
  await prisma.customAgentChat.deleteMany({ where: { agent: { orgId: { in: [orgA, orgB] } } } });
});

describe('a WhatsApp customer in the CRM', () => {
  it('is one WhatsApp conversation, a contact matched on their verified phone, and one WhatsApp lead however many messages', async () => {
    await say(PN1, WABA, '2348012345678', 'Hi, do you do whitening?'); await say(PN1, WABA, '2348012345678', 'What are your opening hours?'); await say(PN1, WABA, '2348012345678', 'Thanks');
    expect(sent).toHaveLength(3); expect(sent.every((s) => s.to === '2348012345678' && s.pn === PN1)).toBe(true);
    const conv = await convOf(phoneA, '2348012345678'); expect(conv).toMatchObject({ orgId: orgA, channel: 'whatsapp', status: 'open', visitorLabel: 'Ada (+2348012345678)' }); expect(conv.contactId).toBeTruthy(); expect(conv.leadId).toBeTruthy();
    const c = await prisma.crmContact.findMany({ where: { orgId: orgA } }); expect(c).toHaveLength(1); expect(c[0]).toMatchObject({ phoneNorm: '2348012345678', name: 'Ada' });
    const l = await prisma.crmLead.findMany({ where: { orgId: orgA } }); expect(l).toHaveLength(1); expect(l[0].source).toBe('whatsapp');
    expect((await prisma.whatsAppContact.findUniqueOrThrow({ where: { phoneRowId_waId: { phoneRowId: phoneA, waId: '2348012345678' } } })).crmContactId).toBe(c[0].id);
    expect((await listConversations({ orgId: orgA, userId: USERS[0], role: 'owner' }, { channel: 'whatsapp' })).conversations).toHaveLength(1);
  });
  it('is matched to an existing contact by phone, in any phone format, so the same person is never two customers', async () => {
    const existing = await prisma.crmContact.create({ data: { orgId: orgA, name: 'Ada Lovelace', phone: '08012345678', phoneNorm: '2348012345678', status: 'lead', source: 'telegram' } }); // saved earlier from another channel, in local format
    await say(PN1, WABA, '2348012345678', 'Hello again');
    expect(await prisma.crmContact.count({ where: { orgId: orgA } })).toBe(1); expect((await convOf(phoneA, '2348012345678')).contactId).toBe(existing.id);
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: existing.id } })).name).toBe('Ada Lovelace'); // the WhatsApp profile name did not overwrite it
  });
  it('is never matched on a name alone', async () => {
    await prisma.crmContact.create({ data: { orgId: orgA, name: 'Ada', phone: '+2348055555555', phoneNorm: '2348055555555', status: 'lead' } });
    await say(PN1, WABA, '2348012345678', 'Hi', 'Ada'); expect(await prisma.crmContact.count({ where: { orgId: orgA } })).toBe(2);
  });
  it('two customers are two conversations; one customer on two numbers is two conversations but one contact', async () => {
    await say(PN1, WABA, '2348012345678', 'one'); await say(PN1, WABA, '2348099999999', 'two', 'Bola'); await say(PN2, '2100002', '2348012345678', 'again, other number');
    expect(await prisma.crmConversation.count({ where: { orgId: orgA, channel: 'whatsapp' } })).toBe(3); expect(await prisma.crmContact.count({ where: { orgId: orgA } })).toBe(2);
    expect((await convOf(phoneA, '2348012345678')).contactId).toBe((await convOf(phoneA2, '2348012345678')).contactId);
  });
  it('human takeover silences the AI: the customer gets the hand-over note and the agent is not run', async () => {
    await say(PN1, WABA, '2348012345678', 'Hi'); const conv = await convOf(phoneA, '2348012345678'); const turns = conv.aiTurns;
    await takeOver(A(), conv.id); sent.length = 0; await say(PN1, WABA, '2348012345678', 'Is anyone there?');
    expect(sent.map((s) => s.text)).toEqual([TAKEOVER_ACK]); expect((await convOf(phoneA, '2348012345678')).aiTurns).toBe(turns);
    const msgs = (await chatOf(phoneA, '2348012345678')).messages as Array<{ r: string; t: string }>; expect(msgs.some((m) => m.r === 'v' && m.t === 'Is anyone there?')).toBe(true);
    await releaseToAi(A(), conv.id); sent.length = 0; await say(PN1, WABA, '2348012345678', 'Back to the bot?'); expect(sent).toHaveLength(1); expect(sent[0].text).not.toBe(TAKEOVER_ACK);
  });
  it('a staff reply on WhatsApp is not supported yet and sends nothing (arrives with the inbox work)', async () => {
    await say(PN1, WABA, '2348012345678', 'Hi'); const conv = await convOf(phoneA, '2348012345678'); sent.length = 0;
    await expect(staffReply(A(), conv.id, 'From staff')).rejects.toThrow(/not supported yet/); expect(sent).toHaveLength(0);
  });
  it('another organization sees none of it', async () => {
    await say(PN1, WABA, '2348012345678', 'private to A'); await say(PN_B, WABA_B, '2348077777777', 'hello B', 'Chidi');
    expect(await prisma.crmConversation.count({ where: { orgId: orgB } })).toBe(1); expect(await prisma.crmContact.count({ where: { orgId: orgB } })).toBe(1);
    expect((await listConversations({ orgId: orgB, userId: USERS[1], role: 'owner' }, {})).conversations.map((i) => i.visitorLabel)).toEqual(['Chidi (+2348077777777)']);
    expect(await prisma.crmContact.count({ where: { orgId: orgA, name: 'Chidi' } })).toBe(0);
  });
});
