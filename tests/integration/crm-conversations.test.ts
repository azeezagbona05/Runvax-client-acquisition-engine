import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

let tgOk = true;
vi.mock('@/lib/agents/telegram', () => ({ sendMessage: vi.fn(async () => ({ ok: tgOk })), validToken: () => true, getMe: vi.fn(), setWebhook: vi.fn(), deleteWebhook: vi.fn() }));
vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: false }) }));

import { prisma } from '@/lib/prisma';
import { handleChatMessage } from '@/lib/agents/chat';
import { sealSecrets } from '@/lib/agents/store';
import { sendMessage } from '@/lib/agents/telegram';
import { takeOver, releaseToAi, staffReply, resolveConversation, reopenConversation, listConversations, getConversation, assignConversation, summariseConversation, importExistingChats, receptionistActivity, appendMessages, TAKEOVER_ACK } from '@/lib/crm/core/conversations';
import type { Actor } from '@/lib/crm/core/service';
import * as pollRoute from '@/app/api/site-agent/[key]/chat/route';

const USERS = ['cv_owner', 'cv_mgr', 'cv_agent', 'cv_agent2', 'cv_viewer'];
let ORG = '', AGENT: Awaited<ReturnType<typeof prisma.customAgent.create>>, TG: typeof AGENT;
const act = (userId: string, role: Actor['role']): Actor => ({ orgId: ORG, userId, role });
const owner = () => act('cv_owner', 'owner'), mgr = () => act('cv_mgr', 'manager'), agent = () => act('cv_agent', 'agent'), agent2 = () => act('cv_agent2', 'agent'), viewer = () => act('cv_viewer', 'viewer');
const convOf = async (sid: string, a = AGENT) => { const chat = await prisma.customAgentChat.findFirstOrThrow({ where: { agentId: a.id, externalId: sid } }); return { chat, conv: await prisma.crmConversation.findUniqueOrThrow({ where: { chatId: chat.id } }) }; };
const say = (sid: string, t: string, a = AGENT, ch: 'web' | 'telegram' = 'web') => handleChatMessage(a, ch, sid, t);

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: 'cv-main' } });
  await prisma.user.deleteMany({ where: { id: { in: USERS } } });
  for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  const o = await prisma.organization.create({ data: { name: 'cv', slug: 'cv-main', kind: 'business', createdById: 'cv_owner' } });
  ORG = o.id;
  for (const [u, r] of [['cv_owner', 'owner'], ['cv_mgr', 'manager'], ['cv_agent', 'agent'], ['cv_agent2', 'agent'], ['cv_viewer', 'viewer']]) await prisma.membership.create({ data: { orgId: ORG, userId: u, role: r } });
  const mk = (key: string, secret?: string) => prisma.customAgent.create({ data: { userId: 'cv_owner', orgId: ORG, kind: 'assistant', name: 'Front desk', status: 'active', publicKey: key, config: { business: { name: 'Clinic', about: 'A dental clinic.' }, skills: ['knowledge', 'leadCapture', 'handoff'], channels: { web: true, telegram: true, telegramBot: '' } }, secret } });
  AGENT = await mk('rva_cvtestkeycvtestkey01');
  TG = await mk('rva_cvtestkeycvtestkey02', sealSecrets({ telegramToken: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }));
});

