import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { createTask, listTasks, updateTask } from '@/lib/crm/core/tasks';
import { overview } from '@/lib/crm/core/overview';
import { contactProfile } from '@/lib/crm/core/profile';
import { mergeContacts, type Actor } from '@/lib/crm/core/service';
import { updateContact } from '@/lib/crm/core/queries';
import { saveSettings } from '@/lib/crm/scheduling/config';

let ORG = '', OTHER = '';
const manager = (o = ORG): Actor => ({ orgId: o, userId: 'ot_mgr', role: 'manager' });
const agent = (): Actor => ({ orgId: ORG, userId: 'ot_agent', role: 'agent' });
const viewer = (): Actor => ({ orgId: ORG, userId: 'ot_view', role: 'viewer' });
const days = (n: number) => new Date(Date.now() + n * 86_400_000);
let open = '', peer = '', other = '';

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['ot-main', 'ot-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: ['ot_mgr', 'ot_agent', 'ot_view', 'ot_peer'] } } });
  for (const id of ['ot_mgr', 'ot_agent', 'ot_view', 'ot_peer']) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: 'ot_mgr' } })).id;
  ORG = await mk('ot-main'); OTHER = await mk('ot-other');
  for (const [userId, role] of [['ot_mgr', 'manager'], ['ot_agent', 'agent'], ['ot_peer', 'agent']]) await prisma.membership.create({ data: { orgId: ORG, userId, role, status: 'active' } });
  await saveSettings(manager(), { timezone: 'Africa/Lagos' });
  const c = (orgId: string, name: string, assigneeId: string | null = null) => prisma.crmContact.create({ data: { orgId, name, assigneeId } });
  open = (await c(ORG, 'Open Person')).id; peer = (await c(ORG, 'Peer Person', 'ot_peer')).id; other = (await c(OTHER, 'Elsewhere')).id;
  await prisma.crmLead.create({ data: { orgId: ORG, contactId: open, status: 'new', source: 'website_form' } });
  await prisma.crmLead.create({ data: { orgId: ORG, contactId: peer, status: 'contacted', source: 'manual', nextActionAt: days(-1), nextAction: 'Send quote' } });
  await prisma.crmLead.create({ data: { orgId: OTHER, contactId: other, status: 'new' } });
});

describe('tasks', () => {
  it('sorts into due today, upcoming, overdue and completed, and logs the history', async () => {
    const late = await createTask(manager(), { contactId: open, title: 'Call back', dueAt: days(-2).toISOString() });
    await createTask(manager(), { contactId: open, title: 'Today', dueAt: new Date().toISOString() });
    await createTask(manager(), { contactId: open, title: 'Later', dueAt: days(3).toISOString(), assigneeId: 'ot_agent' });
    await createTask(manager(), { contactId: peer, title: 'Peer job', dueAt: days(-2).toISOString() });
    expect((await listTasks(manager(), { view: 'overdue' })).counts).toEqual({ due: 1, upcoming: 1, overdue: 2, done: 0 });
    await updateTask(manager(), late.id, { done: true });
    expect((await listTasks(manager(), { view: 'done' })).tasks.map((t) => t.title)).toEqual(['Call back']);
    expect(await prisma.crmInteraction.count({ where: { orgId: ORG, contactId: open, kind: 'task' } })).toBe(4);
    await updateTask(manager(), late.id, { done: false });
    expect((await listTasks(manager(), {})).counts.done).toBe(0);
  });
  it('keeps organizations apart and follows the role rules', async () => {
    await expect(createTask(manager(), { contactId: other, title: 'x' })).rejects.toThrow(/not found/);
    await expect(createTask(viewer(), { contactId: open, title: 'x' })).rejects.toThrow(/read-only/);
    await expect(createTask(agent(), { contactId: peer, title: 'x' })).rejects.toThrow(/not found/);
    await expect(createTask(agent(), { contactId: open, title: 'x', assigneeId: 'ot_peer' })).rejects.toThrow(/yourself/);
    await expect(createTask(manager(), { contactId: open, title: 'x', assigneeId: 'nobody' })).rejects.toThrow(/organization/);
    await expect(createTask(manager(), { contactId: open, title: '  ' })).rejects.toThrow(/needs doing/);
    expect((await listTasks(agent(), { view: 'overdue' })).tasks.map((t) => t.title)).toEqual(['Call back']);
    const t = (await listTasks(manager(), { view: 'overdue' })).tasks[0];
    await expect(updateTask(manager(OTHER), t.id, { done: true })).rejects.toThrow(/not found/);
  });
});

describe('overview', () => {
  it('counts this organization only and lists what needs doing', async () => {
    const o = await overview(manager(), { preset: '30d' });
    expect(o.metrics.enquiries.value).toBe(2); expect(o.metrics.activeLeads.value).toBe(2); expect(o.metrics.converted.value).toBe(0);
    expect(o.metrics.contacts.value).toBe(2); expect(o.metrics.upcoming.value).toBe(0);
    expect(o.performance.tasksDone).toEqual({ done: 0, due: 3 }); expect(o.performance.leadConversion).toBe(0);
    expect(o.performance.leadsPerDay.reduce((n, x) => n + x.count, 0)).toBe(2);
    const by = Object.fromEntries(o.attention.map((a) => [a.id, a.count]));
    expect(by).toEqual({ new: 1, tasks: 2, follow: 1 });
    expect(o.sources.map((s) => s.key).sort()).toEqual(['manual', 'website_form']);
    expect(o.activity.every((x) => x.contact !== 'Elsewhere')).toBe(true);
  });
  it('limits an agent to their own and unassigned customers', async () => {
    const o = await overview(agent(), {});
    expect(o.scope).toBe('mine'); expect(o.metrics.enquiries.value).toBe(1);
    expect(o.attention.find((a) => a.id === 'follow')).toBeUndefined();
  });
  it('counts a manual change to customer as a conversion', async () => {
    await updateContact(manager(), open, { status: 'customer' });
    expect((await overview(manager(), {})).metrics.converted.value).toBe(1);
  });
});

describe('customer profile', () => {
  it('gathers history, refuses what the person may not see, and keeps it all through a merge', async () => {
    await expect(contactProfile(agent(), peer)).rejects.toThrow(/not found/);
    await expect(contactProfile(manager(OTHER), open)).rejects.toThrow(/not found/);
    await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: peer, status: 'confirmed', startsAt: days(2), endsAt: days(2) } });
    await prisma.crmConversation.create({ data: { orgId: ORG, contactId: peer, chatId: `ot-${Date.now()}`, agentId: 'a', channel: 'web' } });
    await mergeContacts(manager(), open, peer);
    const p = await contactProfile(manager(), open);
    expect(p.appointments).toHaveLength(1); expect(p.conversations).toHaveLength(1);
    expect(p.tasks.map((t) => t.title)).toContain('Peer job');
  });
});
