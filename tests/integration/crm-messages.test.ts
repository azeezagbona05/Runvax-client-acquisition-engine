/**
 * Follow-ups on WhatsApp and Telegram, on a REAL disposable MySQL with a fake Meta and a fake Telegram: nothing leaves this machine.
 * Only people who wrote first, through the number or bot they wrote to; the 24-hour rule; STOP; approval; and never twice.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
const tg = vi.hoisted(() => ({ sent: [] as { to: string; text: string }[], next: null as null | { ok: boolean; error_code?: number; description?: string } }));
vi.mock('@/lib/usage', async (o) => ({ ...(await o<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: false }) }));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<typeof import('@/lib/email')>()), createTransporter: () => ({ sendMail: async () => ({}) }) }));
vi.mock('@/lib/agents/telegram', async (o) => ({ ...(await o<typeof import('@/lib/agents/telegram')>()), sendMessageFull: async (_t: string, to: string, text: string) => { if (tg.next) { const r = tg.next; tg.next = null; return r; } tg.sent.push({ to: String(to), text }); return { ok: true, result: { message_id: 1 } }; } }));
import { prisma } from '@/lib/prisma';
import { POST } from '@/app/api/integrations/whatsapp/webhook/route';
import { setGraphTransport, type GraphRequest } from '@/lib/whatsapp/graph';
import { sealToken } from '@/lib/whatsapp/connections';
import { ingest, processUpdate } from '@/lib/telegram/inbox';
import { sealToken as sealTg } from '@/lib/telegram/bots';
import { contactChoices, setContactOptOut, saveAutomation, setAutomationStatus, enrolManually, decideSend, listApprovals, messageOptions } from '@/lib/crm/automation/service';
import { deliverSend, tick, UNSURE_CHAT } from '@/lib/crm/automation/engine';
import { setEmailOptOut } from '@/lib/crm/automation/optout';
import { asksToStart, asksToStop } from '@/lib/crm/automation/messages';
import { takeOver } from '@/lib/crm/core/conversations';
import { createContact } from '@/lib/crm/core/queries';
import { dashboard } from '@/lib/crm/metrics/metrics';
import type { Actor } from '@/lib/crm/core/service';

const SECRET = 'wa_msgs_secret_0123456789abcdef', ENV: Record<string, string> = { META_APP_ID: '4242', META_APP_SECRET: SECRET, META_GRAPH_VERSION: 'v99.0', META_EMBEDDED_SIGNUP_CONFIG_ID: '1' };
const WABA = '3100001', PN = '3100009', U = 'u_ms_owner', saved: Record<string, string | undefined> = {};
let org = '', phoneRow = '', bot = '', tplOk = '', tplBad = '', uid = 0, who = 7000000, wa: { to: string; text?: string; tpl?: string; params?: string[] }[] = [], fail: null | { status: number; code: number } | 'network' = null;
const A = (role: Actor['role'] = 'owner'): Actor => ({ orgId: org, userId: U, role });
const wipe = async () => {
  await prisma.whatsAppEvent.deleteMany({ where: { phoneNumberId: PN } }); const o = { slug: 'ms-a' }, ids = (await prisma.organization.findMany({ where: o, select: { id: true } })).map((x) => x.id), w = { where: { orgId: { in: ids } } };
  for (const t of ['orgAuditLog', 'whatsAppMessage', 'whatsAppContact', 'whatsAppDeployment', 'whatsAppPhoneNumber', 'whatsAppTemplate', 'whatsAppConnection', 'telegramContact', 'telegramBot', 'customAgent', 'crmOpportunity', 'crmContact'] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany(w);
  await prisma.organization.deleteMany({ where: o }); await prisma.user.deleteMany({ where: { id: U } });
};
beforeAll(async () => {
  for (const k of Object.keys(ENV)) { saved[k] = process.env[k]; process.env[k] = ENV[k]; } await wipe();
  await prisma.user.create({ data: { id: U, email: `${U}@ms.test`, name: 'Owner', emailVerified: new Date() } });
  org = (await prisma.organization.create({ data: { name: 'Clinic', slug: 'ms-a', kind: 'business', createdById: U } })).id; await prisma.membership.create({ data: { orgId: org, userId: U, role: 'owner', status: 'active' } });
  const agent = (await prisma.customAgent.create({ data: { userId: U, orgId: org, kind: 'assistant', name: 'Desk', status: 'active', publicKey: 'rva_msgtestmsgtestmsg1', config: { business: { name: 'Clinic', about: 'A clinic.' } } } })).id;
  await expect(mk([{ mode: 'whatsapp', body: 'Hi' }])).rejects.toThrow(/Connect WhatsApp/);
  const conn = await prisma.whatsAppConnection.create({ data: { orgId: org, wabaId: WABA, liveKey: WABA, status: 'connected', sealedToken: sealToken('EAAmsgtokenAAAAAAAAAAAAAAAAAAAA') } });
  phoneRow = (await prisma.whatsAppPhoneNumber.create({ data: { orgId: org, connectionId: conn.id, phoneNumberId: PN, liveKey: PN, displayPhone: '+1 555 0100' } })).id;
  await prisma.whatsAppDeployment.create({ data: { orgId: org, phoneRowId: phoneRow, agentId: agent, name: 'WA', status: 'active', activeKey: phoneRow } });
  const tpl = (name: string, status: string, metaTemplateId: string) => prisma.whatsAppTemplate.create({ data: { orgId: org, connectionId: conn.id, metaTemplateId, name, language: 'en', category: 'UTILITY', status, components: [{ type: 'BODY', text: 'Hello {{1}}, still interested in {{2}}?' }] } });
  tplOk = (await tpl('checkin', 'APPROVED', '901')).id; tplBad = (await tpl('waiting', 'PENDING', '902')).id;
  bot = (await prisma.telegramBot.create({ data: { orgId: org, name: 'Bot', username: 'clinicbot', status: 'active', assignedAgentId: agent, sealedToken: sealTg('123456789:AAmsgtesttokenAAAAAAAAAAAAAAAAAAAAA') } })).id;
}, 60_000);
afterAll(async () => { setGraphTransport(null); await wipe(); for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
beforeEach(async () => {
  wa = []; tg.sent.length = 0; tg.next = null; fail = null;
  await prisma.crmAutomation.deleteMany({ where: { orgId: org } });
  setGraphTransport(async (req: GraphRequest) => {
    if (!/^\d+\/messages$/.test(req.path)) return { status: 404, json: { error: { message: 'x', code: 100 } } };
    if (fail === 'network') { fail = null; throw new Error('timeout'); } if (fail) { const f = fail; fail = null; return { status: f.status, json: { error: { message: 'no', code: f.code } } }; }
    const b = req.body as { to: string; text?: { body: string }; template?: { name: string; components?: { parameters: { text: string }[] }[] } };
    wa.push({ to: b.to, text: b.text?.body, tpl: b.template?.name, params: b.template?.components?.[0]?.parameters.map((p) => p.text) }); return { status: 200, json: { messages: [{ id: `wamid.MS${++uid}` }] } };
  });
});
async function say(from: string, text: string) {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'messages', value: { metadata: { phone_number_id: PN }, contacts: [{ wa_id: from, profile: { name: 'Ada Obi' } }], messages: [{ from, id: `wamid.IN${++uid}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }] });
  await POST(new NextRequest('http://localhost/hook', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}` } }));
}
/** A customer who wrote on WhatsApp a while ago, so a follow-up is not taken as an answer to a live chat. */
async function customer(hoursAgo = 2) {
  const from = `23480${++who}`; await say(from, 'Hi, do you do whitening?'); wa = [];
  const chat = await prisma.customAgentChat.findFirstOrThrow({ where: { channel: 'whatsapp', externalId: `wa:${phoneRow}:${from}` } }), conv = await prisma.crmConversation.findUniqueOrThrow({ where: { chatId: chat.id } }), at = new Date(Date.now() - hoursAgo * 3_600_000);
  await prisma.whatsAppContact.updateMany({ where: { phoneRowId: phoneRow, waId: from }, data: { lastInboundAt: at } }); await prisma.crmConversation.update({ where: { id: conv.id }, data: { lastVisitorAt: at } });
  return { from, id: conv.contactId!, conv: conv.id, chat: chat.id };
}
const update = async (from: string, text: string) => { const r = await ingest(await prisma.telegramBot.findUniqueOrThrow({ where: { id: bot } }), { updateId: String(++uid), slim: { kind: 'text', chatId: from, userId: from, text, from: { firstName: 'Tolu' } } }); await processUpdate(r.id); };
async function mk(steps: Record<string, unknown>[], o: Record<string, unknown> = {}) { const a = await saveAutomation(A(), null, { kind: 'followup', name: `M${++uid}`, trigger: 'manual', requireApproval: false, windowStart: 0, windowEnd: 24, weekdaysOnly: false, steps: steps.map((s) => ({ delayMinutes: 0, ...s })), ...o }); await setAutomationStatus(A(), a.id, 'activate'); return a; }
const sends = (runId: string) => prisma.crmAutomationSend.findMany({ where: { runId }, orderBy: { stepPosition: 'asc' } });
const runNow = async (steps: Record<string, unknown>[], id: string, o: Record<string, unknown> = {}) => { const a = await mk(steps, o), run = await enrolManually(A(), a.id, id); await tick(); return { a, run, sends: await sends(run.id) }; };
const words = { mode: 'whatsapp', body: 'Hi {{firstName}}, any questions?' }, template = { mode: 'whatsapp', config: { templateId: '', params: ['{{firstName}}', 'whitening'] } };