describe('the live chat feeds the CRM', () => {
  it('an anonymous chat is tracked but creates no contact; sharing an email links one contact and one lead', async () => {
    await say('sid_anon_0001', 'Hi, do you do whitening?');
    let { conv } = await convOf('sid_anon_0001');
    expect(conv).toMatchObject({ contactId: null, status: 'open', aiTurns: 1 });
    await say('sid_anon_0001', 'My email is zed@cv.test and my name is Zed');
    ({ conv } = await convOf('sid_anon_0001'));
    expect(conv.contactId).toBeTruthy(); expect(conv.leadId).toBeTruthy();
    await say('sid_anon_0001', 'thanks');
    expect(await prisma.crmContact.count({ where: { orgId: ORG, emailNorm: 'zed@cv.test' } })).toBe(1);
    expect(await prisma.crmLead.count({ where: { orgId: ORG, contactId: conv.contactId! } })).toBe(1);
    expect((await prisma.crmLead.findFirstOrThrow({ where: { contactId: conv.contactId! } })).source).toBe('ai_receptionist');
  });
  it('a second chat from the same person is a second conversation on the SAME contact and lead', async () => {
    await say('sid_zed_second', 'Hello again, zed@cv.test here');
    const a = await convOf('sid_anon_0001'), b = await convOf('sid_zed_second');
    expect(b.conv.contactId).toBe(a.conv.contactId); expect(b.conv.leadId).toBe(a.conv.leadId);
    expect(await prisma.crmContact.count({ where: { orgId: ORG, emailNorm: 'zed@cv.test' } })).toBe(1);
  });
  it('asking for a person marks a hand-off once and writes it on the contact timeline', async () => {
    await say('sid_hand_0001', 'I am Hana, hana@cv.test. I want to speak to a human');
    await say('sid_hand_0001', 'hello? a real person please');
    const { conv } = await convOf('sid_hand_0001');
    expect(conv.handoffAt).not.toBeNull();
    const n = await prisma.crmInteraction.count({ where: { contactId: conv.contactId!, summary: { contains: 'asked for a person' } } });
    expect(n).toBe(1);
    expect((await listConversations(mgr(), { status: 'needs_person' })).conversations.map((c) => c.id)).toContain(conv.id);
  });
  it('with the flag off nothing is written to the CRM and the chat still works', async () => {
    vi.stubEnv('CRM_CORE', '0');
    const r = await say('sid_flag_off1', 'I am off, off@cv.test');
    vi.unstubAllEnvs();
    expect(r.reply).toBeTruthy();
    const chat = await prisma.customAgentChat.findFirstOrThrow({ where: { externalId: 'sid_flag_off1' } });
    expect(await prisma.crmConversation.count({ where: { chatId: chat.id } })).toBe(0);
    expect(await prisma.crmContact.count({ where: { orgId: ORG, emailNorm: 'off@cv.test' } })).toBe(0);
  });
});

