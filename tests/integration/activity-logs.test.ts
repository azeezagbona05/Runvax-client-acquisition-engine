/**
 * Activity & Security/Audit on a REAL disposable MySQL: organization isolation, role limits per surface, actor attribution
 * (person / AI agent / automation / API key), before-after, secret redaction, idempotent events, filters and paging,
 * append-only routes, retention, export authorization.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_al_a_owner' as string }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => ({ ok: true, userId: authed.userId })),
  requireUser: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { recordAudit, recordAgentAudit } from '@/lib/audit/service';
import { redact } from '@/lib/audit/redact';
import { changeMemberRole } from '@/lib/org/members';
import { createKey } from '@/lib/content/keys';
import * as listRoute from '@/app/api/client-acquisition/settings/activity/route';
import * as detailRoute from '@/app/api/client-acquisition/settings/activity/[id]/route';
import * as exportRoute from '@/app/api/client-acquisition/settings/activity/export/route';
import * as filtersRoute from '@/app/api/client-acquisition/settings/activity/filters/route';
import * as memberRoute from '@/app/api/client-acquisition/settings/activity/member/[id]/route';
import { GET as v1Posts } from '@/app/api/v1/content/posts/route';

const U = { aOwner: 'u_al_a_owner', aAdmin: 'u_al_a_admin', aManager: 'u_al_a_manager', aAgent: 'u_al_a_agent', aViewer: 'u_al_a_viewer', bOwner: 'u_al_b_owner' };
let orgA = '', orgB = '';
const BASE = 'http://localhost/api/client-acquisition/settings/activity';
const get = (h: (r: NextRequest, c?: never) => Promise<Response>, user: string, org: string, qs = '', path = '') => { authed.userId = user; return h(new NextRequest(`${BASE}${path}${qs ? `?${qs}` : ''}`, { headers: { [ORG_HEADER]: org } })); };
const withId = (h: unknown, user: string, org: string, id: string, qs = '') => { authed.userId = user; return (h as (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>)(new NextRequest(`${BASE}/${id}${qs ? `?${qs}` : ''}`, { headers: { [ORG_HEADER]: org } }), { params: Promise.resolve({ id }) }); };
const json = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const list = async (user: string, org: string, qs = '') => json(await get(listRoute.GET as never, user, org, qs));

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'al-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) { await prisma.contentApiRequestLog.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.contentApiKey.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } }); }
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'al-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_al_' } } });
}
const mkOrg = async (slug: string, members: Array<[string, string]>) => { const o = await prisma.organization.create({ data: { name: slug, slug: `al-${slug}`, kind: 'business' } }); for (const [u, role] of members) await prisma.membership.create({ data: { orgId: o.id, userId: u, role } }); return o.id; };

beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@al.test`, name: id.replace('u_al_', ''), emailVerified: new Date() } });
  orgA = await mkOrg('a', [[U.aOwner, 'owner'], [U.aAdmin, 'admin'], [U.aManager, 'manager'], [U.aAgent, 'agent'], [U.aViewer, 'viewer']]);
  orgB = await mkOrg('b', [[U.bOwner, 'owner']]);
  await recordAudit(prisma, { orgId: orgA, actorType: 'user', actorId: U.aAdmin, action: 'prospect.saved', targetType: 'prospect', targetId: 'p1', targetName: 'Acme Ltd' });
  await recordAudit(prisma, { orgId: orgA, actorType: 'user', actorId: U.aOwner, action: 'dns.record.add', targetType: 'dns_record', targetId: 'r1' });
  await recordAudit(prisma, { orgId: orgB, actorType: 'user', actorId: U.bOwner, action: 'prospect.saved', targetType: 'prospect', targetId: 'b1', targetName: 'ORG-B-SECRET-NAME' });
  await recordAudit(prisma, { orgId: orgB, actorType: 'user', actorId: U.bOwner, action: 'dns.record.add', targetType: 'dns_record', targetId: 'rb' });
});
afterAll(wipe);

describe('isolation', () => {
  it('org A never sees org B in either surface, even when asking for org B', async () => {
    for (const surface of ['activity', 'security']) {
      const r = await list(U.aOwner, orgB, `surface=${surface}`); // header names B: ignored, the user is not a member
      expect(JSON.stringify(r)).not.toContain('ORG-B-SECRET-NAME');
      expect(r.items.every((i: { resource?: { id: string } }) => !['b1', 'rb'].includes(i.resource?.id ?? ''))).toBe(true);
    }
  });
  it('an event id from another organization is not found', async () => {
    const b = await prisma.orgAuditLog.findFirstOrThrow({ where: { orgId: orgB, action: 'prospect.saved' } });
    expect((await withId(detailRoute.GET, U.aOwner, orgA, b.id)).status).toBe(404);
    expect((await withId(detailRoute.GET, U.bOwner, orgB, b.id)).status).toBe(200);
  });
  it('a member profile lookup stays inside the organization', async () => {
    expect((await withId(memberRoute.GET, U.aOwner, orgA, U.bOwner)).status).toBe(404);
    const ok = await json(await withId(memberRoute.GET, U.aOwner, orgA, U.aAdmin));
    expect(ok.member.role).toBe('admin'); expect(ok.member.lastActivityAt).toBeTruthy(); expect(ok.activity.length).toBeGreaterThan(0);
  });
  it('filter options list only this organization’s members', async () => {
    const o = await json(await get(filtersRoute.GET as never, U.aOwner, orgA));
    expect(o.members.map((m: { id: string }) => m.id).sort()).toEqual(Object.values(U).filter((u) => u !== U.bOwner).sort());
  });
});

describe('roles', () => {
  it('agents and viewers get nothing, on every endpoint', async () => {
    for (const u of [U.aAgent, U.aViewer]) {
      for (const s of ['activity', 'security']) {
        expect((await get(listRoute.GET as never, u, orgA, `surface=${s}`)).status).toBe(403);
        expect((await get(exportRoute.GET as never, u, orgA, `surface=${s}`)).status).toBe(403);
        expect((await get(filtersRoute.GET as never, u, orgA, `surface=${s}`)).status).toBe(403);
      }
    }
  });
  it('a manager reads operational activity only: no security stream, no export, no security categories', async () => {
    expect((await get(listRoute.GET as never, U.aManager, orgA, 'surface=security')).status).toBe(403);
    expect((await get(exportRoute.GET as never, U.aManager, orgA)).status).toBe(403);
    const r = await list(U.aManager, orgA);
    expect(r.items.some((i: { action: string }) => i.action === 'prospect.saved')).toBe(true);
    expect(r.items.some((i: { category: string }) => ['infrastructure', 'security', 'billing', 'developer', 'team'].includes(i.category))).toBe(false);
    expect((await json(await get(filtersRoute.GET as never, U.aManager, orgA))).canExport).toBe(false);
  });
  it('owners and admins read both surfaces; security events are not in the activity feed', async () => {
    for (const u of [U.aOwner, U.aAdmin]) {
      const sec = await list(u, orgA, 'surface=security');
      expect(sec.items.some((i: { action: string }) => i.action === 'dns.record.add')).toBe(true);
      expect(sec.items.some((i: { action: string }) => i.action === 'prospect.saved')).toBe(false);
      const act = await list(u, orgA);
      expect(act.items.some((i: { action: string }) => i.action === 'dns.record.add')).toBe(false);
    }
  });
  it('the member profile endpoint is for owners and admins', async () => {
    expect((await withId(memberRoute.GET, U.aManager, orgA, U.aAdmin)).status).toBe(403);
  });
});

describe('who did it', () => {
  it('a real team action records the person, their role at the time, and before/after', async () => {
    const r = await changeMemberRole({ orgId: orgA, actorId: U.aOwner, actorRole: 'owner', targetUserId: U.aViewer, role: 'agent' });
    expect(r.ok).toBe(true);
    const row = await prisma.orgAuditLog.findFirstOrThrow({ where: { orgId: orgA, action: 'member.role_changed' } });
    expect(row).toMatchObject({ actorType: 'user', actorId: U.aOwner, actorRole: 'owner', category: 'team', stream: 'security' });
    expect(row.beforeState).toEqual({ role: 'viewer' }); expect(row.afterState).toEqual({ role: 'agent' });
    await changeMemberRole({ orgId: orgA, actorId: U.aOwner, actorRole: 'owner', targetUserId: U.aViewer, role: 'viewer' });
    const d = await json(await withId(detailRoute.GET, U.aOwner, orgA, row.id, 'surface=security'));
    expect(d.changes).toEqual([{ field: 'Role', before: 'viewer', after: 'agent' }]);
    expect(d.actor.name).toBe('a_owner'); expect(d.actor.role).toBe('owner');
  });
  it('an AI agent is its own actor, with approval and initiation recorded', async () => {
    await recordAgentAudit(prisma, { id: 'agent_vis1', orgId: orgA, name: 'Visibility Agent' }, { action: 'agent.task.completed', targetType: 'agent', targetId: 'agent_vis1', run: { id: 'run_1', initiated: 'automated', approval: 'not_required' } });
    const r = await list(U.aOwner, orgA, 'group=agents');
    expect(r.items).toHaveLength(1);
    expect(r.items[0].actor).toMatchObject({ type: 'agent', name: 'Visibility Agent (AI agent)', refId: 'agent_vis1', automated: true, run: { id: 'run_1', initiated: 'automated', approval: 'not_required' } });
    expect(r.items[0].actor.id).toBeNull(); // never presented as a person
    expect((await list(U.aOwner, orgA, 'group=team')).items.every((i: { actor: { type: string } }) => i.actor.type === 'user')).toBe(true);
    expect((await list(U.aOwner, orgA, 'agentId=agent_vis1')).total).toBe(1);
    expect((await list(U.aOwner, orgA, 'agentId=someone_else')).total).toBe(0);
  });
  it('automations and the system are distinguishable from people', async () => {
    await recordAudit(prisma, { orgId: orgA, actorType: 'automation', actorId: 'wf_9', actorLabel: 'Follow-up sequence', action: 'automation.email_sent', outcome: 'success' });
    await recordAudit(prisma, { orgId: orgA, actorType: 'automation', actorId: 'wf_9', actorLabel: 'Follow-up sequence', action: 'automation.failed', outcome: 'failure' });
    const r = await list(U.aOwner, orgA, 'group=automations');
    expect(r.items.map((i: { actor: { type: string } }) => i.actor.type)).toEqual(['automation', 'automation']);
    expect(r.items[0].actor.name).toBe('Automation · Follow-up sequence');
    expect((await list(U.aOwner, orgA, 'group=automations&outcome=failure')).total).toBe(1);
  });
  it('an API call is attributed to the key record, never the secret', async () => {
    const k = await createKey(orgA, U.aOwner, 'Website', { scopes: ['content:read'] });
    if ('error' in k) throw new Error(k.error);
    const res = await v1Posts(new NextRequest('http://localhost/api/v1/content/posts', { headers: { authorization: `Bearer ${k.key}` } }));
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 300)); // the event is written without making the API caller wait
    const r = await list(U.aOwner, orgA, 'group=api');
    expect(r.items).toHaveLength(1);
    expect(r.items[0].actor).toMatchObject({ type: 'api', refId: k.id });
    const all = JSON.stringify(await prisma.orgAuditLog.findMany({ where: { orgId: orgA } }));
    expect(all).not.toContain(k.key);
    // A second request in the same hour is folded into the same event, not a new row.
    await v1Posts(new NextRequest('http://localhost/api/v1/content/posts', { headers: { authorization: `Bearer ${k.key}` } }));
    await new Promise((r) => setTimeout(r, 300));
    expect((await list(U.aOwner, orgA, 'group=api')).total).toBe(1);
  });
});

describe('safe storage', () => {
  it('secrets never reach the log, in meta, before or after', async () => {
    await recordAudit(prisma, { orgId: orgA, actorType: 'user', actorId: U.aOwner, action: 'agent.updated', meta: { password: 'hunter2-pw', apiKey: 'sk_live_ABCDEFGHIJKLMNOPQRSTUV', note: 'Bearer abcdefghijklmnop12345', nested: { accessToken: 'tok-123', ok: 'fine' } }, before: { telegramToken: 'old-bot-token', name: 'Old' }, after: { telegramToken: 'new-bot-token', name: 'New', cookie: 'sess=abc' } });
    const row = JSON.stringify(await prisma.orgAuditLog.findFirstOrThrow({ where: { orgId: orgA, action: 'agent.updated' } }));
    for (const bad of ['hunter2-pw', 'sk_live_ABCDEF', 'abcdefghijklmnop12345', 'tok-123', 'old-bot-token', 'new-bot-token', 'sess=abc']) expect(row).not.toContain(bad);
    expect(row).toContain('fine'); expect(row).toContain('"New"');
  });
  it('redact keeps safe references and caps size', () => {
    expect(redact({ keyId: 'k1', prefix: 'rvx_ab', sessions: 3, secretValue: 'x' })).toEqual({ keyId: 'k1', prefix: 'rvx_ab', sessions: 3, secretValue: '[redacted]' });
    expect(JSON.stringify(redact(Object.fromEntries(Array.from({ length: 30 }, (_, k) => [`k${k}`, Array.from({ length: 30 }, () => 'y'.repeat(290))]))))).toContain('too large');
    expect(redact(null)).toBeUndefined();
  });
});

describe('reliability', () => {
  it('the same event key records once', async () => {
    const e = { orgId: orgA, actorType: 'system' as const, action: 'content.post.publish', dedupeKey: 'al-dupe-1' };
    await recordAudit(prisma, e); await recordAudit(prisma, e);
    expect(await prisma.orgAuditLog.count({ where: { dedupeKey: 'al-dupe-1' } })).toBe(1);
  });
  it('inside a transaction, a failed business write leaves no audit row behind', async () => {
    await expect(prisma.$transaction(async (tx) => { await recordAudit(tx, { orgId: orgA, actorType: 'user', actorId: U.aOwner, action: 'domain.add', dedupeKey: 'al-rollback' }); throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await prisma.orgAuditLog.count({ where: { dedupeKey: 'al-rollback' } })).toBe(0);
  });
});

describe('filters, search and paging', () => {
  it('pages server-side without overlap and reports the total', async () => {
    for (let i = 0; i < 30; i++) await recordAudit(prisma, { orgId: orgA, actorType: 'user', actorId: U.aAdmin, action: 'crm.lead.created', targetType: 'crm_lead', targetId: `pg${i}`, targetName: `Page lead ${i}` });
    const p1 = await list(U.aOwner, orgA, 'action=crm.lead.created&pageSize=10&page=1'), p2 = await list(U.aOwner, orgA, 'action=crm.lead.created&pageSize=10&page=2'), p4 = await list(U.aOwner, orgA, 'action=crm.lead.created&pageSize=10&page=4');
    expect(p1.total).toBe(30); expect(p1.pages).toBe(3); expect(p1.items).toHaveLength(10); expect(p4.items).toHaveLength(0);
    const ids = new Set([...p1.items, ...p2.items].map((i: { id: string }) => i.id)); expect(ids.size).toBe(20);
  });
  it('filters by member, action, resource, outcome, date and search text', async () => {
    expect((await list(U.aOwner, orgA, `actor=${U.aAdmin}&action=crm.lead.created`)).total).toBe(30);
    expect((await list(U.aOwner, orgA, 'action=prospect.saved')).total).toBe(1);
    expect((await list(U.aOwner, orgA, 'resource=crm_lead')).total).toBe(30);
    expect((await list(U.aOwner, orgA, 'q=Page lead 17')).total).toBe(1);
    expect((await list(U.aOwner, orgA, `q=${U.aAdmin.replace('u_al_', '')}&action=crm.lead.created`)).total).toBe(30); // search by person name
    expect((await list(U.aOwner, orgA, 'from=2999-01-01')).total).toBe(0);
    const today = new Date().toISOString().slice(0, 10);
    expect((await list(U.aOwner, orgA, `from=${today}&to=${today}&action=crm.lead.created`)).total).toBe(30);
    expect((await list(U.aOwner, orgA, "q=%25' OR 1=1 --")).total).toBe(0); // no injection
  });
  it('a bad filter value narrows, never widens', async () => {
    expect((await list(U.aOwner, orgA, 'category=nonsense')).total).toBe((await list(U.aOwner, orgA)).total);
    expect((await list(U.aManager, orgA, 'category=billing')).items.every((i: { category: string }) => i.category !== 'billing')).toBe(true);
  });
  it('old events fall out of the retention window', async () => {
    await prisma.orgAuditLog.create({ data: { orgId: orgA, actorType: 'user', actorId: U.aOwner, action: 'prospect.saved', category: 'prospecting', stream: 'activity', targetName: 'OLD-ONE', at: new Date(Date.now() - 400 * 86_400_000) } });
    await prisma.orgAuditLog.create({ data: { orgId: orgA, actorType: 'user', actorId: U.aOwner, action: 'dns.record.add', category: 'infrastructure', stream: 'security', targetType: 'dns_record', targetName: 'OLD-SECURITY', at: new Date(Date.now() - 200 * 86_400_000) } });
    expect(JSON.stringify(await list(U.aOwner, orgA))).not.toContain('OLD-ONE');
    expect(JSON.stringify(await list(U.aOwner, orgA, 'surface=security'))).toContain('OLD-SECURITY'); // security keeps a longer floor
  });
});

describe('append-only and export', () => {
  it('the activity routes export no way to write', () => {
    for (const m of [listRoute, detailRoute, exportRoute, filtersRoute, memberRoute] as Array<Record<string, unknown>>) for (const verb of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(m[verb]).toBeUndefined();
  });
  it('export is for owners and admins, is scoped, guards spreadsheet formulas, and is itself audited', async () => {
    await recordAudit(prisma, { orgId: orgA, actorType: 'user', actorId: U.aAdmin, action: 'prospect.saved', targetName: '=HYPERLINK("http://evil")' });
    const r = await get(exportRoute.GET as never, U.aAdmin, orgA, 'category=prospecting');
    expect(r.status).toBe(200); expect(r.headers.get('content-type')).toContain('text/csv');
    const csv = await r.text();
    expect(csv).toContain("'=HYPERLINK"); expect(csv).not.toContain('ORG-B-SECRET-NAME'); expect(csv.split('\r\n')[0]).toContain('Actor');
    const ex = await prisma.orgAuditLog.findFirstOrThrow({ where: { orgId: orgA, action: 'audit.exported' } });
    expect(ex).toMatchObject({ actorId: U.aAdmin, category: 'organization', stream: 'security' });
    expect((await get(exportRoute.GET as never, U.bOwner, orgB)).status).toBe(200);
    expect(await prisma.orgAuditLog.count({ where: { orgId: orgB, action: 'audit.exported' } })).toBe(1);
  });
});