describe('WhatsApp', () => {
  it('sends in the chat they wrote in, once, and shows it there without taking the chat from the assistant', async () => {
    const c = await customer(), r = await runNow([words], c.id); await tick(); await deliverSend(r.sends[0].id);
    expect(wa).toEqual([expect.objectContaining({ to: c.from, text: 'Hi Ada, any questions?' })]); expect(r.sends[0]).toMatchObject({ status: 'sent', channel: 'whatsapp', toEmail: '' });
    const chat = await prisma.customAgentChat.findUniqueOrThrow({ where: { id: c.chat } }); expect((chat.messages as { r: string; t: string }[]).at(-1)).toMatchObject({ r: 'a', t: 'Hi Ada, any questions?' });
    expect((await prisma.crmConversation.findUniqueOrThrow({ where: { id: c.conv } })).takeoverBy).toBeNull(); expect(await prisma.crmInteraction.count({ where: { contactId: c.id, kind: 'automation', summary: { startsWith: 'Automatic WhatsApp' } } })).toBe(1);
  });
  it('after 24 hours its own words are passed over and an approved template goes', async () => {
    const c = await customer(30), r = await runNow([words, { ...template, config: { ...template.config, templateId: tplOk } }], c.id); await tick();
    expect((await sends(r.run.id)).map((s) => [s.status, s.skipReason])).toEqual([['skipped', 'window_closed'], ['sent', null]]);
    expect(wa).toEqual([expect.objectContaining({ to: c.from, tpl: 'checkin', params: ['Ada', 'whitening'] })]);
  });
  it('checks the 24 hours again at the moment of sending', async () => {
    const c = await customer(23), r = await runNow([words], c.id, { requireApproval: true }); expect(r.sends[0].status).toBe('pending_approval'); expect(wa).toEqual([]);
    await prisma.whatsAppContact.updateMany({ where: { waId: c.from }, data: { lastInboundAt: new Date(Date.now() - 25 * 3_600_000) } }); await decideSend(A(), r.sends[0].id, { action: 'approve' });
    expect(wa).toEqual([]); expect((await sends(r.run.id))[0]).toMatchObject({ status: 'skipped', skipReason: 'window_closed' });
  });
  it('a template is only usable when Meta approved it, with every blank filled, and is not edited at approval', async () => {
    await expect(mk([{ mode: 'whatsapp', config: { templateId: tplBad, params: ['a', 'b'] } }])).rejects.toThrow(/approved/); await expect(mk([{ mode: 'whatsapp', config: { templateId: tplOk, params: ['a'] } }])).rejects.toThrow(/blank/); await expect(mk([{ mode: 'whatsapp', config: { templateId: tplOk, params: ['a', '{{coupon}}'] } }])).rejects.toThrow(/coupon/);
    expect((await messageOptions(org)).templates.map((t) => t.id)).toEqual([tplOk]);
    const c = await customer(48), r = await runNow([{ mode: 'whatsapp', config: { templateId: tplOk, params: ['{{firstName}}', 'a visit'] } }], c.id, { requireApproval: true });
    expect((await listApprovals(A())).find((x) => x.id === r.sends[0].id)).toMatchObject({ channel: 'whatsapp', template: true, body: 'Hello Ada, still interested in a visit?' });
    await decideSend(A(), r.sends[0].id, { action: 'approve', body: 'Something else' }); expect(wa[0]).toMatchObject({ tpl: 'checkin', params: ['Ada', 'a visit'] }); expect((await sends(r.run.id))[0].body).toBe('Hello Ada, still interested in a visit?');
  });
  it('STOP ends it at once and for good; START lets it begin again; other words do neither', async () => {
    const c = await customer(), a = await mk([{ ...words, delayMinutes: 60 }]), run = await enrolManually(A(), a.id, c.id);
    await say(c.from, "Please don't stop the order"); expect((await prisma.whatsAppContact.findFirstOrThrow({ where: { waId: c.from } })).optedOutAt).toBeNull();
    wa = []; await say(c.from, 'STOP'); expect(wa).toHaveLength(1); expect(wa[0].text).toMatch(/not get automatic messages/);
    expect(await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ status: 'stopped', stopReason: 'opted_out' }); expect(await prisma.crmInteraction.count({ where: { contactId: c.id, kind: 'optout' } })).toBe(1);
    await expect(enrolManually(A(), a.id, c.id)).rejects.toThrow(/asked for no automatic/);
    wa = []; await say(c.from, 'What are your hours?'); expect(wa).toHaveLength(1); // they are still answered
    await say(c.from, 'start'); expect((await prisma.whatsAppContact.findFirstOrThrow({ where: { waId: c.from } })).optedOutAt).toBeNull();
    for (const x of ['stop', ' Stop. ', '/stop', 'UNSUBSCRIBE', 'opt out']) expect(asksToStop(x)).toBe(true); for (const x of ['stop by today', 'non-stop', 'when do you start']) expect([asksToStop(x), asksToStart(x)]).toEqual([false, false]);
  });
  it('is left alone while a colleague has the chat, and someone who unsubscribed themselves is not messaged either', async () => {
    const c = await customer(); await takeOver(A(), c.conv); expect((await runNow([words], c.id)).sends[0]).toMatchObject({ status: 'skipped', skipReason: 'team_handling' });
    const d = await customer(), a = await mk([{ ...words, delayMinutes: 60 }]), run = await enrolManually(A(), a.id, d.id); await setEmailOptOut(org, d.id, true, null, 'link');
    expect((await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('stopped'); await expect(enrolManually(A(), a.id, d.id)).rejects.toThrow(/asked for no automatic/); expect(wa).toEqual([]);
  });
  it('never sends twice when it cannot tell whether the first one arrived; tries again when it was refused', async () => {
    const c = await customer(), a = await mk([words]); const run = await enrolManually(A(), a.id, c.id); fail = 'network'; await tick();
    expect((await sends(run.id))[0]).toMatchObject({ status: 'pending_approval', error: UNSURE_CHAT }); await tick(); expect(wa).toEqual([]);
    const d = await customer(), two = await enrolManually(A(), a.id, d.id); fail = { status: 429, code: 130429 }; await tick(); expect((await sends(two.id))[0]).toMatchObject({ status: 'scheduled', attempts: 1 }); await tick(); expect(wa).toHaveLength(1);
    const e = await customer(), three = await enrolManually(A(), a.id, e.id); fail = { status: 400, code: 131026 }; await tick(); expect((await sends(three.id))[0].status).toBe('failed'); expect((await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: three.id } })).status).toBe('completed');
  });
  it('waits when the number is disconnected, keeps to send hours and one message a day', async () => {
    const c = await customer(), num = { where: { orgId: org } }, a = await mk([words, { ...words, body: 'And again' }]), run = await enrolManually(A(), a.id, c.id);
    await prisma.whatsAppConnection.updateMany({ ...num, data: { status: 'requires_action' } }); await tick(); expect((await sends(run.id))[0]).toMatchObject({ status: 'scheduled', error: expect.stringMatching(/not connected/) });
    await prisma.whatsAppConnection.updateMany({ ...num, data: { status: 'connected' } }); await tick(); await tick(); await tick(); expect(wa).toHaveLength(1); expect((await sends(run.id))[1].status).toBe('scheduled');
    const d = await customer(), h = new Date().getUTCHours(), shut = (h + 3) % 23; const r = await runNow([words], d.id, { windowStart: shut, windowEnd: shut + 1 }); expect(r.sends[0].status).toBe('scheduled'); expect(wa).toEqual([]);
  });
});

