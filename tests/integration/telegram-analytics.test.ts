/**
 * Telegram analytics on a REAL disposable MySQL, driven through the real pipeline (webhook inbox -> agent engine -> CRM) so every number is checked against
 * what actually happened: message and conversation counts, no double-counted leads, date and bot filters, organization scoping, and the activity events.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_ta_owner' as string | null }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })), requireUser: vi.fn() }));
const tg = vi.hoisted(() => ({ next: [] as Array<{ ok: boolean; error_code?: number }> }));
vi.mock('@/lib/agents/telegram', async (orig) => ({ ...(await orig<typeof import('@/lib/agents/telegram')>()), sendMessageFull: vi.fn(async () => tg.next.shift() ?? { ok: true }), sendMessage: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: false }) }));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import { sealToken } from '@/lib/telegram/bots';
import { parseUpdate, ingest, drainChat, MAX_ATTEMPTS } from '@/lib/telegram/inbox';
import { tgExternalId } from '@/lib/telegram/crm';
import { takeOver, releaseToAi } from '@/lib/crm/core/conversations';
import { GET as analyticsGet } from '@/app/api/client-acquisition/telegram/analytics/route';

const USERS = ['u_ta_owner', 'u_ta_mgr', 'u_ta_agent', 'u_ta_b'];
let orgA = '', orgB = '', agentA = '', botX = '', botY = '';
let uid = 5000;
const say = async (botId: string, chat: number, text: string, from: Record<string, unknown> = {}) => {
  const bot = await prisma.telegramBot.findUniqueOrThrow({ where: { id: botId } });
  const raw = { update_id: ++uid, message: { message_id: uid, chat: { id: chat, type: 'private' }, from: { id: chat, is_bot: false, first_name: `P${chat}`, ...from }, text } };
  await ingest(bot, parseUpdate(raw)!); await drainChat(botId, String(chat));
};
const get = async (qs = '', user: string | null = 'u_ta_owner', org?: string) => { authed.userId = user; const r = await analyticsGet(new NextRequest(`http://localhost/api/x?${qs}`, { headers: org ? { 'x-org-id': org } : {} })); return { status: r.status, body: await r.json() as any }; }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'tga-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) { await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.telegramBot.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } }); }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'tga-' } } }); await prisma.user.deleteMany({ where: { id: { in: USERS } } });
}
beforeAll(async () => {
  await wipe(); for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@ta.test`, name: id, emailVerified: new Date() } });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'tga-a', kind: 'business', createdById: 'u_ta_owner' } })).id; orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'tga-b', kind: 'business', createdById: 'u_ta_b' } })).id;
  for (const [u, r] of [['u_ta_owner', 'owner'], ['u_ta_mgr', 'manager'], ['u_ta_agent', 'agent']]) await prisma.membership.create({ data: { orgId: orgA, userId: u, role: r } });
  await prisma.membership.create({ data: { orgId: orgB, userId: 'u_ta_b', role: 'owner' } });
  agentA = (await prisma.customAgent.create({ data: { userId: 'u_ta_owner', orgId: orgA, kind: 'assistant', name: 'Front desk', status: 'active', publicKey: 'rva_tatesttatesttatest01', config: { business: { name: 'Clinic', about: 'A dental clinic.' }, skills: ['knowledge', 'leadCapture', 'handoff'], channels: { web: true, telegram: false, telegramBot: '' } } } })).id;
  const mk = (id: string, tgId: string, user: string) => prisma.telegramBot.create({ data: { id, orgId: orgA, name: user, telegramBotId: tgId, username: user, sealedToken: sealToken(`${tgId}:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`), assignedAgentId: agentA, status: 'active', webhookStatus: 'set' } }).then((b) => b.id);
  botX = await mk('tabotxxxxxxxxxxxx01', '911111111', 'bot_x'); botY = await mk('tabotyyyyyyyyyyyy01', '922222222', 'bot_y');
  await prisma.telegramBot.create({ data: { id: 'tabotbbbbbbbbbbbbb01', orgId: orgB, name: 'B', telegramBotId: '933333333', username: 'bot_b', sealedToken: sealToken('933333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'), status: 'active' } });
  // activity: bot X — 3 people; person 1 writes 4 times and leaves an email (one lead), person 2 asks for a human, person 3 once. Bot Y — 1 person.
  await say(botX, 1, 'hello'); await say(botX, 1, 'my email is p1@ta.test'); await say(botX, 1, 'thanks'); await say(botX, 1, 'bye');
  await say(botX, 2, 'I want to speak to a human'); await say(botX, 3, 'hi');
  await say(botY, 1, 'hello from y');
});
afterAll(wipe);

describe('the numbers match what happened', () => {
  it('counts messages, conversations, replies, users and leads exactly, with no double counting', async () => {
    const { status, body } = await get(); expect(status).toBe(200);
    expect(body.overview).toMatchObject({ botsConnected: 2, botsActive: 2, users: 4, newUsers: 4, returningUsers: 0, conversations: 4, inbound: 7, replies: 7, leads: 1, appointmentsRequested: 0, appointmentsConfirmed: 0 });
    expect(body.conversion).toMatchObject({ conversations: 4, leads: 1, qualified: 0, converted: 0, leadRate: 0.25 });
    expect(body.engagement.messagesPerConversation).toBe(1.75);
    expect(body.ai).toMatchObject({ handoffs: 1, failed: 0, repliesDelivered: 7 }); expect(body.ai.latencySeconds.samples).toBe(7);
    expect(body.daily.reduce((s: number, d: { inbound: number }) => s + d.inbound, 0)).toBe(7);
    expect(body.daily.reduce((s: number, d: { conversations: number }) => s + d.conversations, 0)).toBe(4);
  });
  it('filters by bot', async () => {
    const x = (await get(`botId=${botX}`)).body, y = (await get(`botId=${botY}`)).body;
    expect(x.overview).toMatchObject({ conversations: 3, inbound: 6, leads: 1, users: 3 }); expect(y.overview).toMatchObject({ conversations: 1, inbound: 1, leads: 0, users: 1 });
    expect(x.byBot).toHaveLength(1); expect((await get()).body.byBot.map((b: { inbound: number }) => b.inbound).sort()).toEqual([1, 6]);
  });
  it('filters by date: a range in the past is empty, and the whole range is bounded', async () => {
    expect((await get('from=2020-01-01&to=2020-01-31')).body.overview).toMatchObject({ conversations: 0, inbound: 0, leads: 0, newUsers: 0 });
    expect((await get('from=2020-01-01&to=2022-01-31')).status).toBe(400); expect((await get('from=2026-02-01&to=2026-01-01')).status).toBe(400); expect((await get('status=bogus')).status).toBe(400);
  });
  it('a person who wrote before the range and again inside it is returning, not new', async () => {
    await prisma.telegramContact.updateMany({ where: { botId: botX, telegramUserId: '3' }, data: { firstSeenAt: new Date(Date.now() - 40 * 86_400_000) } });
    const o = (await get('from=' + new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10))).body.overview; expect(o).toMatchObject({ newUsers: 3, returningUsers: 1 });
  });
  it('counts a failed delivery after all retries, and the median delivery time', async () => {
    tg.next.push(...Array.from({ length: MAX_ATTEMPTS }, () => ({ ok: false, error_code: 500 })));
    await say(botY, 9, 'will fail');
    for (let i = 0; i < MAX_ATTEMPTS; i++) { await prisma.telegramUpdate.updateMany({ where: { botId: botY, status: 'failed' }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }); const { sweep } = await import('@/lib/telegram/inbox'); await sweep(); }
    const b = (await get(`botId=${botY}`)).body; expect(b.ai.failed).toBe(1); expect(b.overview.inbound).toBe(2); expect(b.overview.replies).toBe(1);
  });
  it('reports the live queue: needs a person, awaiting staff reply', async () => {
    const conv = await prisma.crmConversation.findFirstOrThrow({ where: { orgId: orgA, handoffAt: { not: null } } });
    expect((await get()).body.engagement.needsPerson).toBe(1);
    await takeOver({ orgId: orgA, userId: 'u_ta_owner', role: 'owner' }, conv.id); await say(botX, 2, 'are you there?');
    const e = (await get()).body; expect(e.engagement.needsPerson).toBe(0); expect(e.engagement.awaitingStaff).toBe(1); expect(e.ai.humanHandled).toBe(1);
    await releaseToAi({ orgId: orgA, userId: 'u_ta_owner', role: 'owner' }, conv.id);
  });
  it('counts appointments from Telegram conversations only, by status', async () => {
    const conv = await prisma.crmConversation.findFirstOrThrow({ where: { orgId: orgA, leadId: { not: null } } });
    const contact = await prisma.crmContact.findFirstOrThrow({ where: { orgId: orgA } });
    const web = await prisma.customAgentChat.create({ data: { agentId: agentA, userId: 'u_ta_owner', channel: 'web', externalId: 'web1', messages: [], status: 'open' } });
    for (const [chatId, status] of [[conv.chatId, 'pending_confirmation'], [conv.chatId, 'confirmed'], [web.id, 'confirmed']] as const) await prisma.crmAppointment.create({ data: { orgId: orgA, contactId: contact.id, status, source: 'ai_receptionist', chatId, startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 90_000_000) } });
    expect((await get()).body.overview).toMatchObject({ appointmentsRequested: 1, appointmentsConfirmed: 1 });
  });
});

describe('access and isolation', () => {
  it('another organization sees none of it, and cannot filter by our bot or agent', async () => {
    const b = await get('', 'u_ta_b'); expect(b.body.overview).toMatchObject({ botsConnected: 1, conversations: 0, inbound: 0, leads: 0, users: 0 });
    expect((await get(`botId=${botX}`, 'u_ta_b')).status).toBe(404); expect((await get(`agentId=${agentA}`, 'u_ta_b')).status).toBe(404);
    expect(JSON.stringify(b.body)).not.toContain('bot_x');
  });
  it('managers can read; agents cannot; signed-out is refused', async () => {
    expect((await get('', 'u_ta_mgr')).status).toBe(200); expect((await get('', 'u_ta_agent')).status).toBe(403); expect((await get('', null)).status).toBe(401);
  });
  it('contains no tokens, secrets or message text', async () => {
    const s = JSON.stringify((await get()).body); for (const bad of ['AAAAAAAAAA', 'sealedToken', 'webhookSecret', 'speak to a human']) expect(s).not.toContain(bad);
  });
});

describe('activity events', () => {
  it('records new conversations, captured leads and takeover/release with the right actor, once each, and no secrets', async () => {
    const rows = await prisma.orgAuditLog.findMany({ where: { orgId: orgA, action: { startsWith: 'telegram.' } } });
    const by = (a: string) => rows.filter((r) => r.action === a);
    expect(by('telegram.conversation.started')).toHaveLength(5); expect(by('telegram.conversation.started').every((r) => r.actorType === 'agent' && r.actorLabel === 'Front desk')).toBe(true);
    expect(by('telegram.lead.captured')).toHaveLength(1); expect(by('telegram.lead.captured')[0].actorType).toBe('agent');
    expect(by('telegram.takeover')).toHaveLength(1); expect(by('telegram.takeover')[0]).toMatchObject({ actorType: 'user', actorId: 'u_ta_owner' }); expect(by('telegram.released')).toHaveLength(1);
    expect(by('telegram.delivery_failed')[0]).toMatchObject({ actorType: 'system', outcome: 'failure' });
    expect(JSON.stringify(rows)).not.toMatch(/AAAAAAAAAA|webhookSecret/);
    void tgExternalId;
  });
});
