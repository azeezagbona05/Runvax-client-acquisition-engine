import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, addNote, updateLead, type Actor } from '@/lib/crm/core/service';
import { createTask, updateTask } from '@/lib/crm/core/tasks';
import { createOpportunity, updateOpportunity, listPipelines } from '@/lib/crm/core/pipeline';
import { emailActivity } from '@/lib/crm/core/emails';
import { dashboard } from '@/lib/crm/metrics/metrics';
import { drillDown } from '@/lib/crm/metrics/drill';
import { exportReport } from '@/lib/crm/metrics/reports';

let ORG = '', OTHER = '';
const U = 'er_owner', AG = 'er_agent';
const admin = (o = ORG): Actor => ({ orgId: o, userId: U, role: 'admin' });
const agent = (): Actor => ({ orgId: ORG, userId: AG, role: 'agent' });
const clean = async () => {
  await prisma.outreachCampaign.deleteMany({ where: { userId: { in: [U, AG] } } });
  await prisma.organization.deleteMany({ where: { slug: { in: ['er-main', 'er-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: [U, AG] } } });
};

beforeAll(async () => {
  await clean();
  for (const id of [U, AG]) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: U } })).id;
  ORG = await mk('er-main'); OTHER = await mk('er-other');
  for (const [orgId, userId, role] of [[ORG, U, 'admin'], [ORG, AG, 'agent'], [OTHER, U, 'admin']]) await prisma.membership.create({ data: { orgId, userId, role, status: 'active' } });

  const ann = await recordEnquiry(ORG, { name: 'Ann', email: 'ann@er.test', source: 'website_form' });
  const c = await prisma.outreachCampaign.create({ data: { userId: U, orgId: ORG, name: 'Spring', subject: 'Hello', body: 'b' } });
  const now = new Date();
  const lead = (email: string, extra: object) => prisma.outreachLead.create({ data: { campaignId: c.id, userId: U, orgId: ORG, email, token: `er-${email}`, ...extra } });
  await lead('ann@er.test', { status: 'sent', sentAt: now, openedAt: now, clickedAt: now, repliedAt: now });
  await lead('b@er.test', { status: 'sent', sentAt: now, followUpsSent: 1 });
  await lead('c@er.test', { status: 'failed', sentAt: now, error: 'Bounced: no such user' });
  await lead('d@er.test', { status: 'failed', error: 'SMTP refused' });
  await lead('e@er.test', { status: 'queued' });
  // Another organization's campaign by the same person must never appear here.
  const o = await prisma.outreachCampaign.create({ data: { userId: U, orgId: OTHER, name: 'Elsewhere', subject: 's', body: 'b' } });
  await prisma.outreachLead.create({ data: { campaignId: o.id, userId: U, orgId: OTHER, email: 'z@er.test', token: 'er-z', status: 'sent', sentAt: now } });

  const au = await prisma.crmAutomation.create({ data: { orgId: ORG, kind: 'followup', name: 'Chase', trigger: 'lead_created', status: 'active', stopOn: [] } });
  const run = await prisma.crmAutomationRun.create({ data: { orgId: ORG, automationId: au.id, contactId: ann.contactId, refKey: 'er', nextAt: now } });
  const send = (stepPosition: number, status: string, sentAt: Date | null) => prisma.crmAutomationSend.create({ data: { orgId: ORG, runId: run.id, contactId: ann.contactId, stepPosition, status, sentAt, toEmail: 'ann@er.test', subject: 'Still keen?', body: 'b' } });
  await send(0, 'sent', now); await send(1, 'pending_approval', null);

  await addNote(admin(), ann.contactId, 'Spoke on the phone');
  const t = await createTask(admin(), { contactId: ann.contactId, title: 'Ring' });
  await updateTask(admin(), t.id, { done: true });
  await updateLead(admin(), ann.leadId, { qualification: 'hot' });
  const stages = (await listPipelines(admin()))[0].stages;
  const deal = await createOpportunity(admin(), { contactId: ann.contactId, title: 'Site', value: 900, leadId: ann.leadId });
  await updateOpportunity(admin(), deal.id, { stageId: stages.find((s) => s.kind === 'won')!.id });
  await createOpportunity(admin(), { contactId: ann.contactId, title: 'Care plan', value: 100 });
});
afterAll(clean);

describe('email activity', () => {
  it('combines campaigns and automated messages, for this organization only', async () => {
    const r = await emailActivity(admin(), {});
    expect(r.total).toBe(7);
    expect(r.stats).toEqual({ waiting: 1, queued: 1, sent: 4, failed: 1, bounced: 1, skipped: 0, campaignSent: 3, opened: 1, clicked: 1, replied: 1 });
    expect(r.rows.some((x) => x.to === 'z@er.test')).toBe(false);
    expect(r.rows.find((x) => x.to === 'ann@er.test' && x.kind === 'campaign')!.contactId).toBeTruthy();
    expect(r.rows.find((x) => x.kind === 'automation')!.opened).toBeNull();
  });
  it('filters by status, type and words while keeping the totals', async () => {
    const sent = await emailActivity(admin(), { status: 'sent' });
    expect(sent.total).toBe(4); expect(sent.stats.bounced).toBe(1);
    expect((await emailActivity(admin(), { status: 'bounced' })).rows.map((x) => x.to)).toEqual(['c@er.test']);
    expect((await emailActivity(admin(), { kind: 'automation' })).total).toBe(2);
    expect((await emailActivity(admin(), { q: 'spring' })).total).toBe(5);
    expect((await emailActivity(admin(), { preset: 'last_month' })).total).toBe(0);
  });
  it('hides other people\'s campaign recipients from an agent', async () => {
    expect((await emailActivity(agent(), { kind: 'campaign' })).total).toBe(0);
  });
  it('exports for managers', async () => {
    await expect(exportReport(agent(), 'email_activity', {})).rejects.toThrow(/managers/);
    const csv = (await exportReport(admin(), 'email_activity', {})).csv;
    expect(csv.trim().split(/\r?\n/)).toHaveLength(8); expect(csv).toContain('not tracked');
  });
});

describe('reports', () => {
  it('count pipeline, email, customer and activity figures', async () => {
    const d = await dashboard(admin(), { preset: '30d' });
    const v = (id: string) => d.groups.flatMap((g) => g.metrics).find((x) => x.id === id)!.value;
    expect([v('dealsCreated'), v('dealsWon'), v('dealsLost'), v('dealsOpen'), v('winRate'), v('wonValue_USD'), v('openValue_USD')]).toEqual([2, 1, 0, 1, 100, 900, 100]);
    expect([v('mailSent'), v('openRate'), v('mailBounced'), v('mailDelivered')]).toEqual([4, 33.3, 1, null]);
    expect([v('newCustomers'), v('tasksDone')]).toEqual([1, 1]);
    expect(d.breakdowns.leadQualification).toEqual([{ key: 'hot', count: 1 }]);
    expect(d.breakdowns.wonBySource).toEqual([{ key: 'website_form', count: 1 }]);
    expect(d.team!.find((t) => t.userId === U)).toMatchObject({ tasksDone: 1, dealsWon: 1 });
  });
  it('drill down to exactly as many records as each figure says', async () => {
    const d = await dashboard(admin(), { preset: '30d' });
    const drillable = d.groups.flatMap((g) => g.metrics).filter((x) => x.drill);
    expect(drillable.length).toBeGreaterThan(10);
    for (const x of drillable.filter((m) => m.unit === 'count')) expect([x.id, (await drillDown(admin(), x.drill!, { preset: '30d' })).total]).toEqual([x.id, x.value]);
    for (const [key, rows] of [['leadSource', d.breakdowns.leadSources], ['leadStatus', d.breakdowns.leadStatus], ['qualification', d.breakdowns.leadQualification], ['activityKind', d.breakdowns.activityByKind]] as const)
      for (const b of rows) expect((await drillDown(admin(), `${key}:${b.key}`, { preset: '30d' })).total).toBe(b.count);
  });
  it('keep other organizations and unknown figures out', async () => {
    expect((await drillDown(admin(OTHER), 'leads', {})).total).toBe(0);
    await expect(drillDown(admin(), 'passwords', {})).rejects.toThrow(/Unknown/);
  });
});
