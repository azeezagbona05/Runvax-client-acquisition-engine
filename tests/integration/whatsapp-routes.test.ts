/**
 * WhatsApp staff routes on a REAL disposable MySQL, with the local fake Meta: role matrix, organization isolation,
 * the server (not the browser) deciding the organization, no token in any response, and deployments.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

process.env.WHATSAPP_FAKE_META = '1';
process.env.META_APP_ID = '1234567890'; process.env.META_APP_SECRET = 'appsecret_dummy_value'; process.env.META_GRAPH_VERSION = 'v21.0'; process.env.META_EMBEDDED_SIGNUP_CONFIG_ID = '999000111';

const authed = vi.hoisted(() => ({ userId: 'u_wr_a_owner' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireUser: vi.fn(),
}));
vi.mock('@/lib/rateLimiter', () => ({ rateLimit: () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import { GET as listGet } from '@/app/api/client-acquisition/whatsapp/connections/route';
import { GET as oneGet, DELETE as oneDelete } from '@/app/api/client-acquisition/whatsapp/connections/[id]/route';
import { POST as syncPost } from '@/app/api/client-acquisition/whatsapp/connections/[id]/sync/route';
import { POST as startPost } from '@/app/api/client-acquisition/whatsapp/signup/start/route';
import { POST as completePost } from '@/app/api/client-acquisition/whatsapp/signup/complete/route';
import { GET as depGet, POST as depPost } from '@/app/api/client-acquisition/whatsapp/deployments/route';
import { GET as tplGet } from '@/app/api/client-acquisition/whatsapp/templates/route';
import { POST as tplSync } from '@/app/api/client-acquisition/whatsapp/connections/[id]/templates/sync/route';
import { POST as activatePost } from '@/app/api/client-acquisition/whatsapp/deployments/[id]/activate/route';

const U = { aOwner: 'u_wr_a_owner', aAdmin: 'u_wr_a_admin', aManager: 'u_wr_a_manager', aAgent: 'u_wr_a_agent', aViewer: 'u_wr_a_viewer', bOwner: 'u_wr_b_owner' };
let orgA = '', orgB = '', agentA = '', agentB = '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const J = async (r: Response) => r.json() as Promise<any>;
const req = (body?: unknown, method = 'POST') => new NextRequest('http://localhost/api/x', { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const as = (u: string | null) => { authed.userId = u; };
const P = (id: string) => ({ params: Promise.resolve({ id }) });
type H = (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>;
const call = (h: unknown, id: string, body?: unknown, method = 'POST') => (h as H)(req(body, method), P(id));
const plain = (h: unknown, body?: unknown, method = 'POST') => (h as (r: NextRequest) => Promise<Response>)(req(body, method));

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'wrt-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) {
    await prisma.whatsAppDeployment.deleteMany({ where: { orgId: { in: orgs } } });
    await prisma.whatsAppOAuthState.deleteMany({ where: { orgId: { in: orgs } } });
    await prisma.whatsAppConnection.deleteMany({ where: { orgId: { in: orgs } } });
    await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } });
    await prisma.customAgent.deleteMany({ where: { orgId: { in: orgs } } });
  }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'wrt-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_wr_' } } });
}
const mkAgent = (orgId: string, userId: string, name: string) => prisma.customAgent.create({ data: { userId, orgId, kind: 'assistant', name, status: 'active', publicKey: 'rva_' + Math.random().toString(36).slice(2).padEnd(20, 'x').slice(0, 20), config: {} } }).then((a) => a.id);

let nextWaba = 710000000000;
async function connectAs(user: string) {
  as(user);
  const waba = String(nextWaba++);
  const s = await J(await plain(startPost, {}));
  const done = await plain(completePost, { state: s.state, code: `fakecode-${waba}`, wabaId: waba });
  return { waba, done, body: await J(done) };
}

beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@wr.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, members: Array<[string, string]>) => { const o = await prisma.organization.create({ data: { name: slug, slug: `wrt-${slug}`, kind: 'business' } }); for (const [u, r] of members) await prisma.membership.create({ data: { orgId: o.id, userId: u, role: r } }); return o.id; };
  orgA = await mk('a', [[U.aOwner, 'owner'], [U.aAdmin, 'admin'], [U.aManager, 'manager'], [U.aAgent, 'agent'], [U.aViewer, 'viewer']]);
  orgB = await mk('b', [[U.bOwner, 'owner']]);
  agentA = await mkAgent(orgA, U.aOwner, 'Receptionist A'); agentB = await mkAgent(orgB, U.bOwner, 'Receptionist B');
});
afterAll(wipe);
beforeEach(() => as(U.aOwner));

describe('whatsapp staff routes', () => {
  it('refuses a signed-out caller everywhere', async () => {
    as(null);
    expect((await plain(listGet, undefined, 'GET')).status).toBe(401);
    expect((await plain(startPost, {})).status).toBe(401);
    expect((await plain(completePost, {})).status).toBe(401);
    expect((await plain(depGet, undefined, 'GET')).status).toBe(401);
  });

  it('role matrix: viewer/agent denied, manager reads only, admin and owner manage', async () => {
    for (const u of [U.aViewer, U.aAgent]) { as(u); expect((await plain(listGet, undefined, 'GET')).status).toBe(403); expect((await plain(startPost, {})).status).toBe(403); }
    as(U.aManager);
    expect((await plain(listGet, undefined, 'GET')).status).toBe(200);
    expect((await plain(depGet, undefined, 'GET')).status).toBe(200);
    expect((await plain(startPost, {})).status).toBe(403);
    expect((await plain(completePost, { state: 'x', code: 'y' })).status).toBe(403);
    expect((await plain(depPost, {})).status).toBe(403);
    for (const u of [U.aAdmin, U.aOwner]) { as(u); expect((await plain(startPost, {})).status).toBe(200); }
  });

  it('start returns only public launch settings', async () => {
    const b = await J(await plain(startPost, {}));
    expect(Object.keys(b).sort()).toEqual(['appId', 'coexistence', 'configId', 'extras', 'graphVersion', 'state']);
    expect(JSON.stringify(b)).not.toContain('appsecret_dummy_value');
    expect(b.extras.version).toBe('v5');
  });

  it('connects through the fake Meta, ignores a body-claimed organization, and never returns a token or PIN', async () => {
    as(U.aOwner);
    const waba = String(nextWaba++);
    const s = await J(await plain(startPost, {}));
    const res = await plain(completePost, { state: s.state, code: `fakecode-${waba}`, wabaId: waba, orgId: orgB });
    expect(res.status).toBe(201);
    const text = JSON.stringify(await res.json());
    expect(text).not.toMatch(/EAAFAKE|sealedToken|sealedPin|appsecret/);
    const row = await prisma.whatsAppConnection.findFirst({ where: { wabaId: waba } });
    expect(row?.orgId).toBe(orgA);
    expect(row?.sealedToken).not.toContain('EAAFAKE');
    expect((await prisma.whatsAppPhoneNumber.findMany({ where: { connectionId: row!.id } })).every((p) => !!p.sealedPin)).toBe(true);
  });

  it('a state minted by one organization cannot be completed by another', async () => {
    as(U.aOwner); const s = await J(await plain(startPost, {}));
    as(U.bOwner);
    const res = await plain(completePost, { state: s.state, code: 'fakecode-720000000001', wabaId: '720000000001' });
    expect(res.status).toBe(400);
    expect(await prisma.whatsAppConnection.count({ where: { wabaId: '720000000001' } })).toBe(0);
  });

  it('lists only your own organization and 404s another organization\'s connection by id', async () => {
    const a = await connectAs(U.aOwner); const idA = (await prisma.whatsAppConnection.findFirst({ where: { wabaId: a.waba } }))!.id;
    await connectAs(U.bOwner);
    as(U.aOwner);
    const list = await J(await plain(listGet, undefined, 'GET'));
    expect(list.ready).toBe(true);
    expect(list.connections.every((c: { wabaId: string }) => c.wabaId !== undefined)).toBe(true);
    expect(await prisma.whatsAppConnection.count({ where: { orgId: orgB } })).toBe(1);
    expect(list.connections.length).toBe(await prisma.whatsAppConnection.count({ where: { orgId: orgA, status: { not: 'disconnected' } } }));
    as(U.bOwner);
    expect((await call(oneGet, idA, undefined, 'GET')).status).toBe(404);
    expect((await call(syncPost, idA)).status).toBe(404);
    expect((await call(oneDelete, idA, undefined, 'DELETE')).status).toBe(404);
    expect((await prisma.whatsAppConnection.findUnique({ where: { id: idA } }))?.status).not.toBe('disconnected');
  });

  it('a second organization cannot take a WhatsApp account that is already connected', async () => {
    const a = await connectAs(U.aOwner);
    as(U.bOwner); const s = await J(await plain(startPost, {}));
    const res = await plain(completePost, { state: s.state, code: `fakecode-${a.waba}`, wabaId: a.waba });
    expect(res.status).toBe(409);
  });

  it('sync is admin-only and disconnect clears the stored authorization', async () => {
    const a = await connectAs(U.aOwner); const id = (await prisma.whatsAppConnection.findFirst({ where: { wabaId: a.waba } }))!.id;
    as(U.aManager); expect((await call(syncPost, id)).status).toBe(403); expect((await call(oneDelete, id, undefined, 'DELETE')).status).toBe(403);
    as(U.aAdmin); expect((await call(syncPost, id)).status).toBe(200);
    expect((await call(oneDelete, id, undefined, 'DELETE')).status).toBe(200);
    const row = await prisma.whatsAppConnection.findUnique({ where: { id } });
    expect(row?.status).toBe('disconnected'); expect(row?.liveKey).toBeNull();
  });

  it('deployments: assign only your own agent to your own number; one live agent per number', async () => {
    const a = await connectAs(U.aOwner); const phone = (await prisma.whatsAppPhoneNumber.findFirst({ where: { connection: { wabaId: a.waba } } }))!;
    as(U.aAdmin);
    const bad = await plain(depPost, { phoneRowId: phone.id, agentId: agentB });
    expect(bad.status).toBeGreaterThanOrEqual(400); expect(bad.status).toBeLessThan(500);
    const ok = await plain(depPost, { phoneRowId: phone.id, agentId: agentA });
    expect(ok.status).toBe(201);
    const dep = (await J(ok)).deployment;
    expect((await call(activatePost, dep.id)).status).toBe(200);
    const second = await J(await plain(depPost, { phoneRowId: phone.id, agentId: agentA, name: 'Second' }));
    expect((await call(activatePost, second.deployment.id)).status).toBe(409);
    as(U.bOwner); expect((await call(activatePost, dep.id)).status).toBe(404);
  });

  it('templates: admin syncs them from Meta, anyone allowed can read, ids and other organizations are isolated, and nothing is invented', async () => {
    const a = await connectAs(U.aOwner); const id = (await prisma.whatsAppConnection.findFirst({ where: { wabaId: a.waba } }))!.id;
    as(U.aManager); expect((await call(tplSync, id)).status).toBe(403);
    as(U.aViewer); expect((await plain(tplGet, undefined, 'GET')).status).toBe(403);
    as(U.aAdmin);
    const r = await call(tplSync, id); expect(r.status).toBe(200); const b = await J(r); expect(b.count).toBe(4);
    const by = Object.fromEntries(b.templates.map((t: { name: string }) => [t.name, t]));
    expect(by.order_update).toMatchObject({ status: 'APPROVED', sendable: true, variableCount: 2 });
    expect(by.we_are_open).toMatchObject({ sendable: true, variableCount: 0 });
    expect(by.summer_sale).toMatchObject({ status: 'REJECTED', sendable: false, rejectedReason: 'INVALID_FORMAT' });
    expect(by.sale_banner).toMatchObject({ status: 'APPROVED', sendable: false }); expect(by.sale_banner.notSendableReason).toMatch(/image/);
    expect(JSON.stringify(b)).not.toMatch(/EAAFAKE|sealed/);
    await call(tplSync, id); expect(await prisma.whatsAppTemplate.count({ where: { connectionId: id } })).toBe(4); // a second sync updates in place
    await prisma.whatsAppTemplate.create({ data: { orgId: orgA, connectionId: id, name: 'gone_template', language: 'en', status: 'APPROVED' } });
    await call(tplSync, id); expect(await prisma.whatsAppTemplate.count({ where: { connectionId: id, name: 'gone_template' } })).toBe(0); // Meta no longer lists it
    as(U.aManager); expect((await J(await plain(tplGet, undefined, 'GET'))).templates.length).toBeGreaterThanOrEqual(4);
    as(U.bOwner); expect((await call(tplSync, id)).status).toBe(404);
    expect((await J(await plain(tplGet, undefined, 'GET'))).templates.every((t: { connectionId: string }) => t.connectionId !== id)).toBe(true);
  });
});