describe('Telegram, and automations that mix ways', () => {
  it('goes through the bot they wrote to, and /stop ends it', async () => {
    const from = '990011'; await update(from, 'Hello, I am Tolu, tolu@ms.test'); const conv = await prisma.crmConversation.findFirstOrThrow({ where: { orgId: org, channel: 'telegram' } });
    const contactId = conv.contactId ?? (await createContact(A(), { name: 'Tolu', email: 'tolu@ms.test' })).id; await prisma.crmConversation.update({ where: { id: conv.id }, data: { contactId, lastVisitorAt: new Date(Date.now() - 90 * 3_600_000) } }); tg.sent.length = 0;
    const r = await runNow([{ mode: 'telegram', body: 'Still interested?' }], contactId); expect(tg.sent).toEqual([{ to: from, text: 'Still interested?' }]); expect(r.sends[0]).toMatchObject({ status: 'sent', channel: 'telegram' });
    await prisma.crmAutomationSend.deleteMany({ where: { contactId } }); tg.next = { ok: false, error_code: 0 }; const u = await runNow([{ mode: 'telegram', body: 'Again' }], contactId); expect(u.sends[0]).toMatchObject({ status: 'pending_approval', error: UNSURE_CHAT });
    await update(from, '/stop'); expect((await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: u.run.id } })).stopReason).toBe('opted_out'); await expect(enrolManually(A(), u.a.id, contactId)).rejects.toThrow(/no automatic/);
    await update(from, '/start'); expect((await prisma.telegramContact.findFirstOrThrow({ where: { telegramUserId: from } })).optedOutAt).toBeNull();
  });
  it('passes over a step that cannot reach them and carries on; a person who never wrote is not messaged', async () => {
    await prisma.orgIntegration.upsert({ where: { orgId_provider: { orgId: org, provider: 'mailbox' } }, create: { orgId: org, provider: 'mailbox', status: 'connected', connectedById: U }, update: {} });
    const c = await customer(), r = await runNow([{ mode: 'template', subject: 'Hi', body: 'Hello' }, { mode: 'telegram', body: 'Hi' }, words], c.id); await tick(); await tick();
    expect((await sends(r.run.id)).map((s) => [s.status, s.skipReason])).toEqual([['skipped', 'no_email'], ['skipped', 'no_chat'], ['sent', null]]);
    const cold = (await createContact(A(), { name: 'Cold', phone: '+2348077770000' })).id, a = await mk([words]); await expect(enrolManually(A(), a.id, cold)).rejects.toThrow(/has not written to you/);
  });
  it('is not counted as email', async () => { const c = await customer(); await runNow([words], c.id); expect(wa).toHaveLength(1); const d = JSON.stringify(await dashboard(A(), { preset: 'today' })), i = d.indexOf('"tEmails"'); expect(i).toBeGreaterThan(0); expect(d.slice(i, i + 120)).toMatch(/"value":0\b/); });
});

