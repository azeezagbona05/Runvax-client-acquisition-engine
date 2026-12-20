import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, mergeContacts, type Actor } from '@/lib/crm/core/service';
import { listPipelines, savePipeline, archivePipeline, saveStage, moveStage, deleteStage, createOpportunity, updateOpportunity, deleteOpportunity, getOpportunity, listOpportunities, openPipeline } from '@/lib/crm/core/pipeline';
import { createTask } from '@/lib/crm/core/tasks';
import { contactProfile } from '@/lib/crm/core/profile';
import { saveCompany, getCompany, linkContactToCompany } from '@/lib/crm/core/queries';

let ORG = '', OTHER = '', ANN = '', BEN = '', LEAD = '';
const U = 'pl_owner', AG = 'pl_agent';
const admin = (o = ORG): Actor => ({ orgId: o, userId: U, role: 'admin' });
const agent = (): Actor => ({ orgId: ORG, userId: AG, role: 'agent' });
const stage = async (name: string) => (await listPipelines(admin()))[0].stages.find((s) => s.name === name)!.id;

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['pl-main', 'pl-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: [U, AG] } } });
  for (const id of [U, AG]) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: U } })).id;
  ORG = await mk('pl-main'); OTHER = await mk('pl-other');
  for (const [userId, role] of [[U, 'admin'], [AG, 'agent']]) await prisma.membership.create({ data: { orgId: ORG, userId, role, status: 'active' } });
  const a = await recordEnquiry(ORG, { name: 'Ann', email: 'ann@pl.test', source: 'website_form' }), b = await recordEnquiry(ORG, { name: 'Ben', email: 'ben@pl.test' });
  ANN = a.contactId; LEAD = a.leadId; BEN = b.contactId;
});

describe('pipelines', () => {
  it('start with one ordinary pipeline, once', async () => {
    const [x, y] = await Promise.all([listPipelines(admin()), listPipelines(admin())]);
    expect(x).toHaveLength(1); expect(y).toHaveLength(1);
    expect(x[0].stages.map((s) => s.name)).toEqual(['New', 'Contacted', 'Proposal', 'Negotiation', 'Won', 'Lost']);
    expect(await prisma.crmPipeline.count({ where: { orgId: ORG } })).toBe(1);
  });
  it('are changed by managers only, and keep a stage of each type', async () => {
    const p = (await listPipelines(admin()))[0];
    await expect(saveStage(agent(), p.id, null, { name: 'X' })).rejects.toThrow(/managers/);
    await expect(saveStage(admin(OTHER), p.id, null, { name: 'X' })).rejects.toThrow(/not found/);
    await expect(deleteStage(admin(), p.id, await stage('Won'))).rejects.toThrow(/at least one/);
    await expect(savePipeline(admin(), p.id, { currency: 'naira' })).rejects.toThrow(/three-letter/);
    await savePipeline(admin(), p.id, { currency: 'ngn' });
    const added = await saveStage(admin(), p.id, null, { name: 'Demo' });
    await moveStage(admin(), p.id, added.id, 'up');
    expect((await listPipelines(admin()))[0].stages.map((s) => s.name)).toEqual(['New', 'Contacted', 'Proposal', 'Negotiation', 'Won', 'Demo', 'Lost']);
    await deleteStage(admin(), p.id, added.id);
    await expect(archivePipeline(admin(), p.id)).rejects.toThrow(/at least one pipeline/);
  });
});

describe('opportunities', () => {
  let id = '';
  it('take the source of the enquiry and appear on the customer and company', async () => {
    const co = (await saveCompany(admin(), null, { name: 'Acme' })).id;
    await linkContactToCompany(admin(), ANN, co);
    id = (await createOpportunity(admin(), { contactId: ANN, title: 'Website', value: '1,500', leadId: LEAD })).id;
    const d = await getOpportunity(admin(), id);
    expect(d.opportunity).toMatchObject({ value: 1500, source: 'website_form', companyName: 'Acme', assigneeId: U, status: 'open' });
    expect((await contactProfile(admin(), ANN)).opportunities.map((o) => [o.title, o.stage, o.currency])).toEqual([['Website', 'New', 'NGN']]);
    expect((await getCompany(admin(), co)).opportunities).toHaveLength(1);
    expect(await openPipeline(admin())).toEqual({ count: 1, values: [{ currency: 'NGN', value: 1500 }] });
    await createTask(admin(), { contactId: ANN, title: 'Send proposal', opportunityId: id });
    expect((await getOpportunity(admin(), id)).tasks).toHaveLength(1);
    await expect(createTask(admin(), { contactId: BEN, title: 'x', opportunityId: id })).rejects.toThrow(/does not belong/);
  });
  it('refuse bad values, other organizations and other people\'s deals', async () => {
    await expect(createOpportunity(admin(), { contactId: ANN, title: 'x', value: '-1' })).rejects.toThrow(/zero or more/);
    await expect(createOpportunity(admin(), { contactId: BEN, title: 'x', leadId: LEAD })).rejects.toThrow(/does not belong/);
    await expect(createOpportunity(admin(OTHER), { contactId: ANN, title: 'x' })).rejects.toThrow(/not found/);
    await expect(getOpportunity(admin(OTHER), id)).rejects.toThrow(/not found/);
    await expect(getOpportunity(agent(), id)).rejects.toThrow(/not found/);
    expect((await listOpportunities(agent(), {})).opportunities).toEqual([]);
    await expect(updateOpportunity({ ...admin(), role: 'viewer' }, id, { title: 'y' })).rejects.toThrow(/read-only/);
  });
  it('record each move, and a win makes the customer', async () => {
    await updateOpportunity(admin(), id, { stageId: await stage('Proposal') });
    await updateOpportunity(admin(), id, { stageId: await stage('Won') });
    const d = await getOpportunity(admin(), id);
    expect(d.opportunity.status).toBe('won'); expect(d.opportunity.closedAt).not.toBeNull();
    expect(d.history.map((h) => h.summary).sort()).toEqual(['Opportunity added: Website (New)', 'Website: New → Proposal', 'Website: Proposal → Won']);
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: ANN } })).status).toBe('customer');
    expect((await prisma.crmLead.findUniqueOrThrow({ where: { id: LEAD } })).status).toBe('converted');
  });
  it('total what is open, won and lost', async () => {
    const lost = (await createOpportunity(admin(), { contactId: BEN, title: 'Logo', value: 200 })).id;
    await updateOpportunity(admin(), lost, { stageId: await stage('Lost'), lostReason: 'Price' });
    await createOpportunity(admin(), { contactId: BEN, title: 'Hosting', value: 50 });
    const r = await listOpportunities(admin(), { status: 'won' });
    expect(r.opportunities.map((o) => o.title)).toEqual(['Website']);
    expect(r.summary).toMatchObject({ open: { count: 1, value: 50 }, won: { count: 1, value: 1500 }, lost: { count: 1, value: 200 }, winRate: 50 });
  });
  it('move with a merged contact, and leave the board when removed', async () => {
    await mergeContacts(admin(), ANN, BEN);
    expect((await contactProfile(admin(), ANN)).opportunities).toHaveLength(3);
    await expect(deleteOpportunity(agent(), id)).rejects.toThrow(/managers/);
    await deleteOpportunity(admin(), id);
    expect((await listOpportunities(admin(), {})).summary.won.count).toBe(0);
  });
  it('do not stop an organization being deleted', async () => {
    await prisma.organization.delete({ where: { id: ORG } });
    expect(await prisma.crmOpportunity.count({ where: { orgId: ORG } })).toBe(0);
  });
});
