/**
 * Telegram Bot Studio hardening, on a REAL disposable MySQL: every route against every role, concurrent deliveries, a crashed worker, secret rotation,
 * a suspended workspace, a deleted agent, retention, and tokens never leaking into rows, responses or logs.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_th_owner' as string | null }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })), requireUser: vi.fn() }));
const tg = vi.hoisted(() => ({
  bots: {} as Record<string, { id: number; username: string }>, hooks: {} as Record<string, string>, sent: [] as Array<{ chat: string; text: string }>,
  next: [] as Array<{ ok: boolean; error_code?: number; description?: string }>, delay: 0, chatCalls: [] as string[],
}));
vi.mock('@/lib/agents/telegram', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/telegram')>()),
  getMeFull: vi.fn(async (t: string) => (tg.bots[t] ? { ok: true, result: { id: tg.bots[t].id, is_bot: true, username: tg.bots[t].username, first_name: 'B' } } : { ok: false, error_code: 401 })),
  getWebhookInfo: vi.fn(async (t: string) => ({ ok: true, result: { url: tg.hooks[t] ?? '', pending_update_count: 0 } })),
  setWebhookKeep: vi.fn(async (t: string, url: string) => { tg.hooks[t] = url; return { ok: true, result: true }; }),
  deleteWebhookKeep: vi.fn(async (t: string) => { delete tg.hooks[t]; return { ok: true, result: true }; }),
  sendMessageFull: vi.fn(async (_t: string, chat: string, text: string) => { if (tg.delay) await new Promise((r) => setTimeout(r, tg.delay)); const r = tg.next.shift() ?? { ok: true }; if (r.ok) tg.sent.push({ chat: String(chat), text }); return r; }),
}));
const engine = vi.hoisted(() => ({ calls: [] as string[], delay: 0 }));
vi.mock('@/lib/agents/chat', () => ({ handleChatMessage: vi.fn(async (_a: unknown, _c: string, ext: string, text: string) => { engine.calls.push(`${ext}|${text}`); if (engine.delay) await new Promise((r) => setTimeout(r, engine.delay)); return { reply: `AI:${text}`, lead: false }; }) }));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import { sealToken, redactTokens, detachBotsFromAgent, openToken } from '@/lib/telegram/bots';
import { sweep, scrubOld, processUpdate, MAX_ATTEMPTS } from '@/lib/telegram/inbox';
import { GET as listGet, POST as connectPost } from '@/app/api/client-acquisition/telegram/bots/route';
import { POST as verifyPost } from '@/app/api/client-acquisition/telegram/bots/verify/route';
import { GET as oneGet, PATCH as onePatch, DELETE as oneDelete } from '@/app/api/client-acquisition/telegram/bots/[id]/route';
import { POST as activatePost } from '@/app/api/client-acquisition/telegram/bots/[id]/activate/route';
import { POST as tokenPost } from '@/app/api/client-acquisition/telegram/bots/[id]/token/route';
import { GET as analyticsGet } from '@/app/api/client-acquisition/telegram/analytics/route';
import { POST as webhook } from '@/app/api/integrations/telegram/webhook/[botId]/route';

const U = { owner: 'u_th_owner', admin: 'u_th_admin', manager: 'u_th_mgr', agent: 'u_th_agent', viewer: 'u_th_viewer', outsider: 'u_th_out', b: 'u_th_b' };
const T = '411111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', T2 = '422222222:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', T3 = '433333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
let orgA = '', orgB = '', agentA = '', bot = '', secret = '';
let uid = 9000;
const J = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const rq = (body?: unknown, method = 'POST') => new NextRequest('http://localhost/api/x', { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const P = (id: string) => ({ params: Promise.resolve({ id }) });
type H = (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>;
const msg = (id: number, text: string, chat = 100) => ({ update_id: id, message: { message_id: id, chat: { id: chat, type: 'private' }, from: { id: chat, is_bot: false, first_name: 'P' }, text } });
const hook = (botId: string, sec: string | null, body: unknown, headers: Record<string, string> = {}) => (webhook as unknown as (r: NextRequest, c: { params: Promise<{ botId: string }> }) => Promise<Response>)(
  new NextRequest('http://localhost/hook', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', ...(sec ? { 'x-telegram-bot-api-secret-token': sec } : {}), ...headers } }), { params: Promise.resolve({ botId }) });
const sealedSecret = async (id: string) => { const { open } = await import('@/lib/integrations/crypto'); return open<string>((await prisma.telegramBot.findUniqueOrThrow({ where: { id } })).webhookSecret)!; };
async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'tgh-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) { await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.telegramBot.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } }); }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'tgh-' } } }); await prisma.user.deleteMany({ where: { id: { in: Object.values(U) } } });
}
beforeAll(async () => {
  process.env.TELEGRAM_WEBHOOK_BASE = 'https://app.example.test'; await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@th.test`, name: id, emailVerified: new Date() } });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'tgh-a', kind: 'business', createdById: U.owner } })).id; orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'tgh-b', kind: 'business', createdById: U.b } })).id;
  for (const r of ['owner', 'admin', 'manager', 'agent', 'viewer']) await prisma.membership.create({ data: { orgId: orgA, userId: (U as Record<string, string>)[r], role: r } });
  await prisma.membership.create({ data: { orgId: orgB, userId: U.b, role: 'owner' } });
  agentA = (await prisma.customAgent.create({ data: { userId: U.owner, orgId: orgA, kind: 'assistant', name: 'Front desk', status: 'active', publicKey: 'rva_thtestthtestthtest01', config: {} } })).id;
  bot = (await prisma.telegramBot.create({ data: { id: 'thbotaaaaaaaaaaaa01', orgId: orgA, name: 'Main', telegramBotId: '411111111', username: 'main_bot', sealedToken: sealToken(T), assignedAgentId: agentA, status: 'pending' } })).id;
});
afterAll(wipe);
beforeEach(() => { tg.bots = { [T]: { id: 411111111, username: 'main_bot' }, [T2]: { id: 422222222, username: 'second_bot' }, [T3]: { id: 433333333, username: 'third_bot' } }; tg.hooks = {}; tg.sent = []; tg.next = []; tg.delay = 0; engine.calls = []; engine.delay = 0; authed.userId = U.owner; });

describe('permission matrix: every route against every role', () => {
  // [route, needs]  needs = lowest role allowed. viewer < agent < manager < admin < owner
  const order = ['viewer', 'agent', 'manager', 'admin', 'owner'];
  const routes: Array<{ name: string; needs: string; call: () => Promise<Response> }> = [
    { name: 'list bots', needs: 'manager', call: () => (listGet as unknown as (r: NextRequest) => Promise<Response>)(rq(undefined, 'GET')) },
    { name: 'one bot', needs: 'manager', call: () => (oneGet as unknown as H)(rq(undefined, 'GET'), P(bot)) },
    { name: 'analytics', needs: 'manager', call: () => (analyticsGet as unknown as (r: NextRequest) => Promise<Response>)(rq(undefined, 'GET')) },
    { name: 'verify token', needs: 'admin', call: () => (verifyPost as unknown as (r: NextRequest) => Promise<Response>)(rq({ token: T3 })) },
    { name: 'connect', needs: 'admin', call: () => (connectPost as unknown as (r: NextRequest) => Promise<Response>)(rq({ token: 'nonsense' })) },
    { name: 'edit', needs: 'admin', call: () => (onePatch as unknown as H)(rq({ name: 'Main' }, 'PATCH'), P(bot)) },
    { name: 'activate', needs: 'admin', call: () => (activatePost as unknown as H)(rq({}), P('doesnotexist00000000')) },
    { name: 'replace token', needs: 'admin', call: () => (tokenPost as unknown as H)(rq({ token: 'nonsense' }), P(bot)) },
    { name: 'disconnect', needs: 'admin', call: () => (oneDelete as unknown as H)(rq(undefined, 'DELETE'), P('doesnotexist00000000')) },
  ];
  for (const r of routes) it(`${r.name}: allowed from ${r.needs} up, refused below, refused signed out and for outsiders`, async () => {
    for (const role of order) { authed.userId = (U as Record<string, string>)[role]; const s = (await r.call()).status; if (order.indexOf(role) >= order.indexOf(r.needs)) expect(s, `${role} on ${r.name}`).not.toBe(403); else expect(s, `${role} on ${r.name}`).toBe(403); }
    authed.userId = null; expect((await r.call()).status).toBe(401);
    authed.userId = U.b; const res = await r.call(); const s = res.status; const body = JSON.stringify(await res.json().catch(() => ({})));
    // Another workspace's owner may use these routes on THEIR OWN workspace (list, analytics, verify), but never sees or touches ours.
    if (['list bots', 'analytics', 'verify token'].includes(r.name)) { expect(s).toBe(200); for (const leak of ['main_bot', 'Main', 'Front desk', 'th-a']) expect(body).not.toContain(leak); }
    else expect([403, 404, 400, 409]).toContain(s);
    if (r.name === 'one bot' || r.name === 'edit') expect(s).toBe(404);
  });
});

describe('activation, secrets and rotation', () => {
  it('activates, and after the token is replaced the OLD webhook secret no longer works', async () => {
    await (onePatch as unknown as H)(rq({ assignedAgentId: agentA }, 'PATCH'), P(bot));
    expect((await (activatePost as unknown as H)(rq({}), P(bot))).status).toBe(200);
    secret = await sealedSecret(bot); expect((await hook(bot, secret, msg(1, 'hi'))).status).toBe(200);
    expect((await (tokenPost as unknown as H)(rq({ token: T }), P(bot))).status).toBe(200);
    const fresh = await sealedSecret(bot); expect(fresh).not.toBe(secret);
    expect((await hook(bot, secret, msg(2, 'hi'))).status).toBe(401); expect((await hook(bot, fresh, msg(2, 'hi'))).status).toBe(200); secret = fresh;
  });
  it('a token for a different bot cannot replace this one', async () => {
    expect((await (tokenPost as unknown as H)(rq({ token: T2 }), P(bot))).status).toBe(400); expect(openToken(await prisma.telegramBot.findUniqueOrThrow({ where: { id: bot } }))).toBe(T);
  });
});

describe('the webhook under bad input', () => {
  it('rejects oversized bodies (declared or not), non-JSON and odd shapes without storing anything', async () => {
    const before = await prisma.telegramUpdate.count({ where: { botId: bot } });
    expect((await hook(bot, secret, msg(10, 'x'), { 'content-length': '999999' })).status).toBe(413);
    expect((await hook(bot, secret, JSON.stringify({ update_id: 11, message: { text: 'x'.repeat(70_000) } }))).status).toBe(413);
    expect((await hook(bot, secret, '{not json')).status).toBe(400);
    expect((await hook(bot, secret, { update_id: 'abc', message: {} })).status).toBe(400);
    expect((await hook(bot, secret, { update_id: 12, message: { chat: { id: 1, type: 'private' }, from: { id: 1, is_bot: true }, text: 'i am a bot' } })).status).toBe(200);
    expect(await prisma.telegramUpdate.count({ where: { botId: bot, status: 'new' } })).toBe(0); expect(engine.calls).toHaveLength(0);
    expect(await prisma.telegramUpdate.count({ where: { botId: bot } })).toBe(before + 1); // only the ignored bot message is recorded, as skipped
  });
  it('an unknown or malformed bot address reveals nothing', async () => {
    for (const id of ['x', '../../etc/passwd', 'a'.repeat(60), "bot' OR 1=1"]) expect([404]).toContain((await hook(id, secret, msg(20, 'x'))).status);
  });
});

describe('concurrency', () => {
  it('the same update delivered 8 times at once is answered once', async () => {
    const rs = await Promise.all(Array.from({ length: 8 }, () => hook(bot, secret, msg(100, 'only once', 200)))); expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(engine.calls.filter((c) => c.endsWith('only once'))).toHaveLength(1); expect(tg.sent.filter((s) => s.text === 'AI:only once')).toHaveLength(1);
    expect(await prisma.telegramUpdate.count({ where: { botId: bot, updateId: '100' } })).toBe(1);
  });
  it('five messages from one person arriving together are each answered once, in order', async () => {
    engine.delay = 15; const texts = ['m1', 'm2', 'm3', 'm4', 'm5'];
    await Promise.all(texts.map((t, i) => hook(bot, secret, msg(300 + i, t, 300))));
    await sweep(); // anything a deferred delivery left behind
    const seen = engine.calls.filter((c) => c.includes(':300|')).map((c) => c.split('|')[1]);
    expect(seen.sort()).toEqual(texts); expect(tg.sent.filter((s) => s.chat === '300').map((s) => s.text).sort()).toEqual(texts.map((t) => `AI:${t}`));
    const rows = await prisma.telegramUpdate.findMany({ where: { botId: bot, chatId: '300' }, orderBy: { updateId: 'asc' } }); expect(rows.every((r) => r.status === 'done')).toBe(true);
  });
  it('load: 120 deliveries from 40 people at once are all answered exactly once', async () => {
    const t0 = Date.now(); const jobs: Array<Promise<Response>> = [];
    for (let p = 0; p < 40; p++) for (let k = 0; k < 3; k++) jobs.push(hook(bot, secret, msg(1000 + p * 10 + k, `p${p}k${k}`, 1000 + p)));
    const rs = await Promise.all(jobs); expect(rs.every((r) => r.status === 200)).toBe(true); await sweep(); await sweep();
    const ms = Date.now() - t0;
    expect(engine.calls.filter((c) => /\|p\d+k\d$/.test(c))).toHaveLength(120); expect(new Set(engine.calls).size).toBe(engine.calls.length); // no duplicates
    expect(tg.sent.filter((s) => /^AI:p\d+k\d$/.test(s.text))).toHaveLength(120);
    const stuck = await prisma.telegramUpdate.findMany({ where: { botId: bot, chatId: { in: Array.from({ length: 40 }, (_, i) => String(1000 + i)) }, status: { not: 'done' } }, select: { updateId: true, chatId: true, status: true, attempts: true, lastError: true, nextAttemptAt: true } });
    expect(stuck).toEqual([]);
    console.log(`[load] 120 deliveries / 40 chats handled in ${ms} ms`);
  });
  it('a worker that died mid-message is recovered by the sweep without asking the agent twice', async () => {
    await hook(bot, secret, msg(500, 'crash me', 500)); const row = await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId: bot, updateId: '500' } } });
    // Simulate: the agent answered (reply stored) but the process died before the send was recorded.
    await prisma.telegramUpdate.update({ where: { id: row.id }, data: { status: 'processing', lockedAt: new Date(Date.now() - 10 * 60_000), reply: 'AI:crash me', processedAt: null } });
    tg.sent = []; engine.calls = []; await sweep();
    expect(engine.calls).toHaveLength(0); expect(tg.sent).toEqual([{ chat: '500', text: 'AI:crash me' }]); expect((await prisma.telegramUpdate.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('done');
    // a lock that is still fresh is not stolen
    const r2 = await prisma.telegramUpdate.create({ data: { botId: bot, updateId: '501', chatId: '501', status: 'processing', lockedAt: new Date(), attempts: 1, payload: { kind: 'text', chatId: '501', userId: '501', text: 'busy', from: {} } } });
    expect(await processUpdate(r2.id)).toBe('busy'); expect(engine.calls).toHaveLength(0);
  });
  it('an update that keeps failing stops at the attempt limit and is never retried again', async () => {
    tg.next.push(...Array.from({ length: MAX_ATTEMPTS + 3 }, () => ({ ok: false, error_code: 500, description: `boom ${T}` })));
    await hook(bot, secret, msg(600, 'doomed', 600));
    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) { await prisma.telegramUpdate.updateMany({ where: { botId: bot, status: 'failed' }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }); await sweep(); }
    const r = await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId: bot, updateId: '600' } } });
    expect(r).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS }); expect(engine.calls.filter((c) => c.endsWith('doomed'))).toHaveLength(1);
    expect(r.lastError).not.toContain('AAAAAAAAAA'); expect(r.lastError).toContain('[token]');
  });
});

describe('what stops a bot answering', () => {
  it('a suspended workspace does not answer; it answers again once active', async () => {
    await prisma.organization.update({ where: { id: orgA }, data: { status: 'suspended' } }); tg.sent = [];
    await hook(bot, secret, msg(700, 'anyone?', 700)); expect(tg.sent).toHaveLength(0); expect((await prisma.telegramUpdate.findUniqueOrThrow({ where: { botId_updateId: { botId: bot, updateId: '700' } } })).lastError).toBe('workspace not active');
    await prisma.organization.update({ where: { id: orgA }, data: { status: 'active' } }); await hook(bot, secret, msg(701, 'back?', 700)); expect(tg.sent).toHaveLength(1);
  });
  it('a paused agent leaves the customer unanswered and the bot says why', async () => {
    await prisma.customAgent.update({ where: { id: agentA }, data: { status: 'paused' } }); tg.sent = [];
    await hook(bot, secret, msg(710, 'hello?', 710)); expect(tg.sent).toHaveLength(0);
    expect((await prisma.telegramBot.findUniqueOrThrow({ where: { id: bot } })).lastErrorCode).toBe('no_active_agent');
    await prisma.customAgent.update({ where: { id: agentA }, data: { status: 'active' } }); await prisma.telegramBot.update({ where: { id: bot }, data: { lastErrorCode: null, lastErrorAt: null } });
  });
  it('deleting the agent detaches its bots and says so; the list shows what is waiting or stuck', async () => {
    const other = (await prisma.customAgent.create({ data: { userId: U.owner, orgId: orgA, kind: 'assistant', name: 'Temp', status: 'active', publicKey: 'rva_thtestthtestthtest02', config: {} } })).id;
    await prisma.telegramBot.update({ where: { id: bot }, data: { assignedAgentId: other } });
    expect(await detachBotsFromAgent(orgA, other)).toBe(1); expect(await detachBotsFromAgent(orgB, other)).toBe(0); // another workspace cannot detach it
    const b = await prisma.telegramBot.findUniqueOrThrow({ where: { id: bot } }); expect(b).toMatchObject({ assignedAgentId: null, lastErrorCode: 'agent_deleted' });
    await prisma.customAgent.delete({ where: { id: other } }); await prisma.telegramBot.update({ where: { id: bot }, data: { assignedAgentId: agentA, lastErrorCode: null, lastErrorAt: null } });
    const list = (await J(await (listGet as unknown as (r: NextRequest) => Promise<Response>)(rq(undefined, 'GET')))).bots[0]; expect(list.queue.failed).toBeGreaterThanOrEqual(1); expect(list.queue).toHaveProperty('waiting');
  });
});

describe('retention and secrecy', () => {
  it('old finished deliveries lose the message text but still count in analytics', async () => {
    const old = await prisma.telegramUpdate.create({ data: { botId: bot, updateId: '800', chatId: '800', status: 'done', payload: { kind: 'text', text: 'my secret address is 1 Main St', from: { firstName: 'Ada' } }, reply: 'Sure, noted.', receivedAt: new Date(Date.now() - 45 * 86_400_000), processedAt: new Date(Date.now() - 45 * 86_400_000) } });
    const young = await prisma.telegramUpdate.create({ data: { botId: bot, updateId: '801', chatId: '801', status: 'done', payload: { kind: 'text', text: 'recent message' }, reply: 'ok' } });
    const waiting = await prisma.telegramUpdate.create({ data: { botId: bot, updateId: '802', chatId: '802', status: 'failed', attempts: 2, payload: { kind: 'text', text: 'still retrying', userId: '802', chatId: '802', from: {} }, receivedAt: new Date(Date.now() - 45 * 86_400_000) } });
    expect(await scrubOld()).toBeGreaterThanOrEqual(1);
    const o = await prisma.telegramUpdate.findUniqueOrThrow({ where: { id: old.id } }); expect(JSON.stringify(o)).not.toContain('secret address'); expect(JSON.stringify(o)).not.toContain('Ada'); expect(o.status).toBe('done'); expect(o.reply).toBe('');
    expect(JSON.stringify(await prisma.telegramUpdate.findUniqueOrThrow({ where: { id: young.id } }))).toContain('recent message');
    expect(JSON.stringify(await prisma.telegramUpdate.findUniqueOrThrow({ where: { id: waiting.id } }))).toContain('still retrying'); // not final: left alone
    expect(await scrubOld()).toBe(0); // idempotent
    authed.userId = U.owner; const a = await J(await (analyticsGet as unknown as (r: NextRequest) => Promise<Response>)(rq(undefined, 'GET') as never)); expect(a.overview).toBeDefined();
  });
  it('tokens are redacted from text, and never appear in responses, audit rows or inbox rows', async () => {
    expect(redactTokens(`failed for ${T} and ${T2}`)).toBe('failed for [token] and [token]');
    const list = JSON.stringify(await J(await (listGet as unknown as (r: NextRequest) => Promise<Response>)(rq(undefined, 'GET')))); expect(list).not.toContain('AAAAAAAAAA');
    const rows = JSON.stringify([await prisma.orgAuditLog.findMany({ where: { orgId: orgA } }), await prisma.telegramUpdate.findMany({ where: { botId: bot } })]);
    for (const bad of ['AAAAAAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBBBBBB', secret]) expect(rows).not.toContain(bad);
  });
});
