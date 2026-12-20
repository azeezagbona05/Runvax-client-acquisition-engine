import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, updateLead, type Actor } from '@/lib/crm/core/service';
import { createTask, updateTask, listTasks, scheduledFollowUps } from '@/lib/crm/core/tasks';
import { runAction, decideSend } from '@/lib/crm/automation/service';

let ORG = '', OTHER = '', ANN = '', BEN = '', ANN_LEAD = '', RUN = '', SEND = '';
const U = 'tf_owner', AG = 'tf_agent';
const manager = (o = ORG): Actor => ({ orgId: o, userId: U, role: 'manager' });
const agent = (): Actor => ({ orgId: ORG, userId: AG, role: 'agent' });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['tf-main', 'tf-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: [U, AG] } } });
  for (const id of [U, AG]) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: U } })).id;
  ORG = await mk('tf-main'); OTHER = await mk('tf-other');
  for (const [userId, role] of [[U, 'manager'], [AG, 'agent']]) await prisma.membership.create({ data: { orgId: ORG, userId, role, status: 'active' } });
  const a = await recordEnquiry(ORG, { name: 'Ann', email: 'ann@tf.test' }), b = await recordEnquiry(ORG, { name: 'Ben', email: 'ben@tf.test' });
  ANN = a.contactId; ANN_LEAD = a.leadId; BEN = b.contactId;
  await prisma.crmContact.update({ where: { id: BEN }, data: { assigneeId: U } });
  await updateLead(manager(), ANN_LEAD, { nextAction: 'Send quote', nextActionAt: new Date(Date.now() + 86_400_000).toISOString() });
  const au = await prisma.crmAutomation.create({ data: { orgId: ORG, kind: 'followup', name: 'Quote chase', trigger: 'lead_created', status: 'active', stopOn: [], steps: { create: [0, 1].map((position) => ({ orgId: ORG, position, delayMinutes: 60, mode: 'template', subject: 's', body: 'b' })) } } });
  RUN = (await prisma.crmAutomationRun.create({ data: { orgId: ORG, automationId: au.id, contactId: BEN, refKey: 'x' } })).id;
  SEND = (await prisma.crmAutomationSend.create({ data: { orgId: ORG, runId: RUN, contactId: BEN, stepPosition: 0, status: 'pending_approval', toEmail: 'ben@tf.test', subject: 's', body: 'b' } })).id;
});

describe('task details', () => {
  it('keeps description, priority, enquiry and origin, and can be filtered', async () => {
    const t = await createTask(manager(), { contactId: ANN, title: 'Ring Ann', description: 'About the quote', priority: 'high', leadId: ANN_LEAD, source: 'conversation' });
    expect(t).toMatchObject({ priority: 'high', leadId: ANN_LEAD, source: 'conversation' });
    await updateTask(manager(), t.id, { notes: 'Left a message' });
    const found = await listTasks(manager(), { view: 'upcoming', priority: 'high', q: 'quote' });
    expect(found.tasks.map((x) => [x.title, x.notes])).toEqual([['Ring Ann', 'Left a message']]);
    expect((await listTasks(manager(), { view: 'upcoming', priority: 'low' })).tasks).toEqual([]);
    await expect(updateTask(manager(), t.id, { priority: 'urgent' })).rejects.toThrow(/priority/);
    await expect(updateTask(manager(OTHER), t.id, { notes: 'x' })).rejects.toThrow(/not found/);
  });
  it('will not attach another customer\'s enquiry, or trust a made-up origin', async () => {
    await expect(createTask(manager(), { contactId: BEN, title: 'x', leadId: ANN_LEAD })).rejects.toThrow(/does not belong/);
    expect((await createTask(manager(), { contactId: BEN, title: 'y', source: 'robot' })).source).toBe('manual');
  });
});

describe('scheduled follow-ups', () => {
  it('lists automated sequences and noted next steps, limited to what the person may see', async () => {
    const all = await scheduledFollowUps(manager());
    expect(all.runs.map((r) => r.id)).toEqual([RUN]);
    expect(all.leads.map((l) => l.nextAction)).toEqual(['Send quote']);
    expect((await scheduledFollowUps(agent())).runs).toEqual([]);
    expect(await scheduledFollowUps(manager(OTHER))).toEqual({ runs: [], leads: [] });
  });
  it('still moves on when a message is skipped while paused', async () => {
    await runAction(manager(), RUN, 'pause');
    expect((await scheduledFollowUps(manager())).runs[0].status).toBe('paused');
    await decideSend(manager(), SEND, { action: 'reject' });
    await runAction(manager(), RUN, 'resume');
    const run = await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: RUN } });
    expect(run).toMatchObject({ status: 'active', currentStep: 1 });
    expect(run.nextAt).not.toBeNull();
  });
});
