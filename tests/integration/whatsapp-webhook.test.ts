/**
 * WhatsApp Bot Studio, Phase 2: the shared webhook and message pipeline on a REAL disposable MySQL, with a fake Meta (Graph) and a fake agent engine:
 * verification and signatures, store-before-work, duplicates, organization isolation (one webhook, many tenants), the 24-hour window, retries and
 * permanent failures, ordering, crash recovery, delivery reports in any order, and that no token or customer secret ends up in a row, an error or the audit log.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

const engine = vi.hoisted(() => ({ calls: [] as Array<{ agentId: string; channel: string; ext: string; text: string }> }));
vi.mock('@/lib/agents/chat', () => ({ handleChatMessage: vi.fn(async (a: { id: string }, channel: string, ext: string, text: string) => { engine.calls.push({ agentId: a.id, channel, ext, text }); return { reply: `AI:${text}`, lead: false }; }) }));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import { GET, POST } from '@/app/api/integrations/whatsapp/webhook/route';
import { GET as sweepGet } from '@/app/api/cron/whatsapp-sweep/route';
import { setGraphTransport, type GraphRequest } from '@/lib/whatsapp/graph';
import { sealToken } from '@/lib/whatsapp/connections';
import { scrubOld, sweep, MAX_ATTEMPTS } from '@/lib/whatsapp/inbox';

const SECRET = 'wa_app_secret_0123456789abcdef', VERIFY = 'verify_me_123';
const ENV = { META_APP_ID: '4242', META_APP_SECRET: SECRET, META_GRAPH_VERSION: 'v99.0', META_EMBEDDED_SIGNUP_CONFIG_ID: '1', META_WEBHOOK_VERIFY_TOKEN: VERIFY };
const U = { a: 'u_ww_a', b: 'u_ww_b' };
const TOKEN_A = 'EAAtokenAAAAAAAAAAAAAAAAAAAAAAAA', TOKEN_B = 'EAAtokenBBBBBBBBBBBBBBBBBBBBBBBB';
const CUSTOMER = '2348012345678', CUSTOMER2 = '2348099999999';
let orgA = '', orgB = '', agentA = '', agentB = '';
let phoneA = '', phoneB = ''; let depA = '';
const WABA_A = '1100001', WABA_B = '1200001', PNID_A = '1100009', PNID_B = '1200009';
let uid = 0;

const graph = { sent: [] as Array<{ path: string; token?: string; to: string; text: string }>, results: [] as Array<{ status: number; json: unknown }> };
const okSend = () => ({ status: 200, json: { messages: [{ id: `wamid.OUT${++uid}` }] } });
const metaErr = (status: number, code: number, message = 'err') => ({ status, json: { error: { message, code } } });

const sign = (raw: string, secret = SECRET) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
const wrap = (waba: string, value: unknown, field = 'messages') => ({ object: 'whatsapp_business_account', entry: [{ id: waba, changes: [{ field, value }] }] });
const textMsg = (text: string, o: { from?: string; id?: string; ts?: number; type?: string; extra?: Record<string, unknown> } = {}) => ({ from: o.from ?? CUSTOMER, id: o.id ?? `wamid.IN${++uid}`, timestamp: String(Math.floor((o.ts ?? Date.now()) / 1000)), type: o.type ?? 'text', ...(o.type && o.type !== 'text' ? {} : { text: { body: text } }), ...(o.extra ?? {}) });
const inbound = (waba: string, pnid: string, msgs: unknown[], name = 'Ada') => wrap(waba, { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550100', phone_number_id: pnid }, contacts: [{ wa_id: CUSTOMER, profile: { name } }], messages: msgs });
const statusEv = (waba: string, pnid: string, id: string, status: string, ts = Date.now(), errors?: unknown[]) => wrap(waba, { metadata: { phone_number_id: pnid }, statuses: [{ id, status, timestamp: String(Math.floor(ts / 1000)), recipient_id: CUSTOMER, ...(errors ? { errors } : {}) }] });
const post = (body: unknown, opts: { sig?: string | null; raw?: string } = {}) => { const raw = opts.raw ?? JSON.stringify(body); const h: Record<string, string> = { 'content-type': 'application/json' }; if (opts.sig !== null) h['x-hub-signature-256'] = opts.sig ?? sign(raw); return POST(new NextRequest('http://localhost/hook', { method: 'POST', body: raw, headers: h })); };
const get = (q: Record<string, string>) => GET(new NextRequest('http://localhost/hook?' + new URLSearchParams(q).toString()));
const events = (pnid = PNID_A) => prisma.whatsAppEvent.findMany({ where: { phoneNumberId: pnid }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] });

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'wwh-' } }, select: { id: true } })).map((o) => o.id);
  await prisma.whatsAppEvent.deleteMany({ where: { phoneNumberId: { in: [PNID_A, PNID_B, 'waba:9999999'] } } });
  if (orgs.length) {
    await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); for (const t of ['whatsAppMessage', 'whatsAppContact', 'whatsAppDeployment', 'whatsAppPhoneNumber', 'whatsAppConnection'] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { orgId: { in: orgs } } });
    await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.membership.deleteMany({ where: { orgId: { in: orgs } } });
  }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'wwh-' } } }); await prisma.user.deleteMany({ where: { id: { in: Object.values(U) } } });
}
async function fixture(slug: string, user: string, waba: string, pnid: string, token: string) {
  const org = await prisma.organization.create({ data: { name: slug, slug: `wwh-${slug}`, kind: 'business' } }); await prisma.membership.create({ data: { orgId: org.id, userId: user, role: 'owner', status: 'active' } });
  const agent = await prisma.customAgent.create({ data: { userId: user, orgId: org.id, kind: 'assistant', name: `Agent ${slug}`, status: 'active', publicKey: 'rva_' + Math.random().toString(36).slice(2) + Date.now(), config: {} } });
  const conn = await prisma.whatsAppConnection.create({ data: { orgId: org.id, wabaId: waba, liveKey: waba, wabaName: `WABA ${slug}`, sealedToken: sealToken(token), status: 'connected' } });
  const phone = await prisma.whatsAppPhoneNumber.create({ data: { orgId: org.id, connectionId: conn.id, phoneNumberId: pnid, liveKey: pnid, displayPhone: '+1 555 0100' } });
  const dep = await prisma.whatsAppDeployment.create({ data: { orgId: org.id, phoneRowId: phone.id, agentId: agent.id, name: 'Front desk', status: 'active', activeKey: phone.id } });
  return { org: org.id, agent: agent.id, phone: phone.id, dep: dep.id, conn: conn.id };
}

let saved: Record<string, string | undefined> = {};
beforeAll(async () => {
  for (const k of Object.keys(ENV)) saved[k] = process.env[k]; Object.assign(process.env, ENV);
  await wipe(); for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@ww.test`, name: id, emailVerified: new Date() } });
  const a = await fixture('a', U.a, WABA_A, PNID_A, TOKEN_A); const b = await fixture('b', U.b, WABA_B, PNID_B, TOKEN_B);
  ({ org: orgA, agent: agentA, phone: phoneA, dep: depA } = a); ({ org: orgB, agent: agentB, phone: phoneB } = b);
});
afterAll(async () => { setGraphTransport(null); await wipe(); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
beforeEach(async () => {
  Object.assign(process.env, ENV); engine.calls = []; graph.sent = []; graph.results = [];
  setGraphTransport(async (req: GraphRequest) => {
    const m = /^(\d+)\/messages$/.exec(req.path);
    if (m) { const r = graph.results.shift() ?? okSend(); if (r.status < 400) graph.sent.push({ path: req.path, token: req.token, to: String((req.body as { to: string }).to), text: String(((req.body as { text: { body: string } }).text).body) }); return r; }
    return metaErr(404, 100, 'unexpected call ' + req.path);
  });
  await prisma.whatsAppEvent.deleteMany({ where: { phoneNumberId: { in: [PNID_A, PNID_B, 'waba:9999999'] } } });
  for (const t of ['whatsAppMessage', 'whatsAppContact'] as const) await (prisma[t] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { orgId: { in: [orgA, orgB] } } });
  await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: [orgA, orgB] } } }); await prisma.customAgent.updateMany({ where: { id: { in: [agentA, agentB] } }, data: { status: 'active' } });
  await prisma.whatsAppConnection.updateMany({ where: { orgId: { in: [orgA, orgB] } }, data: { status: 'connected', lastWebhookAt: null, lastErrorCode: null } });
  await prisma.whatsAppDeployment.updateMany({ where: { orgId: { in: [orgA, orgB] } }, data: { status: 'active', lastErrorCode: null, lastErrorAt: null, lastMessageAt: null, deletedAt: null } });
  await prisma.organization.updateMany({ where: { id: { in: [orgA, orgB] } }, data: { status: 'active' } });
});

describe('verification (GET)', () => {
  it('echoes the challenge only for the right token', async () => {
    const ok = await get({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY, 'hub.challenge': 'abc123' }); expect(ok.status).toBe(200); expect(await ok.text()).toBe('abc123');
    expect((await get({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'abc123' })).status).toBe(403);
    expect((await get({ 'hub.mode': 'unsubscribe', 'hub.verify_token': VERIFY, 'hub.challenge': 'abc123' })).status).toBe(403);
    expect((await get({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY })).status).toBe(403);
    expect((await get({})).status).toBe(403);
  });
  it('answers nothing when no verify token is configured', async () => {
    delete process.env.META_WEBHOOK_VERIFY_TOKEN; expect((await get({ 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': 'x' })).status).toBe(403);
  });
});

describe('signature and body checks (POST)', () => {
  const body = () => inbound(WABA_A, PNID_A, [textMsg('hi')]);
  it('refuses a missing, malformed or wrong signature and stores nothing', async () => {
    expect((await post(body(), { sig: null })).status).toBe(403); expect((await post(body(), { sig: 'sha256=deadbeef' })).status).toBe(403);
    expect((await post(body(), { sig: sign(JSON.stringify(body()), 'another-secret') })).status).toBe(403); expect((await post(body(), { sig: 'md5=abc' })).status).toBe(403);
    expect(await events()).toHaveLength(0); expect(engine.calls).toHaveLength(0);
  });
  it('a body changed after signing is refused', async () => { const raw = JSON.stringify(body()); const r = await post(null, { raw: raw.replace('hi', 'hacked'), sig: sign(raw) }); expect(r.status).toBe(403); expect(await events()).toHaveLength(0); });
  it('says it is not configured rather than accepting unsigned data', async () => { delete process.env.META_APP_SECRET; expect((await post(body())).status).toBe(503); expect(await events()).toHaveLength(0); });
  it('refuses invalid JSON, other notification types and oversized bodies', async () => {
    expect((await post(null, { raw: '{nope', sig: sign('{nope') })).status).toBe(400);
    expect((await post({ object: 'page', entry: [] })).status).toBe(400);
    const big = JSON.stringify({ object: 'whatsapp_business_account', pad: 'x'.repeat(2.1 * 1024 * 1024) }); expect((await post(null, { raw: big, sig: sign(big) })).status).toBe(413);
  });
  it('answers 500 (so Meta retries) when the event could not be stored, and stores nothing', async () => {
    const spy = vi.spyOn(prisma.whatsAppEvent, 'create').mockRejectedValue(new Error('db down'));
    expect((await post(body())).status).toBe(500); spy.mockRestore(); expect(await events()).toHaveLength(0); expect(engine.calls).toHaveLength(0);
  });
});

describe('an inbound message', () => {
  it('is stored, answered by the number’s agent and sent from that number with that organization’s token', async () => {
    const wamid = 'wamid.HELLO'; const r = await post(inbound(WABA_A, PNID_A, [textMsg('Hello there', { id: wamid })])); expect(r.status).toBe(200);
    expect(engine.calls).toEqual([{ agentId: agentA, channel: 'whatsapp', ext: `wa:${phoneA}:${CUSTOMER}`, text: 'Hello there' }]);
    expect(graph.sent).toEqual([{ path: `${PNID_A}/messages`, token: TOKEN_A, to: CUSTOMER, text: 'AI:Hello there' }]);
    const [e] = await events(); expect(e).toMatchObject({ eventKey: `m:${wamid}`, kind: 'message', status: 'done', attempts: 1, waId: CUSTOMER, reply: 'AI:Hello there', lastError: null });
    const msgs = await prisma.whatsAppMessage.findMany({ where: { phoneRowId: phoneA }, orderBy: { createdAt: 'asc' } });
    expect(msgs.map((m) => `${m.direction}:${m.status}`).sort()).toEqual(['in:received', 'out:queued']);
    expect(await prisma.whatsAppContact.findUniqueOrThrow({ where: { phoneRowId_waId: { phoneRowId: phoneA, waId: CUSTOMER } } })).toMatchObject({ orgId: orgA, profileName: 'Ada' });
    expect((await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: (await prisma.whatsAppPhoneNumber.findUniqueOrThrow({ where: { id: phoneA } })).connectionId } })).lastWebhookAt).toBeTruthy();
    expect((await prisma.whatsAppDeployment.findUniqueOrThrow({ where: { id: depA } })).lastMessageAt).toBeTruthy();
  });
  it('a repeated delivery of the same message is answered once', async () => {
    const body = inbound(WABA_A, PNID_A, [textMsg('Once only', { id: 'wamid.DUP' })]);
    expect((await post(body)).status).toBe(200); expect((await post(body)).status).toBe(200); expect((await post(body)).status).toBe(200);
    expect(engine.calls).toHaveLength(1); expect(graph.sent).toHaveLength(1); expect(await events()).toHaveLength(1);
  });
  it('concurrent deliveries of the same message are answered once', async () => {
    const body = inbound(WABA_A, PNID_A, [textMsg('Race', { id: 'wamid.RACE' })]);
    await Promise.all([post(body), post(body), post(body), post(body)]); expect(engine.calls).toHaveLength(1); expect(graph.sent).toHaveLength(1);
  });
  it('several messages in one delivery are answered in order', async () => {
    await post(inbound(WABA_A, PNID_A, [textMsg('one', { id: 'wamid.O1' }), textMsg('two', { id: 'wamid.O2' }), textMsg('three', { id: 'wamid.O3' })]));
    expect(engine.calls.map((c) => c.text)).toEqual(['one', 'two', 'three']); expect(graph.sent.map((s) => s.text)).toEqual(['AI:one', 'AI:two', 'AI:three']);
  });
  it('an earlier message that failed holds back the later one until it is retried', async () => {
    graph.results.push(metaErr(500, 1, 'Meta down'));
    await post(inbound(WABA_A, PNID_A, [textMsg('first', { id: 'wamid.F1' })])); expect((await events())[0]).toMatchObject({ status: 'failed', attempts: 1 }); expect(graph.sent).toHaveLength(0);
    await post(inbound(WABA_A, PNID_A, [textMsg('second', { id: 'wamid.F2' })]));
    expect((await events()).map((e) => e.status)).toEqual(['failed', 'new']); expect(graph.sent).toHaveLength(0); expect(engine.calls.map((c) => c.text)).toEqual(['first']);
    await prisma.whatsAppEvent.updateMany({ where: { phoneNumberId: PNID_A }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await sweep(); expect(graph.sent.map((s) => s.text)).toEqual(['AI:first', 'AI:second']); expect(engine.calls.map((c) => c.text)).toEqual(['first', 'second']); // the agent was not asked again for the first
  });
  it('different customers are independent', async () => {
    graph.results.push(metaErr(500, 1, 'Meta down'));
    await post(inbound(WABA_A, PNID_A, [textMsg('slow customer', { id: 'wamid.C1' })]));
    await post(inbound(WABA_A, PNID_A, [textMsg('other customer', { id: 'wamid.C2', from: CUSTOMER2 })]));
    expect(graph.sent.map((s) => `${s.to}:${s.text}`)).toEqual([`${CUSTOMER2}:AI:other customer`]);
  });
  it('media is declined politely without asking the agent; reactions get no reply', async () => {
    await post(inbound(WABA_A, PNID_A, [textMsg('', { id: 'wamid.IMG', type: 'image', extra: { image: { id: 'm1' } } }), textMsg('', { id: 'wamid.RX', type: 'reaction', extra: { reaction: { emoji: '👍' } } })]));
    expect(engine.calls).toHaveLength(0); expect(graph.sent).toEqual([{ path: `${PNID_A}/messages`, token: TOKEN_A, to: CUSTOMER, text: 'I can only read text messages for now. Please type your message.' }]);
    expect((await events()).map((e) => `${e.eventKey}:${e.status}`)).toEqual(['m:wamid.IMG:done', 'm:wamid.RX:skipped']);
  });
  it('a quick-reply button counts as the customer’s text', async () => {
    await post(inbound(WABA_A, PNID_A, [textMsg('', { id: 'wamid.BTN', type: 'button', extra: { button: { text: 'Yes please', payload: 'p' } } })])); expect(engine.calls.map((c) => c.text)).toEqual(['Yes please']);
  });
  it('ignores any organization claimed in the body', async () => {
    const b = inbound(WABA_A, PNID_A, [textMsg('hi', { id: 'wamid.CLAIM' })]) as Record<string, unknown>; b.orgId = orgB; b.org_id = orgB; await post(b); expect(engine.calls.map((c) => c.agentId)).toEqual([agentA]);
  });
});

describe('organization isolation on the shared webhook', () => {
  it('a message for one organization’s number reaches only that organization’s agent and token', async () => {
    await post(inbound(WABA_B, PNID_B, [textMsg('for B', { id: 'wamid.B1' })])); await post(inbound(WABA_A, PNID_A, [textMsg('for A', { id: 'wamid.A1' })]));
    expect(engine.calls).toEqual([{ agentId: agentB, channel: 'whatsapp', ext: `wa:${phoneB}:${CUSTOMER}`, text: 'for B' }, { agentId: agentA, channel: 'whatsapp', ext: `wa:${phoneA}:${CUSTOMER}`, text: 'for A' }]);
    expect(graph.sent.map((s) => [s.path, s.token])).toEqual([[`${PNID_B}/messages`, TOKEN_B], [`${PNID_A}/messages`, TOKEN_A]]);
    expect(await prisma.whatsAppContact.count({ where: { orgId: orgA } })).toBe(1); expect(await prisma.whatsAppContact.count({ where: { orgId: orgB } })).toBe(1);
  });
  it('an event whose account does not own the number is not answered (a payload cannot borrow another account’s number)', async () => {
    await post(inbound(WABA_B, PNID_A, [textMsg('borrowed', { id: 'wamid.BORROW' })]));
    expect(engine.calls).toHaveLength(0); expect(graph.sent).toHaveLength(0); expect((await events())[0]).toMatchObject({ status: 'skipped', lastError: 'account does not match the number' });
  });
  it('an unknown number is recorded and skipped, never guessed', async () => {
    await post(inbound('5500005', '5500009', [textMsg('who?', { id: 'wamid.UNK' })])); expect(engine.calls).toHaveLength(0);
    expect((await prisma.whatsAppEvent.findFirstOrThrow({ where: { phoneNumberId: '5500009' } }))).toMatchObject({ status: 'skipped', lastError: 'unknown number' }); await prisma.whatsAppEvent.deleteMany({ where: { phoneNumberId: '5500009' } });
  });
  it('delivery reports apply only to the number they belong to', async () => {
    await post(statusEv(WABA_B, PNID_B, 'wamid.SAME', 'delivered')); await post(statusEv(WABA_A, PNID_A, 'wamid.SAME', 'read'));
    expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { phoneRowId_providerMessageId: { phoneRowId: phoneB, providerMessageId: 'wamid.SAME' } } })).status).toBe('delivered');
    expect((await prisma.whatsAppMessage.findUniqueOrThrow({ where: { phoneRowId_providerMessageId: { phoneRowId: phoneA, providerMessageId: 'wamid.SAME' } } })).status).toBe('read');
  });
});

describe('when nobody should answer', () => {
  const sendOne = (id: string) => post(inbound(WABA_A, PNID_A, [textMsg('hello', { id })]));
  it('a paused deployment, a draft agent, a disconnected or unhealthy connection, a closed workspace', async () => {
    await prisma.whatsAppDeployment.update({ where: { id: depA }, data: { status: 'paused', activeKey: null } }); await sendOne('wamid.S1'); expect((await events())[0].lastError).toBe('no active deployment');
    await prisma.whatsAppDeployment.update({ where: { id: depA }, data: { status: 'active', activeKey: phoneA } });
    await prisma.customAgent.update({ where: { id: agentA }, data: { status: 'draft' } }); await sendOne('wamid.S2'); expect((await events())[1].lastError).toBe('no active agent assigned');
    expect((await prisma.whatsAppDeployment.findUniqueOrThrow({ where: { id: depA } })).lastErrorCode).toBe('no_active_agent');
    await prisma.customAgent.update({ where: { id: agentA }, data: { status: 'active' } });
    await prisma.whatsAppConnection.updateMany({ where: { orgId: orgA }, data: { status: 'reauth_required' } }); await sendOne('wamid.S3'); expect((await events())[2].lastError).toBe('connection needs attention');
    await prisma.whatsAppConnection.updateMany({ where: { orgId: orgA }, data: { status: 'connected' } });
    await prisma.organization.update({ where: { id: orgA }, data: { status: 'suspended' } }); await sendOne('wamid.S4'); expect((await events())[3].lastError).toBe('workspace not active');
    expect(engine.calls).toHaveLength(0); expect(graph.sent).toHaveLength(0); expect((await events()).every((e) => e.status === 'skipped')).toBe(true);
  });
  it('recovers on its own once an agent is available', async () => {
    await prisma.customAgent.update({ where: { id: agentA }, data: { status: 'draft' } }); await sendOne('wamid.R1'); await prisma.customAgent.update({ where: { id: agentA }, data: { status: 'active' } });
    await sendOne('wamid.R2'); expect(graph.sent).toHaveLength(1); expect((await prisma.whatsAppDeployment.findUniqueOrThrow({ where: { id: depA } })).lastErrorCode).toBeNull();
  });
});

describe('the 24-hour window', () => {
  it('a customer message older than 24 hours cannot be answered with free-form text, and Meta is not asked', async () => {
    await post(inbound(WABA_A, PNID_A, [textMsg('old', { id: 'wamid.OLD', ts: Date.now() - 25 * 3600_000 })]));
    expect(graph.sent).toHaveLength(0); expect((await events())[0]).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS }); expect((await events())[0].lastError).toContain('window_closed');
    expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'whatsapp.delivery_failed' } })).toBe(1);
  });
  it('a retry that happens after the window closed does not send', async () => {
    graph.results.push(metaErr(500, 1)); await post(inbound(WABA_A, PNID_A, [textMsg('late', { id: 'wamid.LATE' })]));
    await prisma.whatsAppContact.updateMany({ where: { phoneRowId: phoneA }, data: { lastInboundAt: new Date(Date.now() - 26 * 3600_000) } });
    await prisma.whatsAppEvent.updateMany({ where: { phoneNumberId: PNID_A }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }); await sweep();
    expect(graph.sent).toHaveLength(0); expect((await events())[0].lastError).toContain('window_closed'); expect(engine.calls).toHaveLength(1);
  });
  it('Meta’s own window error is permanent, not retried', async () => {
    graph.results.push(metaErr(400, 131047, 'Re-engagement message')); await post(inbound(WABA_A, PNID_A, [textMsg('x', { id: 'wamid.W1' })]));
    expect((await events())[0]).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS }); expect((await events())[0].lastError).toContain('window_closed');
  });
});

describe('failures and retries', () => {
  it('a Meta outage is retried later, sending the stored reply without asking the agent again', async () => {
    graph.results.push(metaErr(503, 2, 'temporary')); await post(inbound(WABA_A, PNID_A, [textMsg('retry me', { id: 'wamid.T1' })]));
    const e1 = (await events())[0]; expect(e1).toMatchObject({ status: 'failed', attempts: 1, reply: 'AI:retry me' }); expect(e1.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect((await sweep()).processed).toBe(0); // not due yet
    await prisma.whatsAppEvent.updateMany({ where: { phoneNumberId: PNID_A }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    expect((await sweep()).processed).toBe(1); expect(graph.sent.map((s) => s.text)).toEqual(['AI:retry me']); expect(engine.calls).toHaveLength(1); expect((await events())[0]).toMatchObject({ status: 'done', attempts: 2, lastError: null });
  });
  it('rate limits are retried; permanent errors are not', async () => {
    graph.results.push(metaErr(400, 130429, 'throughput')); await post(inbound(WABA_A, PNID_A, [textMsg('a', { id: 'wamid.P1' })])); expect((await events())[0]).toMatchObject({ status: 'failed', attempts: 1 });
    graph.results.push(metaErr(400, 131030, 'Recipient not in allowed list')); await post(inbound(WABA_A, PNID_A, [textMsg('b', { id: 'wamid.P2', from: CUSTOMER2 })]));
    expect((await events())[1]).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS }); expect((await events())[1].lastError).toContain('number_not_allowed');
  });
  it('gives up after the last attempt and says so on the deployment and in the activity log', async () => {
    for (let i = 0; i < MAX_ATTEMPTS; i++) { graph.results.push(metaErr(500, 1, 'down')); await prisma.whatsAppEvent.updateMany({ where: { phoneNumberId: PNID_A }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }); if (i === 0) await post(inbound(WABA_A, PNID_A, [textMsg('doomed', { id: 'wamid.D1' })])); else await sweep(); }
    expect((await events())[0]).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS }); expect((await sweep()).processed).toBe(0);
    expect((await prisma.whatsAppDeployment.findUniqueOrThrow({ where: { id: depA } })).lastErrorCode).toBe('meta_1'); expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'whatsapp.delivery_failed' } })).toBe(1);
  });
  it('a rejected token flags the connection for re-authorization and stops answering', async () => {
    graph.results.push(metaErr(400, 190, `Invalid OAuth access token ${TOKEN_A}`)); await post(inbound(WABA_A, PNID_A, [textMsg('hi', { id: 'wamid.K1' })]));
    const c = await prisma.whatsAppConnection.findFirstOrThrow({ where: { orgId: orgA } }); expect(c).toMatchObject({ status: 'reauth_required', lastErrorCode: 'token_invalid' });
    expect((await events())[0]).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS }); expect(JSON.stringify(await events())).not.toContain(TOKEN_A);
    await post(inbound(WABA_A, PNID_A, [textMsg('again', { id: 'wamid.K2' })])); expect(engine.calls).toHaveLength(1); // not answered while it needs attention
  });
  it('a permission error flags the connection as needing action', async () => {
    graph.results.push(metaErr(403, 200, 'permission')); await post(inbound(WABA_A, PNID_A, [textMsg('hi', { id: 'wamid.K3' })]));
    expect((await prisma.whatsAppConnection.findFirstOrThrow({ where: { orgId: orgA } })).status).toBe('requires_action');
  });
  it('an event left "processing" by a crashed worker is picked up after its lock expires', async () => {
    const [stored] = (await (async () => { await prisma.whatsAppEvent.create({ data: { phoneNumberId: PNID_A, eventKey: 'm:wamid.CRASH', kind: 'message', waId: CUSTOMER, status: 'processing', attempts: 1, lockedAt: new Date(Date.now() - 10 * 60_000), payload: { kind: 'text', wamid: 'wamid.CRASH', waId: CUSTOMER, text: 'survivor', ts: Date.now(), wabaId: WABA_A, mtype: 'text' } } }); return events(); })());
    expect((await sweep()).processed).toBe(1); expect(graph.sent.map((s) => s.text)).toEqual(['AI:survivor']); expect((await prisma.whatsAppEvent.findUniqueOrThrow({ where: { id: stored.id } })).status).toBe('done');
  });
  it('a fresh lock is respected (no double work)', async () => {
    await prisma.whatsAppEvent.create({ data: { phoneNumberId: PNID_A, eventKey: 'm:wamid.LOCKED', kind: 'message', waId: CUSTOMER, status: 'processing', attempts: 1, lockedAt: new Date(), payload: { kind: 'text', wamid: 'wamid.LOCKED', waId: CUSTOMER, text: 'busy', ts: Date.now(), wabaId: WABA_A, mtype: 'text' } } });
    expect((await sweep()).processed).toBe(0); expect(engine.calls).toHaveLength(0);
  });
});

describe('delivery reports', () => {
  const rows = (id: string) => prisma.whatsAppMessage.findUniqueOrThrow({ where: { phoneRowId_providerMessageId: { phoneRowId: phoneA, providerMessageId: id } } });
  const t0 = 1_800_000_000_000;
  it('follow a message from sent to read', async () => {
    await post(inbound(WABA_A, PNID_A, [textMsg('hi', { id: 'wamid.M1' })])); const out = (await prisma.whatsAppMessage.findFirstOrThrow({ where: { phoneRowId: phoneA, direction: 'out' } })).providerMessageId;
    await post(statusEv(WABA_A, PNID_A, out, 'sent', t0)); await post(statusEv(WABA_A, PNID_A, out, 'delivered', t0 + 1000)); await post(statusEv(WABA_A, PNID_A, out, 'read', t0 + 2000));
    expect(await rows(out)).toMatchObject({ status: 'read', sentAt: new Date(t0), deliveredAt: new Date(t0 + 1000), readAt: new Date(t0 + 2000) });
  });
  it('reports arriving out of order never move a message backwards', async () => {
    await post(statusEv(WABA_A, PNID_A, 'wamid.OOO', 'read', t0 + 2000)); await post(statusEv(WABA_A, PNID_A, 'wamid.OOO', 'sent', t0)); await post(statusEv(WABA_A, PNID_A, 'wamid.OOO', 'delivered', t0 + 1000));
    expect(await rows('wamid.OOO')).toMatchObject({ status: 'read', sentAt: new Date(t0), deliveredAt: new Date(t0 + 1000), readAt: new Date(t0 + 2000), direction: 'out' });
  });
  it('a report that arrives before our own send is recorded is not lost or downgraded', async () => {
    await post(statusEv(WABA_A, PNID_A, 'wamid.EARLY', 'delivered', t0)); expect((await rows('wamid.EARLY')).status).toBe('delivered');
    graph.results.push({ status: 200, json: { messages: [{ id: 'wamid.EARLY' }] } }); await post(inbound(WABA_A, PNID_A, [textMsg('hey', { id: 'wamid.E1' })]));
    expect(await rows('wamid.EARLY')).toMatchObject({ status: 'delivered', type: 'text' }); expect(await prisma.whatsAppMessage.count({ where: { phoneRowId: phoneA, providerMessageId: 'wamid.EARLY' } })).toBe(1);
  });
  it('a failure is recorded with Meta’s reason, but cannot overturn a delivered message', async () => {
    await post(statusEv(WABA_A, PNID_A, 'wamid.FAIL', 'sent', t0)); await post(statusEv(WABA_A, PNID_A, 'wamid.FAIL', 'failed', t0 + 1000, [{ code: 131026, title: 'Message undeliverable' }]));
    expect(await rows('wamid.FAIL')).toMatchObject({ status: 'failed', errorCode: '131026', errorTitle: 'Message undeliverable', failedAt: new Date(t0 + 1000) });
    await post(statusEv(WABA_A, PNID_A, 'wamid.OK', 'delivered', t0)); await post(statusEv(WABA_A, PNID_A, 'wamid.OK', 'failed', t0 + 1000, [{ code: 1, title: 'late' }])); expect((await rows('wamid.OK')).status).toBe('delivered');
  });
  it('a repeated report is dropped, and an unknown kind of report is recorded but not applied', async () => {
    await post(statusEv(WABA_A, PNID_A, 'wamid.R', 'sent', t0)); await post(statusEv(WABA_A, PNID_A, 'wamid.R', 'sent', t0)); expect(await events()).toHaveLength(1);
    await post(statusEv(WABA_A, PNID_A, 'wamid.R', 'deleted', t0)); expect((await events()).map((e) => e.status)).toEqual(['done', 'skipped']);
  });
});

describe('other Meta notifications', () => {
  it('account and other template notifications are kept as skipped events, never dropped', async () => {
    const r = await post(wrap(WABA_A, { event: 'x', message_template_name: 'promo' }, 'message_template_quality_update')); expect(r.status).toBe(200);
    const e = await prisma.whatsAppEvent.findFirstOrThrow({ where: { phoneNumberId: `waba:${WABA_A}` } }); expect(e).toMatchObject({ kind: 'template', status: 'skipped', lastError: 'not handled in this version' }); await prisma.whatsAppEvent.deleteMany({ where: { phoneNumberId: `waba:${WABA_A}` } });
  });
  it('a template status update for a template we do not hold is recorded as skipped (a sync brings new templates)', async () => {
    const r = await post(wrap(WABA_A, { event: 'APPROVED', message_template_name: 'promo', message_template_language: 'en' }, 'message_template_status_update')); expect(r.status).toBe(200);
    const e = await prisma.whatsAppEvent.findFirstOrThrow({ where: { phoneNumberId: `waba:${WABA_A}` } }); expect(e).toMatchObject({ kind: 'template', status: 'skipped', lastError: 'no matching template or account' }); await prisma.whatsAppEvent.deleteMany({ where: { phoneNumberId: `waba:${WABA_A}` } });
  });
});

describe('secrets, retention and the sweep route', () => {
  it('no token or app secret reaches an event, a message row or the audit log', async () => {
    graph.results.push(metaErr(500, 1, `boom ${TOKEN_A} access_token=${TOKEN_A} client_secret=${SECRET}`)); await post(inbound(WABA_A, PNID_A, [textMsg('hi', { id: 'wamid.SEC' })]));
    const dump = JSON.stringify([await events(), await prisma.whatsAppMessage.findMany({ where: { orgId: orgA } }), await prisma.orgAuditLog.findMany({ where: { orgId: orgA } }), await prisma.whatsAppConnection.findMany({ where: { orgId: orgA }, select: { lastErrorCode: true } })]);
    expect(dump).not.toContain(TOKEN_A); expect(dump).not.toContain(SECRET); expect((await events())[0].lastError).toContain('Meta 1');
  });
  it('old finished events keep their row but lose the customer’s text', async () => {
    await post(inbound(WABA_A, PNID_A, [textMsg('private words', { id: 'wamid.OLDEV' })]));
    await prisma.whatsAppEvent.updateMany({ where: { phoneNumberId: PNID_A }, data: { receivedAt: new Date(Date.now() - 31 * 86_400_000) } });
    expect(await scrubOld()).toBe(1); const e = (await events())[0]; expect(JSON.stringify(e)).not.toContain('private words'); expect(e.status).toBe('done'); expect(e.reply).toBe('');
  });
  it('the sweep route needs the cron secret', async () => {
    const secret = process.env.CRON_SECRET; process.env.CRON_SECRET = 'cron-secret-xyz';
    expect((await sweepGet(new NextRequest('http://localhost/api/cron/whatsapp-sweep'))).status).toBe(401);
    const ok = await sweepGet(new NextRequest('http://localhost/api/cron/whatsapp-sweep', { headers: { authorization: 'Bearer cron-secret-xyz' } })); expect(ok.status).toBe(200); expect(await ok.json()).toMatchObject({ processed: expect.any(Number) });
    if (secret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = secret;
  });
});
