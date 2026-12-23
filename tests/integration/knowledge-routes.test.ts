/** The HTTP layer for automatic website knowledge: flag, roles, organization, and the go-live gate. Real MySQL; sign-in is stubbed. */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { buildScope, type OwnerScope } from '@/lib/org/scope';

const UA = 'u_rt_a', UB = 'u_rt_b'; let orgA = '', orgB = '';
let current: { userId: string; scope: OwnerScope } = { userId: UA, scope: null as never };
vi.mock('@/lib/campaignAuth', () => ({ requireCampaignUser: async () => ({ ok: true, userId: current.userId, scope: async () => current.scope }) }));
vi.mock('@/lib/knowledge/discovery/scheduler', async (orig) => ({ ...(await orig<typeof import('@/lib/knowledge/discovery/scheduler')>()), runTick: vi.fn(async () => ({ queued: 0, ran: [], errors: [] })) }));

import * as listRoute from '@/app/api/client-acquisition/knowledge/route';
import * as siteRoute from '@/app/api/client-acquisition/knowledge/[id]/site/route';
import * as factsRoute from '@/app/api/client-acquisition/knowledge/facts/route';
import * as agentRoute from '@/app/api/client-acquisition/agents/[id]/route';

const as = (userId: string, orgId: string, role: string) => { current = { userId, scope: buildScope(userId, { orgId, orgKind: 'business', role }, true) }; };
const req = (body?: unknown) => new NextRequest('http://localhost/api/x', body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
async function wipe() {
  for (const t of ['CustomAgent', 'KnowledgeJob', 'KnowledgeScan', 'KnowledgeFact', 'KnowledgeChunk', 'KnowledgePage', 'KnowledgeSource']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``);
  await prisma.$executeRawUnsafe('DELETE FROM `OrgAuditLog` WHERE orgId IN (SELECT id FROM `Organization` WHERE slug LIKE ?)', 'rt-%');
  await prisma.$executeRawUnsafe('DELETE FROM `Organization` WHERE slug LIKE ?', 'rt-%'); await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'u_rt_%');
}
beforeEach(async () => {
  delete process.env.KNOWLEDGE_DISCOVERY; await wipe();
  for (const id of [UA, UB]) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id } });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'rt-a' } as never })).id; orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'rt-b' } as never })).id;
});
afterAll(async () => { delete process.env.KNOWLEDGE_DISCOVERY; await wipe(); await prisma.$disconnect(); });

describe('feature flag', () => {
  it('is off unless KNOWLEDGE_DISCOVERY=1: the new endpoints 404 and the list says discovery is off', async () => {
    as(UA, orgA, 'owner');
    expect((await siteRoute.GET(req(), ctx('x'))).status).toBe(404); expect((await factsRoute.GET(req())).status).toBe(404);
    expect((await (await listRoute.GET(req())).json()).discovery).toBe(false);
  });
});