describe('human takeover', () => {
  it('while a person has it the AI stays silent, then speaks again once handed back', async () => {
    await say('sid_take_0001', 'Hi I am Tola tola@cv.test');
    const { conv } = await convOf('sid_take_0001');
    await expect(takeOver(viewer(), conv.id)).rejects.toThrow(/read-only/);
    await takeOver(agent(), conv.id);
    const r = await say('sid_take_0001', 'Are you there?');
    expect(r.reply).toBe(TAKEOVER_ACK);
    const { chat } = await convOf('sid_take_0001');
    const m = chat.messages as { r: string; t: string }[];
    expect(m[m.length - 1]).toMatchObject({ r: 'v', t: 'Are you there?' });
    expect(m.some((x) => x.t === TAKEOVER_ACK)).toBe(false);
    const w = (await getConversation(agent(), conv.id)).conversation;
    expect(w.aiTurns).toBe(1);
    await expect(takeOver(agent2(), conv.id)).rejects.toThrow(/already handling|not found/i);
    await releaseToAi(agent(), conv.id);
    const r2 = await say('sid_take_0001', 'Hello?');
    expect(r2.reply).not.toBe(TAKEOVER_ACK);
  });
  it('a staff reply is saved as a staff turn, takes over, and reaches only that visitor\'s widget poll', async () => {
    await say('sid_reply_001', 'Hi I am Rae rae@cv.test');
    const { conv, chat } = await convOf('sid_reply_001');
    expect(await staffReply(agent(), conv.id, '  Hello Rae, this is Sam.  ')).toEqual({ delivered: 'queued' });
    const after = await convOf('sid_reply_001');
    expect((after.chat.messages as { r: string; t: string; by?: string }[]).at(-1)).toMatchObject({ r: 's', t: 'Hello Rae, this is Sam.', by: 'cv_agent' });
    expect(after.conv).toMatchObject({ takeoverBy: 'cv_agent', assigneeId: 'cv_agent', staffTurns: 1 });
    expect(await prisma.crmInteraction.count({ where: { contactId: conv.contactId!, summary: { startsWith: 'Staff replied' } } })).toBe(1);
    const poll = (sid: string, since = 0, key = AGENT.publicKey) => pollRoute.GET(new NextRequest(`http://x/api/site-agent/${key}/chat?sid=${sid}&since=${since}`), { params: Promise.resolve({ key }) });
    const mine = await (await poll('sid_reply_001')).json();
    expect(mine.staff).toHaveLength(1); expect(mine.staff[0].t).toBe('Hello Rae, this is Sam.');
    expect((await poll('sid_reply_001')).headers.get('cache-control')).toBe('no-store');
    expect((await (await poll('sid_reply_001', Date.now() + 10)).json()).staff).toEqual([]);
    expect((await (await poll('sid_someone_else')).json()).staff).toEqual([]);
    expect(chat.externalId).toBe('sid_reply_001');
  });
  it('rules on who may reply, and a manager can override', async () => {
    const { conv } = await convOf('sid_reply_001');
    await expect(staffReply(viewer(), conv.id, 'x')).rejects.toThrow(/read-only/);
    await expect(staffReply(agent2(), conv.id, 'x')).rejects.toThrow(/Someone else|not found/i);
    await expect(staffReply(agent(), conv.id, '   ')).rejects.toThrow(/Write a message/);
    await staffReply(mgr(), conv.id, 'Manager here');
  });
  it('a Telegram reply is sent through the bot, and a failed send saves nothing', async () => {
    await say('555000111', 'Hi I am Teo teo@cv.test', TG, 'telegram');
    const { conv, chat } = await convOf('555000111', TG);
    tgOk = false;
    await expect(staffReply(owner(), conv.id, 'hello on telegram')).rejects.toThrow(/did not accept/);
    expect((await prisma.customAgentChat.findUniqueOrThrow({ where: { id: chat.id } })).messages).not.toContainEqual(expect.objectContaining({ r: 's' }));
    tgOk = true;
    expect(await staffReply(owner(), conv.id, 'hello on telegram')).toEqual({ delivered: 'sent' });
    expect(sendMessage).toHaveBeenLastCalledWith(expect.any(String), '555000111', 'hello on telegram');
  });
  it('simultaneous writes to one transcript never lose a message', async () => {
    await say('sid_race_0001', 'start');
    const { chat } = await convOf('sid_race_0001');
    await Promise.all(Array.from({ length: 6 }, (_, i) => appendMessages(chat.id, [{ r: 's', t: `m${i}`, at: Date.now() + i }])));
    const m = (await prisma.customAgentChat.findUniqueOrThrow({ where: { id: chat.id } })).messages as { t: string }[];
    expect(m.filter((x) => /^m\d$/.test(x.t))).toHaveLength(6);
  });
});

