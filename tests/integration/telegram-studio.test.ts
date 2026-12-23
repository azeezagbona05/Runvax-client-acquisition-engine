/**
 * Telegram Bot Studio on a REAL disposable MySQL (Telegram's API and the agent engine are replaced by fakes):
 * connection and verification, one-workspace-per-bot, role limits, organization isolation, secret never returned,
 * webhook secret / dedupe / payload checks, ordered processing, retries, blocked users, and the old per-agent connection.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_tg_a_owner' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireUser: vi.fn(),
}));
const tg = vi.hoisted(() => ({
  bots: {} as Record<string, { id: number; username: string }>, // token -> bot
  hooks: {} as Record<string, string>,                           // token -> webhook url
  sent: [] as Array<{ chat: string; text: string }>,
  sendResult: [] as Array<{ ok: boolean; error_code?: number; description?: string; parameters?: { retry_after?: number } }>,
  setFails: false,
}));
vi.mock('@/lib/agents/telegram', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/telegram')>()),
  getMeFull: vi.fn(async (t: string) => (tg.bots[t] ? { ok: true, result: { id: tg.bots[t].id, is_bot: true, username: tg.bots[t].username, first_name: 'Bot ' + tg.bots[t].username } } : { ok: false, error_code: 401, description: 'Unauthorized' })),
  getWebhookInfo: vi.fn(async (t: string) => ({ ok: true, result: { url: tg.hooks[t] ?? '', pending_update_count: 0 } })),
  setWebhookKeep: vi.fn(async (t: string, url: string) => { if (tg.setFails) return { ok: false, error_code: 400, description: 'bad webhook' }; tg.hooks[t] = url; return { ok: true, result: true }; }),
  deleteWebhookKeep: vi.fn(async (t: string) => { delete tg.hooks[t]; return { ok: true, result: true }; }),
  sendMessageFull: vi.fn(async (_t: string, chat: string, text: string) => { const r = tg.sendResult.shift() ?? { ok: true }; if (r.ok) tg.sent.push({ chat: String(chat), text }); return r; }),
}));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));
const engine = vi.hoisted(() => ({ calls: [] as Array<{ agentId: string; chat: string; text: string }> }));
vi.mock('@/lib/agents/chat', () => ({ handleChatMessage: vi.fn(async (a: { id: string }, _c: string, chat: string, text: string) => { engine.calls.push({ agentId: a.id, chat, text }); return { reply: `AI:${text}`, lead: false }; }) }));

import { prisma } from '@/lib/prisma';
import { GET as listGet, POST as connectPost } from '@/app/api/client-acquisition/telegram/bots/route';
import { POST as verifyPost } from '@/app/api/client-acquisition/telegram/bots/verify/route';
import { GET as oneGet, PATCH as onePatch, DELETE as oneDelete } from '@/app/api/client-acquisition/telegram/bots/[id]/route';
import { POST as activatePost } from '@/app/api/client-acquisition/telegram/bots/[id]/activate/route';
import { POST as webhook } from '@/app/api/integrations/telegram/webhook/[botId]/route';
import { sweep } from '@/lib/telegram/inbox';
import { openToken } from '@/lib/telegram/bots';

const U = { aOwner: 'u_tg_a_owner', aAdmin: 'u_tg_a_admin', aManager: 'u_tg_a_manager', aAgent: 'u_tg_a_agent', bOwner: 'u_tg_b_owner' };
const T1 = '111111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', T2 = '222222222:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BAD = '333333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
let orgA = '', orgB = '', agentA = '', agentB = '', agentDraftA = '';
const J = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (body?: unknown, method = 'POST') => new NextRequest('http://localhost/api/x', { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const as = (u: string | null) => { authed.userId = u; };
const P = (id: string) => ({ params: Promise.resolve({ id }) });
type H = (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>;

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'tgs-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) { await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.telegramBot.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } }); }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'tgs-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_tg_' } } });
}
const mkAgent = (orgId: string, userId: string, name: string, status: string, kind = 'assistant') => prisma.customAgent.create({ data: { userId, orgId, kind, name, status, publicKey: 'rva_' + Math.random().toString(36).slice(2).padEnd(20, 'x').slice(0, 20), config: {} } }).then((a) => a.id);

beforeAll(async () => {
  process.env.TELEGRAM_WEBHOOK_BASE = 'https://app.example.test';
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@tg.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, members: Array<[string, string]>) => { const o = await prisma.organization.create({ data: { name: slug, slug: `tgs-${slug}`, kind: 'business' } }); for (const [u, r] of members) await prisma.membership.create({ data: { orgId: o.id, userId: u, role: r } }); return o.id; };
  orgA = await mk('a', [[U.aOwner, 'owner'], [U.aAdmin, 'admin'], [U.aManager, 'manager'], [U.aAgent, 'agent']]); orgB = await mk('b', [[U.bOwner, 'owner']]);
  agentA = await mkAgent(orgA, U.aOwner, 'Receptionist A', 'active'); agentDraftA = await mkAgent(orgA, U.aOwner, 'Draft A', 'draft'); agentB = await mkAgent(orgB, U.bOwner, 'Receptionist B', 'active');
});
afterAll(wipe);
beforeEach(() => { tg.bots = { [T1]: { id: 111111111, username: 'alpha_bot' }, [T2]: { id: 222222222, username: 'beta_bot' } }; tg.hooks = {}; tg.sent = []; tg.sendResult = []; tg.setFails = false; engine.calls = []; as(U.aOwner); });

const connect = async (token = T1, extra: Record<string, unknown> = {}) => (connectPost as unknown as (r: NextRequest) => Promise<Response>)(req({ token, name: 'Front desk', ...extra }));
const hookReq = (botId: string, secret: string | null, update: unknown) => (webhook as unknown as H)(new NextRequest('http://localhost/hook', { method: 'POST', body: JSON.stringify(update), headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) } }), { params: Promise.resolve({ id: botId }) } as never);
const hook = (botId: string, secret: string | null, update: unknown) => (webhook as unknown as (r: NextRequest, c: { params: Promise<{ botId: string }> }) => Promise<Response>)(new NextRequest('http://localhost/hook', { method: 'POST', body: JSON.stringify(update), headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) } }), { params: Promise.resolve({ botId }) });
const msg = (updateId: number, text: string | undefined, chat = 5001, extra: Record<string, unknown> = {}) => ({ update_id: updateId, message: { message_id: updateId, date: 1, chat: { id: chat, type: 'private' }, from: { id: chat, is_bot: false, first_name: 'Ada', username: 'ada' }, ...(text !== undefined ? { text } : {}), ...extra } });
async function secretOf(botId: string) { const hooks = Object.entries(tg.hooks).find(([, u]) => u.endsWith(botId)); expect(hooks).toBeTruthy(); const b = await prisma.telegramBot.findUniqueOrThrow({ where: { id: botId } }); const { open } = await import('@/lib/integrations/crypto'); return open<string>(b.webhookSecret)!; }

describe('connecting a bot', () => {
  it('verifies with Telegram, saves it as pending, and never returns the token', async () => {
    const v = await J(await (verifyPost as unknown as (r: NextRequest) => Promise<Response>)(req({ token: T1 })));
    expect(v).toMatchObject({ username: 'alpha_bot', telegramBotId: '111111111', legacy: { inUse: false } });
    const r = await connect(); expect(r.status).toBe(201); const body = await J(r);
    expect(body.bot).toMatchObject({ status: 'pending', webhookStatus: 'none', username: 'alpha_bot' });
    expect(JSON.stringify(body)).not.toContain(T1.split(':')[1]);
    const row = await prisma.telegramBot.findUniqueOrThrow({ where: { id: body.bot.id } }); expect(row.sealedToken).not.toContain(T1); expect(openToken(row)).toBe(T1);
    const list = JSON.stringify(await J(await (listGet as unknown as (r: NextRequest) => Promise<Response>)(req(undefined, 'GET')))); expect(list).not.toContain(T1.split(':')[1]); expect(list).not.toContain('sealedToken'); expect(list).not.toContain('webhookSecret');
  });
  it('rejects a bad shape, a token Telegram refuses, and a duplicate', async () => {
    expect((await connect('nonsense')).status).toBe(400);
    expect((await connect(BAD)).status).toBe(400);
    expect((await connect(T1)).status).toBe(409);
  });
  it('a bot belongs to one workspace at a time', async () => {
    as(U.bOwner); const r = await connect(T1); expect(r.status).toBe(409); expect((await J(r)).error).toMatch(/another workspace/);
  });
  it('only admins and owners can connect; managers can look; agents cannot', async () => {
    as(U.aManager); expect((await connect(T2)).status).toBe(403);
    expect((await (listGet as unknown as (r: NextRequest) => Promise<Response>)(req(undefined, 'GET'))).status).toBe(200);
    as(U.aAgent); expect((await (listGet as unknown as (r: NextRequest) => Promise<Response>)(req(undefined, 'GET'))).status).toBe(403);
    as(null); expect((await connect(T2)).status).toBe(401);
    as(U.aAdmin); expect((await connect(T2)).status).toBe(201);
  });
  it('can only assign this organization’s chat agents', async () => {
    const id = (await prisma.telegramBot.findFirstOrThrow({ where: { orgId: orgA, username: 'alpha_bot' } })).id;
    expect((await (onePatch as unknown as H)(req({ assignedAgentId: agentB }, 'PATCH'), P(id))).status).toBe(400);
    const visibility = await mkAgent(orgA, U.aOwner, 'Writer', 'active', 'visibility');
    expect((await (onePatch as unknown as H)(req({ assignedAgentId: visibility }, 'PATCH'), P(id))).status).toBe(400);
    expect((await (onePatch as unknown as H)(req({ assignedAgentId: agentA }, 'PATCH'), P(id))).status).toBe(200);
  });
  it('organization B cannot see, change or disconnect organization A’s bot', async () => {
    const id = (await prisma.telegramBot.findFirstOrThrow({ where: { orgId: orgA, username: 'alpha_bot' } })).id; as(U.bOwner);
    expect((await J(await (listGet as unknown as (r: NextRequest) => Promise<Response>)(req(undefined, 'GET')))).bots).toEqual([]);
    expect((await (oneGet as unknown as H)(req(undefined, 'GET'), P(id))).status).toBe(404);
    expect((await (onePatch as unknown as H)(req({ name: 'x' }, 'PATCH'), P(id))).status).toBe(404);
    expect((await (oneDelete as unknown as H)(req(undefined, 'DELETE'), P(id))).status).toBe(404);
    expect((await (activatePost as unknown as H)(req({}), P(id))).status).toBe(404);
  });
});

describe('activation and the webhook', () => {
  let botId = '', secret = '';
  it('will not activate without an active agent, then registers and verifies the webhook', async () => {
    botId = (await prisma.telegramBot.findFirstOrThrow({ where: { orgId: orgA, username: 'alpha_bot' } })).id;
    await (onePatch as unknown as H)(req({ assignedAgentId: agentDraftA }, 'PATCH'), P(botId));
    expect((await (activatePost as unknown as H)(req({}), P(botId))).status).toBe(400);
    await (onePatch as unknown as H)(req({ assignedAgentId: agentA }, 'PATCH'), P(botId));
    tg.setFails = true; expect((await (activatePost as unknown as H)(req({}), P(botId))).status).toBe(502);
    expect((await prisma.telegramBot.findUniqueOrThrow({ where: { id: botId } })).status).toBe('error');
    tg.setFails = false; const ok = await J(await (activatePost as unknown as H)(req({}), P(botId)));
    expect(ok.bot).toMatchObject({ status: 'active', webhookStatus: 'set' }); expect(tg.hooks[T1]).toBe(`https://app.example.test/api/integrations/telegram/webhook/${botId}`);
    secret = await secretOf(botId); expect(secret.length).toBeGreaterThan(20);
  });
  it('refuses a missing or wrong secret, an unknown bot, and a bad payload — and stores nothing', async () => {
    expect((await hook(botId, null, msg(1, 'hi'))).status).toBe(401);
    expect((await hook(botId, 'wrong-secret', msg(1, 'hi'))).status).toBe(401);
    expect((await hook('doesnotexist12345', secret, msg(1, 'hi'))).status).toBe(404);
    expect((await hook(botId, secret, { nonsense: true })).status).toBe(400);
    expect(await prisma.telegramUpdate.count({ where: { botId } })).toBe(0);
    const other = (await prisma.telegramBot.findFirstOrThrow({ where: { orgId: orgA, username: 'beta_bot' } })).id;
    expect((await hook(other, secret, msg(1, 'hi'))).status).toBe(404); // not active, and its own secret differs
  });
  it('answers through the assigned agent, saves the contact, and acknowledges with 200', async () => {
    expect((await hook(botId, secret, msg(10, 'what are your hours?'))).status).toBe(200);
    expect(engine.calls).toEqual([{ agentId: agentA, chat: `tg:${botId}:5001`, text: 'what are your hours?' }]);
    expect(tg.sent).toEqual([{ chat: '5001', text: 'AI:what are your hours?' }]);
    expect(await prisma.telegramContact.findUniqueOrThrow({ where: { botId_telegramUserId: { botId, telegramUserId: '5001' } } })).toMatchObject({ username: 'ada', orgId: orgA });
    const u = await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId, updateId: '10' } } }); expect(u.status).toBe('done');
  });
  it('a retried delivery (same update_id) never answers twice', async () => {
    await hook(botId, secret, msg(10, 'what are your hours?')); await hook(botId, secret, msg(10, 'what are your hours?'));
    expect(engine.calls).toHaveLength(0); expect(tg.sent).toHaveLength(0); expect(await prisma.telegramUpdate.count({ where: { botId, updateId: '10' } })).toBe(1);
  });
  it('handles /start, /stop, non-text and group messages without the agent', async () => {
    await hook(botId, secret, msg(11, '/start')); await hook(botId, secret, msg(12, '/stop')); await hook(botId, secret, msg(13, undefined, 5001, { photo: [{}] }));
    await hook(botId, secret, { update_id: 14, message: { message_id: 1, chat: { id: -100, type: 'group' }, from: { id: 5001, is_bot: false }, text: 'hello group' } });
    expect(engine.calls).toHaveLength(0); expect(tg.sent).toHaveLength(3);
    expect(tg.sent[2].text).toMatch(/text messages/);
    expect((await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId, updateId: '14' } } })).status).toBe('skipped');
  });
  it('a failed send is retried by the sweep with the SAME reply, and the agent is asked only once', async () => {
    tg.sendResult.push({ ok: false, error_code: 502, description: 'Bad Gateway' });
    await hook(botId, secret, msg(20, 'price?')); expect(tg.sent).toHaveLength(0);
    const row = await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId, updateId: '20' } } }); expect(row).toMatchObject({ status: 'failed', attempts: 1, reply: 'AI:price?' });
    await prisma.telegramUpdate.update({ where: { id: row.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await sweep(); expect(tg.sent).toEqual([{ chat: '5001', text: 'AI:price?' }]); expect(engine.calls).toHaveLength(1);
    expect((await prisma.telegramUpdate.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('done');
  });
  it('a rate limit from Telegram waits for retry_after; a blocked user is permanent and flagged, not retried', async () => {
    tg.sendResult.push({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 120 } });
    await hook(botId, secret, msg(30, 'a', 5002)); const r = await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId, updateId: '30' } } });
    expect(r.status).toBe('failed'); expect(r.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 100_000);
    tg.sendResult.push({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' });
    await hook(botId, secret, msg(31, 'b', 5003)); expect((await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId, updateId: '31' } } })).status).toBe('skipped');
    expect((await prisma.telegramContact.findUniqueOrThrow({ where: { botId_telegramUserId: { botId, telegramUserId: '5003' } } })).isBlocked).toBe(true);
  });
  it('stops after the attempt limit and records it; messages in one chat keep their order', async () => {
    await prisma.telegramUpdate.deleteMany({ where: { botId } }); // only this message may be retried below
    for (let i = 0; i < 5; i++) tg.sendResult.push({ ok: false, error_code: 500, description: 'boom' });
    await hook(botId, secret, msg(40, 'first', 5004));
    for (let i = 0; i < 6; i++) { await prisma.telegramUpdate.updateMany({ where: { botId, status: 'failed' }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }); await sweep(); }
    expect(await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId, updateId: '40' } } })).toMatchObject({ status: 'failed', attempts: 5 });
    expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'telegram.delivery_failed' } })).toBeGreaterThan(0);
    // ordering: an earlier waiting message is answered before a later one in the same chat
    engine.calls = []; tg.sent = [];
    await prisma.telegramUpdate.create({ data: { botId, updateId: '50', chatId: '5005', payload: { kind: 'text', chatId: '5005', userId: '5005', text: 'one', from: {} }, receivedAt: new Date(Date.now() - 5000) } });
    await hook(botId, secret, msg(51, 'two', 5005));
    expect(engine.calls.map((c) => c.text)).toEqual(['one', 'two']);
  });
  it('a disconnected bot stops receiving, loses its token and secret, and can be connected again', async () => {
    expect((await (oneDelete as unknown as H)(req(undefined, 'DELETE'), P(botId))).status).toBe(200);
    const row = await prisma.telegramBot.findUniqueOrThrow({ where: { id: botId } });
    expect(row).toMatchObject({ status: 'disconnected', sealedToken: null, webhookSecret: null, telegramBotId: null }); expect(tg.hooks[T1]).toBeUndefined();
    expect((await hook(botId, secret, msg(60, 'hi'))).status).toBe(404);
    expect((await connect(T1)).status).toBe(201);
    const log = JSON.stringify(await prisma.orgAuditLog.findMany({ where: { orgId: orgA } })); expect(log).not.toContain(T1.split(':')[1]); expect(log).not.toContain(secret);
  });
});

describe('the existing per-agent Telegram connection', () => {
  it('is not taken over silently: activation needs an explicit confirmation, then switches the old connection off', async () => {
    const legacy = await prisma.customAgent.create({ data: { userId: U.aOwner, orgId: orgA, kind: 'assistant', name: 'Old agent', status: 'active', publicKey: 'rva_legacylegacylegacyle', config: { channels: { web: true, telegram: true, telegramBot: 'beta_bot' } } } });
    tg.hooks[T2] = 'https://app.example.test/api/agent-channel/telegram/rva_legacylegacylegacyle';
    await prisma.telegramBot.deleteMany({ where: { orgId: orgA, username: 'beta_bot' } });
    const v = await J(await (verifyPost as unknown as (r: NextRequest) => Promise<Response>)(req({ token: T2 }))); expect(v.legacy).toMatchObject({ inUse: true, agentName: 'Old agent' });
    await connect(T2);
    const bot = await prisma.telegramBot.findFirstOrThrow({ where: { orgId: orgA, username: 'beta_bot', deletedAt: null } });
    await (onePatch as unknown as H)(req({ assignedAgentId: agentA }, 'PATCH'), P(bot.id));
    const refused = await (activatePost as unknown as H)(req({}), P(bot.id)); expect(refused.status).toBe(409); expect((await J(refused)).code).toBe('LEGACY_IN_USE');
    expect(tg.hooks[T2]).toContain('/api/agent-channel/'); // untouched
    expect((await (activatePost as unknown as H)(req({ takeOverLegacy: true }), P(bot.id))).status).toBe(200);
    expect(tg.hooks[T2]).toContain('/api/integrations/telegram/webhook/');
    expect(((await prisma.customAgent.findUniqueOrThrow({ where: { id: legacy.id } })).config as { channels: { telegram: boolean } }).channels.telegram).toBe(false);
  });
  it('a webhook set by something else is never overwritten', async () => {
    const other = (await prisma.telegramBot.findFirstOrThrow({ where: { orgId: orgA, username: 'alpha_bot', deletedAt: null } })).id;
    await (onePatch as unknown as H)(req({ assignedAgentId: agentA }, 'PATCH'), P(other)); tg.hooks[T1] = 'https://someone-else.example/hook';
    const r = await (activatePost as unknown as H)(req({}), P(other)); expect(r.status).toBe(409); expect(tg.hooks[T1]).toBe('https://someone-else.example/hook');
  });
});
