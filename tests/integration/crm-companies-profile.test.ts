import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, mergeContacts, logInteraction, type Actor } from '@/lib/crm/core/service';
import { saveCompany, getCompany, linkContactToCompany, updateContact, createField, listContacts } from '@/lib/crm/core/queries';
import { contactProfile } from '@/lib/crm/core/profile';

let ORG = '', OTHER = '', ANN = '', BEN = '', CO = '', OUTSIDER = '';
const admin = (o = ORG): Actor => ({ orgId: o, userId: 'cp_admin', role: 'admin' });
const agent = (): Actor => ({ orgId: ORG, userId: 'cp_agent', role: 'agent' });
const viewer = (): Actor => ({ orgId: ORG, userId: 'cp_agent', role: 'viewer' });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['cp-main', 'cp-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: ['cp_admin', 'cp_agent', 'cp_out'] } } });
  for (const id of ['cp_admin', 'cp_agent', 'cp_out']) await prisma.user.create({ data: { id, name: id, email: `${id}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: 'cp_admin' } })).id;
  ORG = await mk('cp-main'); OTHER = await mk('cp-other'); OUTSIDER = 'cp_out';
  for (const [userId, role] of [['cp_admin', 'admin'], ['cp_agent', 'agent']]) await prisma.membership.create({ data: { orgId: ORG, userId, role, status: 'active' } });
  await recordEnquiry(ORG, { name: 'Ann', email: 'ann@cp.test', source: 'manual' });
  await recordEnquiry(ORG, { name: 'Ben', email: 'ben@cp.test', source: 'manual' });
  const id = async (email: string) => (await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: email } })).id;
  ANN = await id('ann@cp.test'); BEN = await id('ben@cp.test');
  await prisma.crmContact.update({ where: { id: ANN }, data: { assigneeId: 'cp_agent' } });
  await prisma.crmContact.update({ where: { id: BEN }, data: { assigneeId: 'cp_admin' } });
  CO = (await saveCompany(admin(), null, { name: 'Acme' })).id;
  await linkContactToCompany(admin(), ANN, CO, 'Owner');
  await linkContactToCompany(admin(), BEN, CO);
  await logInteraction(prisma, { orgId: ORG, contactId: ANN, kind: 'note', summary: 'ann note' });
  await logInteraction(prisma, { orgId: ORG, contactId: BEN, kind: 'note', summary: 'ben note' });
  await prisma.crmContactTask.create({ data: { orgId: ORG, contactId: BEN, title: 'Call Ben', createdById: 'cp_admin', assigneeId: 'cp_admin' } });
});

describe('company record', () => {
  it('brings together what its people have, only for people the viewer may see', async () => {
    const all = await getCompany(admin(), CO);
    expect(all.company.contacts).toHaveLength(2);
    expect(all.tasks.map((t) => t.title)).toEqual(['Call Ben']);
    const mine = await getCompany(agent(), CO);
    expect(mine.company.contacts.map((c) => c.contactId)).toEqual([ANN]);
    expect(mine.tasks).toEqual([]);
    expect(mine.activity.some((x) => x.summary === 'ben note')).toBe(false);
    expect(mine.activity.some((x) => x.summary === 'ann note')).toBe(true);
  });
  it('is not visible to, or changeable from, another organization', async () => {
    await expect(getCompany(admin(OTHER), CO)).rejects.toThrow(/not found/);
    await expect(saveCompany(admin(OTHER), CO, { notes: 'x' })).rejects.toThrow(/not found/);
    await expect(linkContactToCompany(admin(OTHER), ANN, CO)).rejects.toThrow();
  });
  it('has an owner who must belong to the organization', async () => {
    await expect(saveCompany(admin(), CO, { assigneeId: OUTSIDER })).rejects.toThrow(/not in this organization/);
    await expect(saveCompany(agent(), CO, { assigneeId: 'cp_admin' })).rejects.toThrow(/only assign to yourself/);
    await expect(saveCompany(viewer(), CO, { notes: 'x' })).rejects.toThrow(/read-only/);
    expect((await saveCompany(admin(), CO, { assigneeId: 'cp_agent' })).assigneeId).toBe('cp_agent');
    expect((await saveCompany(admin(), CO, { assigneeId: '' })).assigneeId).toBeNull();
  });
  it('keeps other custom fields when one changes, and clears an emptied one', async () => {
    await createField(admin(), { entity: 'company', label: 'Size', type: 'text' });
    await createField(admin(), { entity: 'company', label: 'Region', type: 'text' });
    await saveCompany(admin(), CO, { custom: { size: '10' } });
    expect((await saveCompany(admin(), CO, { custom: { region: 'North' } })).custom).toEqual({ size: '10', region: 'North' });
    expect((await saveCompany(admin(), CO, { custom: { size: '' } })).custom).toEqual({ region: 'North' });
  });
});

describe('customer profile', () => {
  it('records status and owner changes and keeps an address through a merge', async () => {
    await updateContact(admin(), ANN, { status: 'customer', assigneeId: 'cp_admin' });
    await updateContact(admin(), BEN, { address: '1 High Street' });
    const before = await contactProfile(admin(), ANN);
    expect(before.timeline.filter((t) => t.kind === 'status_change').map((t) => t.summary).sort()).toEqual(['Assigned to cp_admin', 'Status: lead → customer']);
    await mergeContacts(admin(), ANN, BEN);
    const after = await contactProfile(admin(), ANN);
    expect(after.contact.address).toBe('1 High Street');
    expect(after.followUps).toEqual([]);
  });
});

describe('search', () => {
  it('does not treat the digits in a name as a phone number', async () => {
    await prisma.crmContact.create({ data: { orgId: ORG, name: 'Room 7', email: 'room7@cp.test' } });
    await prisma.crmContact.update({ where: { id: ANN }, data: { phone: '0807 111', phoneNorm: '0807111' } });
    expect((await listContacts(admin(), { q: 'Room 7' })).contacts.map((c) => c.name)).toEqual(['Room 7']);
    expect((await listContacts(admin(), { q: '0807 111' })).contacts.map((c) => c.id)).toEqual([ANN]);
  });
});