describe('resolve, reopen, assign, visibility', () => {
  it('resolving then a new visitor message reopens it; reopen works by hand', async () => {
    await say('sid_res_00001', 'Hi I am Resa resa@cv.test');
    const { conv } = await convOf('sid_res_00001');
    await resolveConversation(agent(), conv.id);
    expect((await prisma.crmConversation.findUniqueOrThrow({ where: { id: conv.id } })).status).toBe('resolved');
    await expect(staffReply(agent(), conv.id, 'x')).rejects.toThrow(/Reopen/);
    await say('sid_res_00001', 'one more thing');
    expect((await prisma.crmConversation.findUniqueOrThrow({ where: { id: conv.id } })).status).toBe('open');
    await resolveConversation(agent(), conv.id); await reopenConversation(agent(), conv.id);
    expect((await prisma.crmConversation.findUniqueOrThrow({ where: { id: conv.id } })).status).toBe('open');
  });
  it('agents see their own and unassigned only; they cannot assign to others or outsiders', async () => {
    await say('sid_vis_00001', 'Hi I am Vee vee@cv.test');
    const { conv } = await convOf('sid_vis_00001');
    await assignConversation(mgr(), conv.id, 'cv_agent2');
    expect((await listConversations(agent(), { q: 'vee' })).total).toBe(0);
    expect((await listConversations(agent2(), { q: 'vee' })).total).toBe(1);
    expect((await listConversations(mgr(), { q: 'vee' })).total).toBe(1);
    await expect(getConversation(agent(), conv.id)).rejects.toThrow(/not found/i);
    await expect(assignConversation(agent2(), conv.id, 'cv_mgr')).rejects.toThrow(/yourself/);
    await expect(assignConversation(mgr(), conv.id, 'nobody_here')).rejects.toThrow(/not in this organization/);
  });
  it('another organization sees none of it', async () => {
    const other = await prisma.organization.create({ data: { name: 'x', slug: 'cv-other', kind: 'business' } });
    try { expect((await listConversations({ orgId: other.id, userId: 'cv_owner', role: 'owner' }, {})).total).toBe(0); await expect(getConversation({ orgId: other.id, userId: 'cv_owner', role: 'owner' }, (await convOf('sid_vis_00001')).conv.id)).rejects.toThrow(/not found/i); }
    finally { await prisma.organization.delete({ where: { id: other.id } }); }
  });
  it('filters by search, channel and date', async () => {
    expect((await listConversations(owner(), { q: 'teo', channel: 'telegram' })).total).toBe(1);
    expect((await listConversations(owner(), { q: 'teo', channel: 'web' })).total).toBe(0);
    expect((await listConversations(owner(), { from: '2999-01-01' })).total).toBe(0);
    expect((await listConversations(owner(), { from: '2020-01-01' })).total).toBeGreaterThan(5);
  });
});

describe('summary, import, activity', () => {
  it('summarises from the data when AI is not available, and flags it stale after new messages', async () => {
    const { conv } = await convOf('sid_anon_0001');
    const s = await summariseConversation(agent(), conv.id);
    expect(s.source).toBe('rules'); expect(s.summary).toMatch(/zed@cv\.test/);
    expect((await getConversation(agent(), conv.id)).summaryStale).toBe(false);
    await say('sid_anon_0001', 'one more question');
    expect((await getConversation(owner(), conv.id)).summaryStale).toBe(true);
  });
  it('imports existing chats once, linking those with contact details', async () => {
    await prisma.crmConversation.deleteMany({ where: { orgId: ORG } });
    await expect(importExistingChats(agent())).rejects.toThrow(/managers/);
    const first = await importExistingChats(mgr());
    expect(first.imported).toBeGreaterThan(5); expect(first.linked).toBeGreaterThan(3);
    const again = await importExistingChats(mgr());
    expect(again.imported).toBe(0);
    expect(await prisma.crmContact.count({ where: { orgId: ORG, emailNorm: 'zed@cv.test' } })).toBe(1);
  });
  it('activity numbers match the rows', async () => {
    const act2 = await receptionistActivity(owner(), 30);
    const total = await prisma.crmConversation.count({ where: { orgId: ORG } });
    expect(act2.conversations).toBe(total);
    expect(act2.series).toHaveLength(30);
    expect(act2.series.reduce((s, d) => s + d.count, 0)).toBe(total);
    expect(act2.withContactDetails).toBe(await prisma.crmConversation.count({ where: { orgId: ORG, contactId: { not: null } } }));
  });
});