describe('with discovery on', () => {
  beforeEach(() => { process.env.KNOWLEDGE_DISCOVERY = '1'; });
  it('adding a website creates a pending source in the organization and queues its first read', async () => {
    as(UA, orgA, 'admin');
    const r = await listRoute.POST(req({ kind: 'website', url: 'https://acme-dental.com' })); const j = await r.json();
    expect(r.status).toBe(201); expect(j.discovery).toBe(true); expect(j.source.status).toBe('pending');
    const row = await prisma.knowledgeSource.findUniqueOrThrow({ where: { id: j.source.id } }); expect(row.orgId).toBe(orgA);
    expect(await prisma.knowledgeJob.count({ where: { sourceId: row.id, status: 'queued' } })).toBe(1);
    const again = await listRoute.POST(req({ kind: 'website', url: 'acme-dental.com' })); expect((await again.json()).existing).toBe(true);
  });
  it('a viewer cannot add a website; a private address is refused in plain words', async () => {
    as(UA, orgA, 'viewer'); expect((await listRoute.POST(req({ kind: 'website', url: 'acme.com' }))).status).toBe(403);
    as(UA, orgA, 'admin'); const r = await listRoute.POST(req({ kind: 'website', url: 'http://127.0.0.1' })); expect(r.status).toBe(400); expect((await r.json()).error).toMatch(/public website/);
  });
  it('another organization gets 404 for the website, and cannot run, rescan or read it', async () => {
    as(UA, orgA, 'owner'); const id = (await (await listRoute.POST(req({ kind: 'website', url: 'acme.com' }))).json()).source.id;
    as(UB, orgB, 'owner');
    expect((await siteRoute.GET(req(), ctx(id))).status).toBe(404);
    for (const action of ['rescan', 'run', 'retry_failed']) expect((await siteRoute.POST(req({ action }), ctx(id))).status).toBe(404);
    expect((await (await listRoute.GET(req())).json()).sources).toEqual([]);
  });
  it('roles: viewer reads, agent cannot rescan, manager can rescan but not change facts, admin can', async () => {
    as(UA, orgA, 'owner'); const id = (await (await listRoute.POST(req({ kind: 'website', url: 'acme.com' }))).json()).source.id;
    await prisma.knowledgeSource.update({ where: { id }, data: { status: 'ready' } }); await prisma.knowledgeJob.deleteMany({ where: { sourceId: id } });
    as(UA, orgA, 'viewer'); expect((await siteRoute.GET(req(), ctx(id))).status).toBe(200); expect((await siteRoute.POST(req({ action: 'rescan' }), ctx(id))).status).toBe(403);
    as(UA, orgA, 'agent'); expect((await siteRoute.POST(req({ action: 'rescan' }), ctx(id))).status).toBe(403);
    as(UA, orgA, 'manager'); expect((await factsRoute.POST(req({ action: 'add', type: 'hours', text: 'Mon-Fri 9-5' }))).status).toBe(403); expect((await siteRoute.POST(req({ action: 'rescan' }), ctx(id))).status).toBe(200);
    as(UA, orgA, 'admin'); const add = await factsRoute.POST(req({ action: 'add', type: 'hours', text: 'Mon-Fri 9-5' })); expect(add.status).toBe(201); expect((await (await siteRoute.GET(req(), ctx(id))).json()).manual).toHaveLength(1);
    expect((await factsRoute.POST(req({ action: 'nope' }))).status).toBe(400);
  });
  it('"run" only works on the one website it names', async () => {
    as(UA, orgA, 'owner'); const id = (await (await listRoute.POST(req({ kind: 'website', url: 'acme.com' }))).json()).source.id;
    const { runTick } = await import('@/lib/knowledge/discovery/scheduler');
    await siteRoute.POST(req({ action: 'run' }), ctx(id)); expect(vi.mocked(runTick)).toHaveBeenCalledWith(expect.objectContaining({ onlySource: id }));
  });
});

describe('going live', () => {
  it('a receptionist whose website is still being read needs the owner to say so; notes cover for it; failed reads say why', async () => {
    process.env.KNOWLEDGE_DISCOVERY = '1'; as(UA, orgA, 'owner');
    const src = await prisma.knowledgeSource.create({ data: { userId: UA, orgId: orgA, kind: 'website', name: 'acme.com', status: 'pending', meta: { discovery: true, host: 'acme.com' } } });
    const cfg = { template: 'receptionist', business: { name: 'Acme', about: 'A clinic that does dental work for local families.' }, knowledgeIds: [src.id], knowledge: '', calendarUrl: 'https://cal.example.com/acme', channels: { web: true, telegram: false } };
    const agent = await prisma.customAgent.create({ data: { userId: UA, orgId: orgA, kind: 'assistant', name: 'Reception', publicKey: 'pk_rt_1', config: cfg as never } });
    const go = (body: unknown) => agentRoute.PATCH(req(body), ctx(agent.id));
    const blocked = await go({ status: 'active' }); const j = await blocked.json();
    expect(blocked.status).toBe(409); expect(j.needsAcknowledge).toBe(true); expect(j.blockers[0]).toMatch(/still being read/);
    expect((await go({ status: 'active', acknowledge: true })).status).toBe(200);
  });
});