describe('a choice for each channel', () => {
  const off = async (id: string) => { const c = await contactChoices(org, id); return [c.email.off, c.whatsapp.off, c.telegram.off]; };
  it('stopping one leaves the others on, ends only what uses it, and only a manager can undo it', async () => {
    const c = await customer(), a = await mk([{ ...words, delayMinutes: 60 }]), run = await enrolManually(A(), a.id, c.id);
    await setContactOptOut(A('agent'), c.id, true, 'telegram').catch(() => null); await setContactOptOut(A(), c.id, true, 'telegram'); await setContactOptOut(A(), c.id, true, 'email');
    expect(await off(c.id)).toEqual([true, false, true]); expect((await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('active');
    await setContactOptOut(A(), c.id, true, 'whatsapp'); expect((await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: run.id } }))).toMatchObject({ status: 'stopped', stopReason: 'opted_out' });
    await expect(enrolManually(A(), a.id, c.id)).rejects.toThrow(); expect(wa).toEqual([]);
    await expect(setContactOptOut(A('agent'), c.id, false, 'whatsapp')).rejects.toThrow(/managers/); await setContactOptOut(A('manager'), c.id, false, 'whatsapp'); expect(await off(c.id)).toEqual([true, false, true]);
    expect((await runNow([words], c.id)).sends[0].status).toBe('sent'); expect(wa).toHaveLength(1);
  });
  it('is asked again at the moment of sending', async () => {
    const c = await customer(), a = await mk([words], { requireApproval: true }), run = await enrolManually(A(), a.id, c.id); await tick(); const s = (await sends(run.id))[0]; expect(s.status).toBe('pending_approval');
    await prisma.crmContact.update({ where: { id: c.id }, data: { whatsappOptOutAt: new Date() } }); await decideSend(A(), s.id, { action: 'approve' } as never).catch(() => null); await tick(); await tick();
    expect(wa).toEqual([]); expect((await sends(run.id))[0].status).not.toBe('sent');
  });
  it('a customer\'s own STOP shows as theirs, and their START lifts what the team recorded', async () => {
    const c = await customer(); await say(c.from, 'stop'); expect((await contactChoices(org, c.id)).whatsapp).toMatchObject({ off: true, byCustomer: true }); expect((await contactChoices(org, c.id)).email.off).toBe(false);
    await setContactOptOut(A(), c.id, true, 'whatsapp'); await say(c.from, 'start'); expect((await contactChoices(org, c.id)).whatsapp.off).toBe(false);
  });
  it('unsubscribing themselves stops all three', async () => { const c = await customer(); await setEmailOptOut(org, c.id, true, null, 'reply'); expect(await off(c.id)).toEqual([true, true, true]); });
});

