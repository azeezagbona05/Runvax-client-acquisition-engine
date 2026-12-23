/**
 * WhatsApp in the unified inbox and CRM, on a REAL disposable MySQL with the REAL agent engine (AI off, so the free built-in replies answer) and a fake Meta:
 * one conversation per customer per number, WhatsApp as the lead source, the customer's verified phone matched to ONE CRM contact (across channels, in any
 * phone format, never by name), human takeover silencing the AI, and organization isolation.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: false }) }));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import { handleChatMessage } from '@/lib/agents/chat';
import { POST } from '@/app/api/integrations/whatsapp/webhook/route';
import { setGraphTransport, type GraphRequest } from '@/lib/whatsapp/graph';
import { sealToken } from '@/lib/whatsapp/connections';
import { applyTemplateEvent } from '@/lib/whatsapp/templates';
import { setMediaDownloader } from '@/lib/whatsapp/graph';
import { takeOver, releaseToAi, staffReply, TAKEOVER_ACK, listConversations, getConversation, conversationTemplates, conversationMedia } from '@/lib/crm/core/conversations';
import type { Actor } from '@/lib/crm/core/service';

const SECRET = 'wa_crm_secret_0123456789abcdef';
const ENV = { META_APP_ID: '4242', META_APP_SECRET: SECRET, META_GRAPH_VERSION: 'v99.0', META_EMBEDDED_SIGNUP_CONFIG_ID: '1' };
const USERS = ['u_wcrm_owner', 'u_wcrm_b'];
let orgA = '', orgB = '', agentA = '', phoneA = '', phoneA2 = '';
const WABA = '2100001', PN1 = '2100009', PN2 = '2100019', WABA_B = '2200001', PN_B = '2200009';
const sent: Array<{ to: string; text: string; pn: string }> = [];
const sentTpl: Array<{ to: string; name: string; language: string; params: string[]; pn: string }> = [];
const sentMedia: Array<{ to: string; kind: string; id: string; caption?: string; filename?: string; pn: string }> = []; const uploads: Array<{ mime: string; name: string; bytes: number; pn: string }> = [];
let failNext: { status: number; code: number } | null = null;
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
  await prisma.whatsAppEvent.deleteMany({ where: { OR: [{ phoneNumberId: { in: [PN1, PN2, PN_B] } }, { phoneNumberId: { startsWith: 'waba:' } }] } });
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
  Object.assign(process.env, ENV); sent.length = 0; sentTpl.length = 0; sentMedia.length = 0; uploads.length = 0; failNext = null;
  setGraphTransport(async (req: GraphRequest) => { const up = /^(\d+)\/media$/.exec(req.path); if (up && req.file) { if (failNext) { const f = failNext; failNext = null; return { status: f.status, json: { error: { message: 'refused', code: f.code } } }; } uploads.push({ mime: req.file.mime, name: req.file.filename, bytes: req.file.bytes.length, pn: up[1] }); return { status: 200, json: { id: `55500${uploads.length}` } }; } if (/^555\d+$/.test(req.path)) return { status: 200, json: { url: 'https://lookaside.fbsbx.com/media/' + req.path, mime_type: req.path.endsWith('9') ? 'text/html' : 'image/png', file_size: 5 } }; { const mm = /^(\d+)\/messages$/.exec(req.path); const b = req.body as { type?: string; to: string; image?: { id: string; caption?: string }; document?: { id: string; caption?: string; filename?: string } } | undefined; if (mm && b && (b.type === 'image' || b.type === 'document')) { const o = (b.type === 'image' ? b.image : b.document)!; sentMedia.push({ to: b.to, kind: b.type, id: o.id, caption: o.caption, filename: b.document?.filename, pn: mm[1] }); return { status: 200, json: { messages: [{ id: `wamid.MED${++uid}` }] } }; } } const m = /^(\d+)\/messages$/.exec(req.path); if (m && failNext) { const f = failNext; failNext = null; return { status: f.status, json: { error: { message: 'refused', code: f.code } } }; } if (m && (req.body as { type?: string }).type === 'template') { const b = req.body as { to: string; template: { name: string; language: { code: string }; components?: Array<{ parameters: Array<{ text: string }> }> } }; sentTpl.push({ to: b.to, name: b.template.name, language: b.template.language.code, params: (b.template.components?.[0]?.parameters ?? []).map((p) => p.text), pn: m[1] }); return { status: 200, json: { messages: [{ id: `wamid.TPL${++uid}` }] } }; } if (m) { const b = req.body as { to: string; text: { body: string } }; sent.push({ to: b.to, text: b.text.body, pn: m[1] }); return { status: 200, json: { messages: [{ id: `wamid.OUT${++uid}` }] } }; } return { status: 404, json: { error: { message: 'x', code: 100 } } }; });
  await prisma.whatsAppEvent.deleteMany({ where: { OR: [{ phoneNumberId: { in: [PN1, PN2, PN_B] } }, { phoneNumberId: { startsWith: 'waba:' } }] } });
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
  describe('staff reply', () => {
    const start = async () => { await say(PN1, WABA, '2348012345678', 'Hi'); const conv = await convOf(phoneA, '2348012345678'); sent.length = 0; return conv; };
    const staffMsgs = async () => ((await chatOf(phoneA, '2348012345678')).messages as Array<{ r: string; t: string; by?: string }>).filter((m) => m.r === 's');
    const age = (hours: number) => prisma.whatsAppContact.update({ where: { phoneRowId_waId: { phoneRowId: phoneA, waId: '2348012345678' } }, data: { lastInboundAt: new Date(Date.now() - hours * 3600_000) } });
    it('sends from the number the customer wrote to, records it, and takes the conversation over', async () => {
      const conv = await start();
      expect(await staffReply(A(), conv.id, 'Hello from the team')).toEqual({ delivered: 'sent' });
      expect(sent).toEqual([{ to: '2348012345678', text: 'Hello from the team', pn: PN1 }]);
      expect(await staffMsgs()).toMatchObject([{ t: 'Hello from the team', by: USERS[0] }]);
      const after = await convOf(phoneA, '2348012345678'); expect(after.takeoverBy).toBe(USERS[0]); expect(after.staffTurns).toBe(1);
      const out = await prisma.whatsAppMessage.findFirstOrThrow({ where: { phoneRowId: phoneA, direction: 'out', chatId: after.chatId } }); expect(out.status).toBe('queued');
      sent.length = 0; await say(PN1, WABA, '2348012345678', 'Thanks'); expect(sent.map((x) => x.text)).toEqual([TAKEOVER_ACK]); // the AI stays silent
    });
    it('is refused when the 24-hour window has closed: nothing is sent or saved', async () => {
      const conv = await start(); await age(25);
      await expect(staffReply(A(), conv.id, 'Late')).rejects.toThrow(/24-hour window/); expect(sent).toHaveLength(0); expect(await staffMsgs()).toHaveLength(0);
      await age(23); expect(await staffReply(A(), conv.id, 'On time')).toEqual({ delivered: 'sent' });
    });
    it('reports Meta refusing the message and saves nothing', async () => {
      const conv = await start();
      failNext = { status: 400, code: 131047 }; await expect(staffReply(A(), conv.id, 'x')).rejects.toThrow(/window has closed/);
      failNext = { status: 500, code: 1 }; await expect(staffReply(A(), conv.id, 'y')).rejects.toThrow(/Nothing was sent/);
      expect(await staffMsgs()).toHaveLength(0); expect((await convOf(phoneA, '2348012345678')).takeoverBy).toBeNull();
    });
    it('is refused when the connection is disconnected or needs attention', async () => {
      const conv = await start(); const connId = (await prisma.whatsAppPhoneNumber.findUniqueOrThrow({ where: { id: phoneA } })).connectionId;
      await prisma.whatsAppConnection.update({ where: { id: connId }, data: { status: 'reauth_required' } });
      await expect(staffReply(A(), conv.id, 'x')).rejects.toThrow(/needs attention/);
      await prisma.whatsAppConnection.update({ where: { id: connId }, data: { status: 'disconnected' } });
      await expect(staffReply(A(), conv.id, 'x')).rejects.toThrow(/no longer connected/);
      await prisma.whatsAppConnection.update({ where: { id: connId }, data: { status: 'connected' } });
      expect(sent).toHaveLength(0);
    });
    it('shows the number, the person and the reply window to staff, and only inside the organization', async () => {
      const conv = await start(); const info = (await getConversation(A(), conv.id)).whatsapp;
      expect(info).toMatchObject({ number: { display: '+1 555 0100', connected: true }, person: { phone: '+2348012345678', name: 'Ada' }, window: { open: true } });
      expect(new Date(info!.window.closesAt!).getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
      await age(30); expect((await getConversation(A(), conv.id)).whatsapp!.window.open).toBe(false);
      await expect(getConversation({ orgId: orgB, userId: USERS[1], role: 'owner' }, conv.id)).rejects.toThrow();
    });
    it('taking over and handing back are audited', async () => {
      await prisma.orgAuditLog.deleteMany({ where: { orgId: orgA } });
      const conv = await start(); await takeOver(A(), conv.id);
      expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'whatsapp.takeover' } })).toBe(1);
      await releaseToAi(A(), conv.id); expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'whatsapp.released' } })).toBe(1);
    });
  });
  describe('templates', () => {
    const connOf = async () => (await prisma.whatsAppPhoneNumber.findUniqueOrThrow({ where: { id: phoneA } })).connectionId;
    const mk = async (name: string, status: string, components: unknown, category = 'UTILITY', metaId?: string) => (await prisma.whatsAppTemplate.create({ data: { orgId: orgA, connectionId: await connOf(), name, language: 'en', status, category, components: components as never, metaTemplateId: metaId } })).id;
    const T = { order: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} is ready.' }], plain: [{ type: 'BODY', text: 'We are open today.' }] };
    beforeEach(async () => { await prisma.whatsAppTemplate.deleteMany({ where: { orgId: { in: [orgA, orgB] } } }); });
    const start = async () => { await say(PN1, WABA, '2348012345678', 'Hi'); const conv = await convOf(phoneA, '2348012345678'); sent.length = 0; return conv; };
    const age = (h: number) => prisma.whatsAppContact.update({ where: { phoneRowId_waId: { phoneRowId: phoneA, waId: '2348012345678' } }, data: { lastInboundAt: new Date(Date.now() - h * 3600_000) } });
    it('sends an approved template after the window has closed, fills the blanks, shows the real text and takes over', async () => {
      const conv = await start(); await age(30); const id = await mk('order_update', 'APPROVED', T.order);
      await expect(staffReply(A(), conv.id, 'free text')).rejects.toThrow(/24-hour window/);
      expect(await staffReply(A(), conv.id, undefined, { id, params: ['Ada', '#42'] })).toEqual({ delivered: 'sent' });
      expect(sentTpl).toEqual([{ to: '2348012345678', name: 'order_update', language: 'en', params: ['Ada', '#42'], pn: PN1 }]); expect(sent).toHaveLength(0);
      expect(((await chatOf(phoneA, '2348012345678')).messages as Array<{ r: string; t: string; by?: string }>).filter((m) => m.r === 's')).toMatchObject([{ t: 'Hi Ada, order #42 is ready.', by: USERS[0] }]);
      expect((await prisma.whatsAppMessage.findFirstOrThrow({ where: { phoneRowId: phoneA, type: 'template' } })).templateName).toBe('order_update');
      expect((await convOf(phoneA, '2348012345678')).takeoverBy).toBe(USERS[0]);
      expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'whatsapp.template.sent' } })).toBeGreaterThan(0);
    });
    it('refuses what must not be sent: unapproved, unsupported, wrong blanks, another account\'s or another organization\'s template', async () => {
      const conv = await start(); await age(30);
      const pending = await mk('p', 'PENDING', T.plain); const media = await mk('m', 'APPROVED', [{ type: 'HEADER', format: 'IMAGE' }, ...T.plain]); const order = await mk('o', 'APPROVED', T.order);
      const otherConn = await prisma.whatsAppConnection.create({ data: { orgId: orgA, wabaId: '2100777', liveKey: '2100777', status: 'connected', sealedToken: sealToken('EAAcrmtokenAAAAAAAAAAAAAAAAAAAA') } });
      const foreign = (await prisma.whatsAppTemplate.create({ data: { orgId: orgA, connectionId: otherConn.id, name: 'f', language: 'en', status: 'APPROVED', category: 'UTILITY', components: T.plain as never } })).id;
      const inB = (await prisma.whatsAppTemplate.create({ data: { orgId: orgB, connectionId: (await prisma.whatsAppConnection.findFirstOrThrow({ where: { orgId: orgB } })).id, name: 'b', language: 'en', status: 'APPROVED', category: 'UTILITY', components: T.plain as never } })).id;
      await expect(staffReply(A(), conv.id, undefined, { id: pending, params: [] })).rejects.toThrow(/not approved/);
      await expect(staffReply(A(), conv.id, undefined, { id: media, params: [] })).rejects.toThrow(/cannot be sent from here/);
      await expect(staffReply(A(), conv.id, undefined, { id: order, params: ['only one'] })).rejects.toThrow(/all 2 blanks/);
      await expect(staffReply(A(), conv.id, undefined, { id: order, params: ['a\nb', 'c'] })).rejects.toThrow(/new lines/);
      await expect(staffReply(A(), conv.id, undefined, { id: foreign, params: [] })).rejects.toThrow(/not found/);
      await expect(staffReply(A(), conv.id, undefined, { id: inB, params: [] })).rejects.toThrow(/not found/);
      await expect(staffReply(A(), conv.id, undefined, { id: 'nope', params: [] })).rejects.toThrow(/not found/);
      expect(sentTpl).toHaveLength(0); expect((await convOf(phoneA, '2348012345678')).takeoverBy).toBeNull();
      await prisma.whatsAppConnection.delete({ where: { id: otherConn.id } });
    });
    it('reports Meta refusing a template and saves nothing; a website chat cannot use templates', async () => {
      const conv = await start(); const id = await mk('w', 'APPROVED', T.plain);
      failNext = { status: 400, code: 132001 }; await expect(staffReply(A(), conv.id, undefined, { id, params: [] })).rejects.toThrow(/Sync templates/);
      expect(await prisma.whatsAppMessage.count({ where: { phoneRowId: phoneA, type: 'template' } })).toBe(0);
      expect((await conversationTemplates(A(), conv.id)).map((t) => t.name)).toEqual(['w']); // only approved ones of this number's account
      const agent = await prisma.customAgent.findUniqueOrThrow({ where: { id: agentA } });
      await handleChatMessage(agent, 'web', 'web-tpl-1', 'Hello there'); await prisma.crmConversation.findFirstOrThrow({ where: { orgId: orgA, channel: 'web' } }).then(async (w) => {
        await expect(staffReply(A(), w.id, undefined, { id, params: [] })).rejects.toThrow(/only for WhatsApp/); expect(await conversationTemplates(A(), w.id)).toEqual([]);
      });
    });
    it('a status update from Meta changes only that account\'s template, ignores unknown accounts and templates, and repeats safely', async () => {
      const id = await mk('order_update', 'APPROVED', T.order, 'UTILITY', '555001'); const other = await prisma.whatsAppTemplate.create({ data: { orgId: orgB, connectionId: (await prisma.whatsAppConnection.findFirstOrThrow({ where: { orgId: orgB } })).id, name: 'order_update', language: 'en', status: 'APPROVED', metaTemplateId: '555001' } });
      const evt = (waba: string, event: string, extra: Record<string, unknown> = {}, time = Date.now()) => ({ object: 'whatsapp_business_account', entry: [{ id: waba, time, changes: [{ field: 'message_template_status_update', value: { event, message_template_id: 555001, message_template_name: 'order_update', message_template_language: 'en', ...extra } }] }] });
      const post = async (b: unknown) => { const raw = JSON.stringify(b); return POST(new NextRequest('http://localhost/hook', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sign(raw) } })); };
      expect((await post(evt(WABA, 'PAUSED'))).status).toBe(200);
      expect((await prisma.whatsAppTemplate.findUniqueOrThrow({ where: { id } })).status).toBe('PAUSED');
      expect((await prisma.whatsAppTemplate.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('APPROVED'); // same Meta id, another organization's account: untouched
      await post(evt(WABA, 'REJECTED', { reason: 'INVALID_FORMAT' }, 5)); expect(await prisma.whatsAppTemplate.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' });
      await post(evt(WABA, 'APPROVED', {}, 6)); expect(await prisma.whatsAppTemplate.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'APPROVED', rejectedReason: null });
      await post(evt('9999999', 'DISABLED')); await post(evt(WABA, 'NOT_A_STATUS', {}, 7)); await post(evt(WABA, 'DISABLED', { message_template_id: 424242, message_template_name: 'unknown_one' }, 8));
      expect((await prisma.whatsAppTemplate.findUniqueOrThrow({ where: { id } })).status).toBe('APPROVED');
      expect(await prisma.whatsAppEvent.count({ where: { kind: 'template', status: 'skipped' } })).toBeGreaterThanOrEqual(3);
      expect((await post(evt(WABA, 'APPROVED', {}, 6))).status).toBe(200); // a repeat of an event already stored
      expect(await applyTemplateEvent('9999999', { event: 'APPROVED', name: 'x', language: 'en', templateId: null, reason: null })).toBe('skipped');
    });
  });
  describe('files', () => {
    const FROM = '2348012345678'; const PNGB = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]); const PDFB = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 1, 2]);
    const hookRaw = async (m: Record<string, unknown>, pn = PN1, waba = WABA, from = FROM) => { const body = { object: 'whatsapp_business_account', entry: [{ id: waba, changes: [{ field: 'messages', value: { metadata: { phone_number_id: pn }, contacts: [{ wa_id: from, profile: { name: 'Ada' } }], messages: [{ from, id: `wamid.F${++uid}`, timestamp: String(Math.floor(Date.now() / 1000)), ...m }] } }] }] }; const raw = JSON.stringify(body); return POST(new NextRequest('http://localhost/hook', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sign(raw) } })); };
    const start = async () => { await say(PN1, WABA, FROM, 'Hi'); const conv = await convOf(phoneA, FROM); sent.length = 0; return conv; };
    const age = (h: number) => prisma.whatsAppContact.update({ where: { phoneRowId_waId: { phoneRowId: phoneA, waId: FROM } }, data: { lastInboundAt: new Date(Date.now() - h * 3600_000) } });
    const staffMsgs = async () => ((await chatOf(phoneA, FROM)).messages as Array<{ r: string; t: string }>).filter((m) => m.r === 's');
    beforeEach(() => { setMediaDownloader(async () => ({ status: 200, bytes: PNGB })); });
    afterEach(() => setMediaDownloader(null));

    it('a photo with a caption is answered as the caption, and the file is recorded (not stored) and listed for staff', async () => {
      expect((await hookRaw({ type: 'image', image: { id: '5550001', mime_type: 'image/png', caption: 'What are your opening hours?' } })).status).toBe(200);
      expect(sent).toHaveLength(1); expect(sent[0].text).not.toMatch(/only read text/);
      const chat = await chatOf(phoneA, FROM); expect((chat.messages as Array<{ r: string; t: string }>)[0]).toMatchObject({ r: 'v', t: 'What are your opening hours?' });
      const row = await prisma.whatsAppMessage.findFirstOrThrow({ where: { phoneRowId: phoneA, direction: 'in' } }); expect(row.media).toMatchObject({ kind: 'image', id: '5550001', mime: 'image/png' }); expect(row.chatId).toBe(chat.id);
      const info = (await getConversation(A(), (await convOf(phoneA, FROM)).id)).whatsapp!; expect(info.files).toMatchObject([{ direction: 'customer', kind: 'image', mime: 'image/png' }]); expect(JSON.stringify(info.files)).not.toContain('5550001');
    });
    it('a file with no caption gets the plain text-only reply, and is still recorded', async () => {
      await start(); await hookRaw({ type: 'document', document: { id: '5550002', mime_type: 'application/pdf', filename: 'Quote.pdf' } });
      expect(sent.map((s) => s.text)).toEqual(['I can only read text messages for now. Please type your message.']);
      expect(await prisma.whatsAppMessage.count({ where: { phoneRowId: phoneA, direction: 'in', type: 'document' } })).toBe(1);
      expect((await getConversation(A(), (await convOf(phoneA, FROM)).id)).whatsapp!.files).toMatchObject([{ kind: 'document', filename: 'Quote.pdf' }]);
    });
    it('a shared location is understood by the agent as text', async () => {
      await hookRaw({ type: 'location', location: { latitude: 6.5244, longitude: 3.3792, name: 'Home' } });
      expect(((await chatOf(phoneA, FROM)).messages as Array<{ t: string }>)[0].t).toBe('Shared a location: Home (6.52440, 3.37920)');
    });
    it('staff open a file in their own conversation only: not another customer\'s, not another organization\'s', async () => {
      await hookRaw({ type: 'image', image: { id: '5550001', mime_type: 'image/png', caption: 'hi' } }); await hookRaw({ type: 'image', image: { id: '5550003', mime_type: 'image/png', caption: 'mine' } }, PN1, WABA, '2348099999999');
      const mine = await convOf(phoneA, FROM); const theirs = await convOf(phoneA, '2348099999999');
      const msgIn = async (waId: string) => (await prisma.whatsAppMessage.findFirstOrThrow({ where: { phoneRowId: phoneA, waId, direction: 'in' } })).id;
      const f = await conversationMedia(A(), mine.id, await msgIn(FROM)); expect(f).toMatchObject({ mime: 'image/png', inline: true }); expect(Array.from(f.bytes)).toEqual(Array.from(PNGB));
      await expect(conversationMedia(A(), mine.id, await msgIn('2348099999999'))).rejects.toThrow(/not found/); // another customer's file, by id
      await expect(conversationMedia({ orgId: orgB, userId: USERS[1], role: 'owner' }, mine.id, await msgIn(FROM))).rejects.toThrow(); // another organization
      await expect(conversationMedia(A(), mine.id, 'nope')).rejects.toThrow(/not found/); void theirs;
    });
    it('what Meta labels as a page is offered as a download, never shown inline', async () => {
      await hookRaw({ type: 'document', document: { id: '5550009', mime_type: 'text/html', filename: 'x.html', caption: 'see' } });
      const mine = await convOf(phoneA, FROM); const id = (await prisma.whatsAppMessage.findFirstOrThrow({ where: { phoneRowId: phoneA, direction: 'in' } })).id;
      expect(await conversationMedia(A(), mine.id, id)).toMatchObject({ mime: 'text/html', inline: false });
    });
    it('a file that Meta no longer has is reported plainly', async () => {
      await hookRaw({ type: 'image', image: { id: '5550001', mime_type: 'image/png', caption: 'hi' } }); const mine = await convOf(phoneA, FROM); const id = (await prisma.whatsAppMessage.findFirstOrThrow({ where: { phoneRowId: phoneA, direction: 'in' } })).id;
      setMediaDownloader(async () => ({ status: 404, bytes: new Uint8Array() })); await expect(conversationMedia(A(), mine.id, id)).rejects.toThrow(/no longer has/);
    });

    it('staff send an image or a document inside the window; it is uploaded, sent, recorded and shown, and takes over', async () => {
      const conv = await start();
      expect(await staffReply(A(), conv.id, undefined, undefined, { bytes: PNGB, mime: 'image/png', name: '../pic.png', caption: 'Our price list' })).toEqual({ delivered: 'sent' });
      expect(uploads).toEqual([{ mime: 'image/png', name: 'pic.png', bytes: PNGB.length, pn: PN1 }]); expect(sentMedia).toMatchObject([{ to: FROM, kind: 'image', id: '555001', caption: 'Our price list', pn: PN1 }]);
      expect(await staffMsgs()).toMatchObject([{ t: 'Sent file: pic.png (Our price list)' }]);
      expect((await prisma.whatsAppMessage.findFirstOrThrow({ where: { phoneRowId: phoneA, direction: 'out', type: 'image' } })).media).toMatchObject({ kind: 'image', filename: 'pic.png', size: PNGB.length });
      expect((await convOf(phoneA, FROM)).takeoverBy).toBe(USERS[0]);
      await staffReply(A(), conv.id, undefined, undefined, { bytes: PDFB, mime: 'application/pdf', name: 'Quote.pdf', caption: '' }); expect(sentMedia[1]).toMatchObject({ kind: 'document', filename: 'Quote.pdf' });
      expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'whatsapp.media.sent' } })).toBeGreaterThanOrEqual(2);
      expect((await getConversation(A(), conv.id)).whatsapp!.files.map((x) => x.direction)).toEqual(['staff', 'staff']);
    });
    it('is refused outside the window, for a file that is not what it says, or that is too big, or the wrong kind: nothing is uploaded', async () => {
      const conv = await start();
      await expect(staffReply(A(), conv.id, undefined, undefined, { bytes: PDFB, mime: 'image/png', name: 'a.png', caption: '' })).rejects.toThrow(/not really a PNG/);
      await expect(staffReply(A(), conv.id, undefined, undefined, { bytes: new Uint8Array([0x3c, 0x68]), mime: 'text/html', name: 'a.html', caption: '' })).rejects.toThrow(/JPEG or PNG/);
      const big = new Uint8Array(5 * 1024 * 1024 + 1); big.set(PNGB); await expect(staffReply(A(), conv.id, undefined, undefined, { bytes: big, mime: 'image/png', name: 'a.png', caption: '' })).rejects.toThrow(/5 MB/);
      await age(30); await expect(staffReply(A(), conv.id, undefined, undefined, { bytes: PNGB, mime: 'image/png', name: 'a.png', caption: '' })).rejects.toThrow(/24-hour window/);
      expect(uploads).toHaveLength(0); expect(sentMedia).toHaveLength(0); expect(await staffMsgs()).toHaveLength(0); expect((await convOf(phoneA, FROM)).takeoverBy).toBeNull();
    });
    it('reports Meta refusing the upload and saves nothing; a website chat cannot send files', async () => {
      const conv = await start();
      failNext = { status: 500, code: 1 }; await expect(staffReply(A(), conv.id, undefined, undefined, { bytes: PNGB, mime: 'image/png', name: 'a.png', caption: '' })).rejects.toThrow(/Nothing was sent/);
      expect(await prisma.whatsAppMessage.count({ where: { phoneRowId: phoneA, direction: 'out', type: 'image' } })).toBe(0); expect(await staffMsgs()).toHaveLength(0);
      const agent = await prisma.customAgent.findUniqueOrThrow({ where: { id: agentA } }); await handleChatMessage(agent, 'web', 'web-file-1', 'Hello');
      const w = await prisma.crmConversation.findFirstOrThrow({ where: { orgId: orgA, channel: 'web' } });
      await expect(staffReply(A(), w.id, undefined, undefined, { bytes: PNGB, mime: 'image/png', name: 'a.png', caption: '' })).rejects.toThrow(/only be sent in WhatsApp/);
    });
  });
  describe('coexistence: the business also uses the WhatsApp Business app', () => {
    const FROM = '2348012345678';
    const field = async (name: string, value: Record<string, unknown>, waba = WABA, time = Date.now() + Math.floor(Math.random() * 1e6)) => { const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: waba, time, changes: [{ field: name, value }] }] }); return POST(new NextRequest('http://localhost/hook', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sign(raw) } })); };
    const echo = (over: Record<string, unknown> = {}, pn = PN1, waba = WABA) => field('smb_message_echoes', { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550100', phone_number_id: pn }, message_echoes: [{ from: '15550100', to: FROM, id: `wamid.ECHO${++uid}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Hello from the shop phone' }, ...over }] }, waba);
    const mark = (v: boolean) => prisma.whatsAppPhoneNumber.update({ where: { id: phoneA }, data: { coexistence: v } });
    const staff = async () => ((await chatOf(phoneA, FROM)).messages as Array<{ r: string; t: string; via?: string }>).filter((m) => m.r === 's');
    beforeEach(() => mark(true));
    afterAll(() => mark(false));

    it('a message typed in the Business app joins the transcript as staff, and the AI stops answering', async () => {
      await say(PN1, WABA, FROM, 'Hi'); sent.length = 0; const before = await convOf(phoneA, FROM); expect(before.takeoverBy).toBeNull();
      expect((await echo()).status).toBe(200);
      expect(await staff()).toMatchObject([{ t: 'Hello from the shop phone', via: 'app' }]);
      const after = await convOf(phoneA, FROM); expect(after).toMatchObject({ takeoverBy: 'whatsapp-app', staffTurns: before.staffTurns + 1 });
      expect(await prisma.whatsAppMessage.count({ where: { phoneRowId: phoneA, direction: 'out', status: 'sent', providerMessageId: { startsWith: 'wamid.ECHO' } } })).toBe(1);
      sent.length = 0; await say(PN1, WABA, FROM, 'Thanks'); expect(sent.map((x) => x.text)).toEqual([TAKEOVER_ACK]); // the AI stays silent
      await releaseToAi(A(), after.id); sent.length = 0; await say(PN1, WABA, FROM, 'Back to the bot?'); expect(sent).toHaveLength(1); expect(sent[0].text).not.toBe(TAKEOVER_ACK); // and a person can hand it back
    });
    it('a repeat of the same echo is recorded once; a person who already has the conversation keeps it', async () => {
      await say(PN1, WABA, FROM, 'Hi'); const conv = await convOf(phoneA, FROM); await takeOver(A(), conv.id);
      const id = `wamid.ECHO${++uid}`; await echo({ id }); await echo({ id }); await echo({ id }, PN1, WABA);
      expect(await staff()).toHaveLength(1); expect((await convOf(phoneA, FROM)).takeoverBy).toBe(USERS[0]); expect(await prisma.whatsAppMessage.count({ where: { phoneRowId: phoneA, providerMessageId: id } })).toBe(1);
    });
    it('with no conversation yet it is only recorded: it never starts one', async () => {
      const before = await prisma.crmConversation.count({ where: { orgId: orgA } }); await echo({ to: '2348077770000' });
      expect(await prisma.crmConversation.count({ where: { orgId: orgA } })).toBe(before); expect(await prisma.customAgentChat.count({ where: { externalId: `wa:${phoneA}:2348077770000` } })).toBe(0);
      expect(await prisma.whatsAppMessage.count({ where: { phoneRowId: phoneA, waId: '2348077770000', direction: 'out' } })).toBe(1);
    });
    it('is ignored for a number not marked as also in the app, for a message RUNVAX sent itself, for a customer with no phone number, and for edits and revokes', async () => {
      await say(PN1, WABA, FROM, 'Hi');
      await mark(false); await echo(); expect(await staff()).toHaveLength(0); await mark(true);
      await prisma.whatsAppMessage.create({ data: { orgId: orgA, phoneRowId: phoneA, waId: FROM, direction: 'out', providerMessageId: 'wamid.SELF1', type: 'text', status: 'sent' } }); await echo({ id: 'wamid.SELF1' }); expect(await staff()).toHaveLength(0);
      await echo({ to: undefined, to_user_id: 'US.123' }); await echo({ type: 'revoke', revoke: { original_message_id: 'x' } }); await echo({ type: 'edit', edit: { original_message_id: 'x' } });
      expect(await staff()).toHaveLength(0); expect((await convOf(phoneA, FROM)).takeoverBy).toBeNull();
      expect(await prisma.whatsAppEvent.count({ where: { phoneNumberId: PN1, kind: 'echo', status: 'skipped' } })).toBeGreaterThanOrEqual(4);
    });
    it('a message from another organization\'s number never touches this conversation', async () => {
      await say(PN1, WABA, FROM, 'Hi'); const r = await echo({}, PN_B, WABA_B); expect(r.status).toBe(200); expect(await staff()).toHaveLength(0);
    });
    it('a file or other non-text message from the app is noted in words, not stored', async () => {
      await say(PN1, WABA, FROM, 'Hi'); await echo({ type: 'image', text: undefined, image: { id: '999' } }); expect(await staff()).toMatchObject([{ t: 'Sent a image from the WhatsApp Business app', via: 'app' }]);
    });

    describe('account events from Meta', () => {
      const upd = (event: string, extra: Record<string, unknown> = {}, waba = WABA) => field('account_update', { event, ...extra }, waba);
      const conn = (waba = WABA) => prisma.whatsAppConnection.findUniqueOrThrow({ where: { liveKey: waba } });
      afterEach(() => prisma.whatsAppConnection.updateMany({ where: { orgId: { in: [orgA, orgB] } }, data: { status: 'connected', lastErrorAt: null, lastErrorCode: null } }));
      it('a disconnect or offboarding makes the account "needs action" with the reason; a reconnect clears only that', async () => {
        await upd('PARTNER_REMOVED', { disconnection_info: { reason: 'COMPANION_INACTIVITY', initiated_by: 'SYSTEM' } });
        expect(await conn()).toMatchObject({ status: 'requires_action', lastErrorCode: 'offboarded_companion_inactivity' }); expect((await conn(WABA_B)).status).toBe('connected'); // another organization's account is untouched
        expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'whatsapp.offboarded' } })).toBeGreaterThan(0);
        await upd('ACCOUNT_RECONNECTED'); expect(await conn()).toMatchObject({ status: 'connected', lastErrorCode: null });
        await upd('ACCOUNT_OFFBOARDED'); expect(await conn()).toMatchObject({ status: 'requires_action', lastErrorCode: 'offboarded' });
      });
      it('a reconnect never clears a different problem, and unknown accounts or other events change nothing', async () => {
        await prisma.whatsAppConnection.update({ where: { liveKey: WABA }, data: { status: 'reauth_required', lastErrorCode: 'token_invalid' } });
        await upd('ACCOUNT_RECONNECTED'); expect(await conn()).toMatchObject({ status: 'reauth_required', lastErrorCode: 'token_invalid' });
        await upd('PARTNER_REMOVED', {}, '9999999'); await upd('PARTNER_ADDED'); await upd('ACCOUNT_VIOLATION');
        expect(await conn()).toMatchObject({ status: 'reauth_required', lastErrorCode: 'token_invalid' });
      });
    });
  });
  it('another organization sees none of it', async () => {
    await say(PN1, WABA, '2348012345678', 'private to A'); await say(PN_B, WABA_B, '2348077777777', 'hello B', 'Chidi');
    expect(await prisma.crmConversation.count({ where: { orgId: orgB } })).toBe(1); expect(await prisma.crmContact.count({ where: { orgId: orgB } })).toBe(1);
    expect((await listConversations({ orgId: orgB, userId: USERS[1], role: 'owner' }, {})).conversations.map((i) => i.visitorLabel)).toEqual(['Chidi (+2348077777777)']);
    expect(await prisma.crmContact.count({ where: { orgId: orgA, name: 'Chidi' } })).toBe(0);
  });
});
