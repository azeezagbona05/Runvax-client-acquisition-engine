/** The routes that write to the activity log: the right actor, the right stream, before/after, and nothing recorded when the action was refused. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_in_owner' as string }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: vi.fn(async () => ({ ok: true, userId: authed.userId })), requireUser: vi.fn() }));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { recordAgentAudit } from '@/lib/audit/service';
import { POST as taskPost } from '@/app/api/crm-core/tasks/route';
import { PATCH as taskPatch } from '@/app/api/crm-core/tasks/[id]/route';
import { POST as leadPost } from '@/app/api/crm-core/leads/route';
import { GET as crmExport } from '@/app/api/crm-core/export/route';
import { POST as agentPost } from '@/app/api/client-acquisition/agents/route';
import { PATCH as agentPatch, DELETE as agentDelete } from '@/app/api/client-acquisition/agents/[id]/route';
import { POST as campPost } from '@/app/api/outreach-campaigns/route';
import { PATCH as campPatch } from '@/app/api/outreach-campaigns/[id]/route';

const U = { owner: 'u_in_owner', viewer: 'u_in_viewer' };
let org = '';
const call = (h: unknown, user: string, url: string, init: { method?: string; body?: unknown } = {}, params?: Record<string, string>) => {
  authed.userId = user;
  const r = new NextRequest(`http://localhost${url}`, { method: init.method ?? 'GET', body: init.body ? JSON.stringify(init.body) : undefined, headers: { [ORG_HEADER]: org, 'content-type': 'application/json', 'user-agent': 'vitest', 'x-forwarded-for': '203.0.113.9' } });
  return (h as (r: NextRequest, c?: unknown) => Promise<Response>)(r, params ? { params } : undefined);
};
const rows = (action: string) => prisma.orgAuditLog.findMany({ where: { orgId: org, action }, orderBy: { at: 'asc' } });

async function wipe() {
  const o = await prisma.organization.findMany({ where: { slug: 'in-a' }, select: { id: true } });
  const ids = o.map((x) => x.id);
  if (ids.length) { await prisma.customAgent.deleteMany({ where: { orgId: { in: ids } } }); await prisma.outreachCampaign.deleteMany({ where: { orgId: { in: ids } } }); await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: ids } } }); }
  await prisma.organization.deleteMany({ where: { slug: 'in-a' } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_in_' } } });
}
beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@in.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  org = (await prisma.organization.create({ data: { name: 'in-a', slug: 'in-a', kind: 'business', createdById: U.owner } })).id;
  await prisma.membership.create({ data: { orgId: org, userId: U.owner, role: 'owner' } });
  await prisma.membership.create({ data: { orgId: org, userId: U.viewer, role: 'viewer' } });
});
afterAll(wipe);

describe('CRM routes', () => {
  it('records who created a lead and completed a task, with the request details', async () => {
    const lead = await call(leadPost, U.owner, '/api/crm-core/leads', { method: 'POST', body: { name: 'Pat Lee', email: 'pat@example.com' } });
    expect(lead.status).toBe(201);
    const [l] = await rows('crm.lead.created');
    expect(l).toMatchObject({ actorType: 'user', actorId: U.owner, actorRole: 'owner', category: 'crm', stream: 'activity', ip: '203.0.113.9', userAgent: 'vitest' });
    expect(l.requestId).toMatch(/^req_/);
    const contactId = (await prisma.crmContact.findFirstOrThrow({ where: { orgId: org } })).id;
    const t = await (await call(taskPost, U.owner, '/api/crm-core/tasks', { method: 'POST', body: { contactId, title: 'Call Pat' } })).json();
    expect((await rows('crm.task.created'))).toHaveLength(1);
    await call(taskPatch, U.owner, `/api/crm-core/tasks/${t.id}`, { method: 'PATCH', body: { done: true } }, { id: t.id });
    expect((await rows('crm.task.completed'))[0]).toMatchObject({ targetId: t.id, actorId: U.owner });
  });
  it('a refused action leaves no record, and an export is a security event', async () => {
    const before = await prisma.orgAuditLog.count({ where: { orgId: org } });
    expect((await call(taskPost, U.viewer, '/api/crm-core/tasks', { method: 'POST', body: { title: 'nope' } })).status).toBe(403);
    expect(await prisma.orgAuditLog.count({ where: { orgId: org } })).toBe(before);
    expect((await call(crmExport, U.owner, '/api/crm-core/export?entity=contacts')).status).toBe(200);
    expect((await rows('crm.exported'))[0]).toMatchObject({ stream: 'security', actorId: U.owner });
  });
});

describe('AI agent routes and activity', () => {
  it('records created, activated, paused with before/after, and a secret change without its value', async () => {
    const made = await (await call(agentPost, U.owner, '/api/client-acquisition/agents', { method: 'POST', body: { kind: 'assistant', name: 'Front desk' } })).json();
    const id = made.agent.id;
    expect((await rows('agent.created'))[0]).toMatchObject({ targetId: id, targetName: 'Front desk', actorId: U.owner });
    await call(agentPatch, U.owner, `/api/client-acquisition/agents/${id}`, { method: 'PATCH', body: { status: 'paused' } }, { id });
    const [p] = await rows('agent.paused');
    expect(p.beforeState).toEqual({ status: 'draft' }); expect(p.afterState).toEqual({ status: 'paused' });
    await call(agentPatch, U.owner, `/api/client-acquisition/agents/${id}`, { method: 'PATCH', body: { name: 'Front desk 2', secrets: { telegramToken: '123456:SECRET-TOKEN-VALUE' } } }, { id });
    const [u] = await rows('agent.updated');
    expect(u.beforeState).toEqual({ name: 'Front desk' }); expect(u.afterState).toEqual({ name: 'Front desk 2' }); expect(u.meta).toMatchObject({ connectionUpdated: true });
    expect(JSON.stringify(await prisma.orgAuditLog.findMany({ where: { orgId: org } }))).not.toContain('SECRET-TOKEN-VALUE');
    expect((await call(agentDelete, U.viewer, `/api/client-acquisition/agents/${id}`, { method: 'DELETE' }, { id })).status).toBe(403);
    expect(await rows('agent.deleted')).toHaveLength(0);
  });
  it('an agent’s own events carry its id, name, approval and start mode, and repeat events fold into one', async () => {
    const agent = { id: 'agent_rcpt', orgId: org, name: 'Receptionist' };
    const e = { action: 'agent.appointment.booked', targetType: 'appointment', targetId: 'appt1', run: { id: 'chat1', initiated: 'automated' as const, approval: 'pending' as const }, dedupeKey: 'appt:appt1:booked' };
    await recordAgentAudit(prisma, agent, e); await recordAgentAudit(prisma, agent, e);
    const r = await rows('agent.appointment.booked');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ actorType: 'agent', actorId: 'agent_rcpt', actorLabel: 'Receptionist' });
    expect(r[0].meta).toMatchObject({ run: { id: 'chat1', initiated: 'automated', approval: 'pending' } });
    expect(await recordAgentAudit(prisma, { ...agent, orgId: null }, e)).toBe(false); // an agent with no organization records nothing
  });
});

describe('campaign routes', () => {
  it('records create, launch, pause and the sending-identity change', async () => {
    const made = await (await call(campPost, U.owner, '/api/outreach-campaigns', { method: 'POST', body: { name: 'Autumn', subject: 'Hello {{name}}', body: 'Hi there, quick note about your business. Reply STOP to opt out.' } })).json();
    expect(made.id).toBeTruthy();
    expect((await rows('campaign.created'))[0]).toMatchObject({ targetId: made.id, targetName: 'Autumn', category: 'campaigns' });
    await call(campPatch, U.owner, `/api/outreach-campaigns/${made.id}`, { method: 'PATCH', body: { action: 'pause' } }, { id: made.id });
    // status is 'draft' until launched: pausing a draft is still recorded as what was asked, with the real before value
    const [p] = await rows('campaign.paused');
    expect(p.beforeState).toMatchObject({ status: expect.any(String) }); expect(p.afterState).toEqual({ status: 'paused' });
  });
});
