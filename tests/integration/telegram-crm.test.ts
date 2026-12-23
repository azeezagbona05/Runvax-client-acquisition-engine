/**
 * Telegram Bot Studio feeding the unified inbox and CRM, on a REAL disposable MySQL with the REAL agent engine (AI off, so the free built-in replies answer):
 * one conversation per person per bot, Telegram as the lead source, one contact and lead however many messages, no merging on names,
 * human takeover and release, replies leaving through the right bot, delivery failures shown, and organization isolation.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';

const tg = vi.hoisted(() => ({ sent: [] as Array<{ token: string; chat: string; text: string }>, next: [] as Array<{ ok: boolean; error_code?: number }> }));
vi.mock('@/lib/agents/telegram', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/telegram')>()),
  sendMessageFull: vi.fn(async (token: string, chat: string, text: string) => { const r = tg.next.shift() ?? { ok: true }; if (r.ok) tg.sent.push({ token, chat: String(chat), text }); return r; }),
  sendMessage: vi.fn(async (token: string, chat: string, text: string) => { tg.sent.push({ token, chat: String(chat), text }); return { ok: true }; }),
}));
vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: false }) }));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import { sealToken, sealToken as seal } from '@/lib/telegram/bots';
import { parseUpdate, ingest, drainChat } from '@/lib/telegram/inbox';
import { tgExternalId, telegramInfo } from '@/lib/telegram/crm';
import { takeOver, releaseToAi, staffReply, getConversation, listConversations } from '@/lib/crm/core/conversations';
import { sealSecrets } from '@/lib/agents/store';
import type { Actor } from '@/lib/crm/core/service';

const USERS = ['u_tc_owner', 'u_tc_mgr', 'u_tc_b'];
let orgA = '', orgB = '', agentId = '', botA = '', botA2 = '';
const A = (userId = 'u_tc_owner', role: Actor['role'] = 'owner'): Actor => ({ orgId: orgA, userId, role });
const TOKEN_A = '555555555:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', TOKEN_A2 = '666666666:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
let uid = 1000;
async function say(botId: string, chat: number, text: string, from: Record<string, unknown> = {}) {
  const raw = { update_id: ++uid, message: { message_id: uid, chat: { id: chat, type: 'private' }, from: { id: chat, is_bot: false, first_name: 'Ada', last_name: 'Lovelace', username: 'ada_l', ...from }, text } };
  const bot = await prisma.telegramBot.findUniqueOrThrow({ where: { id: botId } });
  const p = parseUpdate(raw)!; const s = await ingest(bot, p); await drainChat(botId, String(chat)); return s;
}
const chatOf = (botId: string, chat: number) => prisma.customAgentChat.findFirstOrThrow({ where: { agentId, externalId: tgExternalId(botId, String(chat)) } });
const convOf = async (botId: string, chat: number) => prisma.crmConversation.findUniqueOrThrow({ where: { chatId: (await chatOf(botId, chat)).id } });

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'tgc-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) { await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.telegramBot.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } }); }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'tgc-' } } });
  await prisma.user.deleteMany({ where: { id: { in: USERS } } });
}
beforeAll(async () => {
  await wipe();
  for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@tc.test`, name: id, emailVerified: new Date() } });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'tgc-a', kind: 'business', createdById: 'u_tc_owner' } })).id;
  orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'tgc-b', kind: 'business', createdById: 'u_tc_b' } })).id;
  await prisma.membership.create({ data: { orgId: orgA, userId: 'u_tc_owner', role: 'owner' } }); await prisma.membership.create({ data: { orgId: orgA, userId: 'u_tc_mgr', role: 'manager' } }); await prisma.membership.create({ data: { orgId: orgB, userId: 'u_tc_b', role: 'owner' } });
  agentId = (await prisma.customAgent.create({ data: { userId: 'u_tc_owner', orgId: orgA, kind: 'assistant', name: 'Front desk', status: 'active', publicKey: 'rva_tctesttctesttctest01', config: { business: { name: 'Clinic', about: 'A dental clinic.' }, skills: ['knowledge', 'leadCapture', 'handoff'], channels: { web: true, telegram: false, telegramBot: '' } } } })).id;
  const mk = (id: string, name: string, tgId: string, user: string, token: string) => prisma.telegramBot.create({ data: { id, orgId: orgA, name, telegramBotId: tgId, username: user, sealedToken: sealToken(token), assignedAgentId: agentId, status: 'active', webhookStatus: 'set' } }).then((b) => b.id);
  botA = await mk('tcbotaaaaaaaaaaaa01', 'Front desk bot', '555555555', 'front_bot', TOKEN_A); botA2 = await mk('tcbotaaaaaaaaaaaa02', 'Promo bot', '666666666', 'promo_bot', TOKEN_A2);
});
afterAll(wipe);
beforeEach(() => { tg.sent = []; tg.next = []; });
void seal;

describe('Telegram conversations in the unified inbox', () => {
  it('a new person is one open Telegram conversation, labelled with their Telegram name, with no contact or lead yet', async () => {
    await say(botA, 7001, 'Hi, do you do whitening?');
    const c = await convOf(botA, 7001);
    expect(c).toMatchObject({ orgId: orgA, channel: 'telegram', status: 'open', contactId: null, leadId: null, agentId });
    expect(c.visitorLabel).toBe('Ada Lovelace (@ada_l)');
    expect(await prisma.crmContact.count({ where: { orgId: orgA } })).toBe(0);
    expect(tg.sent).toHaveLength(1);
  });
  it('many messages stay one conversation; sharing an email creates ONE contact and ONE lead sourced from Telegram', async () => {
    await say(botA, 7001, 'my email is ada@tc.test');
    for (const t of ['thanks', 'and the price?', 'ok great']) await say(botA, 7001, t);
    const c = await convOf(botA, 7001);
    expect(c.contactId).toBeTruthy(); expect(c.leadId).toBeTruthy();
    expect(await prisma.crmConversation.count({ where: { orgId: orgA, channel: 'telegram' } })).toBe(1);
    expect(await prisma.crmContact.count({ where: { orgId: orgA, emailNorm: 'ada@tc.test' } })).toBe(1);
    const leads = await prisma.crmLead.findMany({ where: { orgId: orgA, contactId: c.contactId! } }); expect(leads).toHaveLength(1); expect(leads[0].source).toBe('telegram');
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: c.contactId! } })).name).toBe('Ada Lovelace');
  });
  it('the Telegram contact remembers the CRM contact, and the timeline says so exactly once', async () => {
    const c = await convOf(botA, 7001);
    expect((await prisma.telegramContact.findUniqueOrThrow({ where: { botId_telegramUserId: { botId: botA, telegramUserId: '7001' } } })).crmContactId).toBe(c.contactId);
    expect(await prisma.crmInteraction.count({ where: { contactId: c.contactId!, summary: { contains: 'Chatting on Telegram as @ada_l' } } })).toBe(1);
  });
  it('the same email from another Telegram person is the SAME contact (the CRM’s own rule); the same name alone merges nothing', async () => {
    await say(botA, 7002, 'hello, ada@tc.test again', { first_name: 'Someone', last_name: 'Else', username: 'someone' });
    expect((await convOf(botA, 7002)).contactId).toBe((await convOf(botA, 7001)).contactId);
    await say(botA, 7003, 'hi there', { first_name: 'Ada', last_name: 'Lovelace', username: 'ada_l' }); // same name and username, different Telegram id
    expect((await convOf(botA, 7003)).contactId).toBeNull();
    expect(await prisma.crmContact.count({ where: { orgId: orgA } })).toBe(1);
  });
  it('the same person on two bots of the same agent is two conversations, each answered through its own bot', async () => {
    tg.sent = []; await say(botA2, 7001, 'hello from the promo bot');
    expect((await chatOf(botA2, 7001)).id).not.toBe((await chatOf(botA, 7001)).id);
    expect(tg.sent[0].token).toBe(TOKEN_A2);
  });
  it('shows in the inbox list with the Telegram filter', async () => {
    const list = await listConversations(A(), { channel: 'telegram' }); expect(list.conversations.length).toBeGreaterThanOrEqual(3);
    expect(list.conversations.every((c: { channel: string }) => c.channel === 'telegram')).toBe(true);
  });
});

describe('human takeover and handing back', () => {
  it('a person takes over: the AI stays silent, the staff reply leaves through the same bot, and the customer’s message is still saved', async () => {
    const c = await convOf(botA, 7001); await takeOver(A(), c.id);
    tg.sent = []; await staffReply(A(), c.id, 'Hello Ada, this is Sam from the clinic.');
    expect(tg.sent).toEqual([{ token: TOKEN_A, chat: '7001', text: 'Hello Ada, this is Sam from the clinic.' }]);
    const engineCalls = await prisma.customAgentChat.findUniqueOrThrow({ where: { id: c.chatId } }); const before = (engineCalls.messages as unknown[]).length;
    tg.sent = []; await say(botA, 7001, 'Can I come at 5pm?');
    const after = await prisma.customAgentChat.findUniqueOrThrow({ where: { id: c.chatId } }); const m = after.messages as Array<{ r: string; t: string }>;
    expect(m.length).toBe(before + 1); expect(m[m.length - 1]).toMatchObject({ r: 'v', t: 'Can I come at 5pm?' }); // saved, and no AI turn added
    expect(tg.sent).toHaveLength(1); expect(tg.sent[0].text).toMatch(/member of our team/);
    expect((await getConversation(A(), c.id)).telegram).toMatchObject({ bot: { username: 'front_bot', connected: true }, person: { username: 'ada_l' } });
  });
  it('releasing to the AI makes it answer again', async () => {
    const c = await convOf(botA, 7001); await releaseToAi(A(), c.id); tg.sent = [];
    await say(botA, 7001, 'do you open on Saturdays?'); expect(tg.sent).toHaveLength(1); expect(tg.sent[0].text).not.toMatch(/member of our team/);
  });
  it('a staff reply Telegram refuses is not saved; a blocked person is flagged and shown on the conversation', async () => {
    const c = await convOf(botA, 7001); const before = ((await prisma.customAgentChat.findUniqueOrThrow({ where: { id: c.chatId } })).messages as unknown[]).length;
    tg.next.push({ ok: false, error_code: 403 });
    await expect(staffReply(A(), c.id, 'are you there?')).rejects.toMatchObject({ status: 409 });
    expect(((await prisma.customAgentChat.findUniqueOrThrow({ where: { id: c.chatId } })).messages as unknown[]).length).toBe(before);
    expect((await getConversation(A(), c.id)).telegram?.person?.blocked).toBe(true);
    tg.next.push({ ok: false, error_code: 502 }); await expect(staffReply(A(), c.id, 'again')).rejects.toMatchObject({ status: 502 });
  });
  it('replies that exhausted their retries show on the conversation as undelivered', async () => {
    await prisma.telegramUpdate.create({ data: { botId: botA, updateId: '999001', chatId: '7001', status: 'failed', attempts: 5, payload: { kind: 'text' }, lastError: 'Telegram 500: boom' } });
    const t = await telegramInfo(orgA, tgExternalId(botA, '7001')); expect(t?.undelivered).toHaveLength(1);
  });
});

describe('isolation and older connections', () => {
  it('another organization cannot open the conversation, and the Telegram details are not revealed to it', async () => {
    const c = await convOf(botA, 7001); const b: Actor = { orgId: orgB, userId: 'u_tc_b', role: 'owner' };
    await expect(getConversation(b, c.id)).rejects.toMatchObject({ status: 404 });
    await expect(staffReply(b, c.id, 'hi')).rejects.toMatchObject({ status: 404 });
    expect(await telegramInfo(orgB, tgExternalId(botA, '7001'))).toBeNull();
    expect((await listConversations(b, {})).conversations).toHaveLength(0);
  });
  it('a staff reply cannot leave through a bot of another organization even with a forged conversation id', async () => {
    const other = await prisma.telegramBot.create({ data: { id: 'tcbotbbbbbbbbbbbb01', orgId: orgB, name: 'B bot', telegramBotId: '777777777', username: 'b_bot', sealedToken: sealToken('777777777:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'), status: 'active' } });
    const forged = await prisma.customAgentChat.create({ data: { agentId, userId: 'u_tc_owner', channel: 'telegram', externalId: tgExternalId(other.id, '1'), messages: [], status: 'open' } });
    const conv = await prisma.crmConversation.create({ data: { orgId: orgA, chatId: forged.id, agentId, channel: 'telegram' } });
    tg.sent = []; await expect(staffReply(A(), conv.id, 'x')).rejects.toMatchObject({ status: 409 }); expect(tg.sent).toHaveLength(0);
  });
  it('an older per-agent Telegram chat still works exactly as before: its own source and its own token', async () => {
    const legacyAgent = await prisma.customAgent.create({ data: { userId: 'u_tc_owner', orgId: orgA, kind: 'assistant', name: 'Old', status: 'active', publicKey: 'rva_tctesttctesttctest02', secret: sealSecrets({ telegramToken: '888888888:DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD' }), config: { business: { name: 'C', about: 'x' }, skills: ['knowledge', 'leadCapture'], channels: { web: false, telegram: true, telegramBot: 'old_bot' } } } });
    const { handleChatMessage } = await import('@/lib/agents/chat');
    await handleChatMessage(legacyAgent, 'telegram', '4242', 'my email is old@tc.test');
    const chat = await prisma.customAgentChat.findFirstOrThrow({ where: { agentId: legacyAgent.id } }); const conv = await prisma.crmConversation.findUniqueOrThrow({ where: { chatId: chat.id } });
    expect((await prisma.crmLead.findFirstOrThrow({ where: { id: conv.leadId! } })).source).toBe('ai_receptionist');
    await takeOver(A(), conv.id); tg.sent = []; await staffReply(A(), conv.id, 'hello'); expect(tg.sent).toEqual([{ token: '888888888:DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD', chat: '4242', text: 'hello' }]);
  });
});
