import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, listLeads, bulkUpdateLeads, updateLead, type Actor } from '@/lib/crm/core/service';
import { listContacts, bulkUpdateContacts, updateContact, createField } from '@/lib/crm/core/queries';

let ORG = '', OTHER = '';
const manager = (o = ORG): Actor => ({ orgId: o, userId: 'lc_mgr', role: 'manager' });
const agent = (): Actor => ({ orgId: ORG, userId: 'lc_agent', role: 'agent' });
const days = (n: number) => new Date(Date.now() + n * 86_400_000);

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['lc-main', 'lc-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: ['lc_mgr', 'lc_agent'] } } });
  for (const id of ['lc_mgr', 'lc_agent']) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: 'lc_mgr' } })).id;
  ORG = await mk('lc-main'); OTHER = await mk('lc-other');
  for (const [userId, role] of [['lc_mgr', 'manager'], ['lc_agent', 'agent']]) await prisma.membership.create({ data: { orgId: ORG, userId, role, status: 'active' } });
  await recordEnquiry(ORG, { name: 'Ann', email: 'ann@lc.test', source: 'manual' });
  await recordEnquiry(ORG, { name: 'Ben', email: 'ben@lc.test', source: 'website_form', tags: 'vip' });
  await recordEnquiry(OTHER, { name: 'Zed', email: 'zed@lc.test' });
});

const lead = async (email: string) => (await prisma.crmLead.findFirstOrThrow({ where: { orgId: ORG, contact: { emailNorm: email } } }));
const contact = async (email: string) => prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: email } });

describe('lead views', () => {
  it('counts each view and finds the ones due a follow-up', async () => {
    await updateLead(manager(), (await lead('ann@lc.test')).id, { status: 'contacted', nextActionAt: days(-1) });
    const all = await listLeads(manager(), {});
    expect(all.counts).toMatchObject({ all: 2, new: 1, contacted: 1, follow_up: 1 });
    expect((await listLeads(manager(), { status: 'follow_up' })).leads.map((l) => l.contact.name)).toEqual(['Ann']);
    expect((await listLeads(manager(), { tag: 'VIP' })).leads.map((l) => l.contact.name)).toEqual(['Ben']);
  });
  it('tags in bulk without losing tags, and never reaches another organization', async () => {
    const theirs = await prisma.crmLead.findFirstOrThrow({ where: { orgId: OTHER } });
    const r = await bulkUpdateLeads(manager(), [(await lead('ben@lc.test')).id, theirs.id], { addTag: 'Spring Offer' });
    expect(r).toEqual({ updated: 1, skipped: 1 });
    expect((await contact('ben@lc.test')).tags).toEqual(['vip', 'spring-offer']);
  });
  it('conversion keeps the history and makes the person a customer', async () => {
    const before = await prisma.crmInteraction.count({ where: { contactId: (await contact('ben@lc.test')).id } });
    await updateLead(manager(), (await lead('ben@lc.test')).id, { status: 'converted' });
    const c = await contact('ben@lc.test');
    expect(c.status).toBe('customer'); expect(c.convertedAt).not.toBeNull();
    expect(await prisma.crmInteraction.count({ where: { contactId: c.id } })).toBeGreaterThan(before);
    expect((await listContacts(manager(), { view: 'active' })).contacts.map((x) => x.name)).toEqual(['Ben']);
  });
});

describe('archive', () => {
  it('is for managers, hides the contact, and can be undone', async () => {
    const id = (await contact('ann@lc.test')).id;
    await expect(bulkUpdateContacts(agent(), [id], { archive: true })).rejects.toThrow(/managers/);
    await expect(listContacts(agent(), { view: 'archived' })).rejects.toThrow(/managers/);
    expect((await listContacts(agent(), {})).counts.archived).toBeUndefined();
    expect(await bulkUpdateContacts(manager(), [id], { archive: true })).toEqual({ updated: 1, skipped: 0 });
    expect((await listContacts(manager(), {})).total).toBe(1);
    expect((await listContacts(manager(), { view: 'archived' })).contacts.map((c) => c.name)).toEqual(['Ann']);
    expect((await listLeads(manager(), {})).counts.all).toBe(1);
    await bulkUpdateContacts(manager(), [id], { archive: false });
    expect((await listContacts(manager(), {})).total).toBe(2);
  });
  it('brings an archived person back when they get in touch again', async () => {
    const id = (await contact('ann@lc.test')).id;
    await bulkUpdateContacts(manager(), [id], { archive: true });
    const r = await recordEnquiry(ORG, { email: 'ann@lc.test', source: 'website_form' });
    expect(r.contactId).toBe(id);
    expect((await contact('ann@lc.test')).deletedAt).toBeNull();
  });
  it('cannot archive another organization\'s contact', async () => {
    const theirs = await prisma.crmContact.findFirstOrThrow({ where: { orgId: OTHER } });
    expect(await bulkUpdateContacts(manager(), [theirs.id], { archive: true })).toEqual({ updated: 0, skipped: 1 });
  });
});

describe('custom fields', () => {
  it('saves a value and clears it when emptied', async () => {
    await createField({ ...manager(), role: 'admin' }, { entity: 'contact', label: 'Plan', type: 'text' });
    const id = (await contact('ben@lc.test')).id;
    const key = (await prisma.crmCustomField.findFirstOrThrow({ where: { orgId: ORG } })).key;
    await updateContact(manager(), id, { custom: { [key]: 'Gold' } });
    expect((await contact('ben@lc.test')).custom).toEqual({ [key]: 'Gold' });
    await updateContact(manager(), id, { custom: { [key]: '' } });
    expect((await contact('ben@lc.test')).custom).toEqual({});
  });
});
