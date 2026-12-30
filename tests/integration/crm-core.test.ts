import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

let uid = 'cc_owner';
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: uid }), requireUser: async () => ({ ok: true, userId: uid }) }));

import { prisma } from '@/lib/prisma';
import { recordEnquiry, resolveContact, mergeContacts, updateLead, contactTimeline, listLeads, bulkUpdateLeads, CrmError, type Actor } from '@/lib/crm/core/service';
import { importContacts, exportCsv, createField, listDuplicates, crmSummary, listContacts, updateContact } from '@/lib/crm/core/queries';
import * as leadsRoute from '@/app/api/crm-core/leads/route';
import * as fieldsRoute from '@/app/api/crm-core/fields/route';
import * as dupRoute from '@/app/api/crm-core/duplicates/route';
import * as contactsRoute from '@/app/api/crm-core/contacts/route';
import * as companiesRoute from '@/app/api/crm-core/companies/route';

const USERS = ['cc_owner', 'cc_manager', 'cc_agent', 'cc_agent2', 'cc_viewer', 'cc_other'];
let ORG = '', OTHER = '';
const act = (userId: string, role: Actor['role'], orgId = ORG): Actor => ({ orgId, userId, role });
const owner = () => act('cc_owner', 'owner'), manager = () => act('cc_manager', 'manager'), agent = () => act('cc_agent', 'agent'), viewer = () => act('cc_viewer', 'viewer');
const req = (url: string, init?: RequestInit) => new NextRequest('http://x' + url, init as never);
const json = (b: unknown, m = 'POST') => ({ method: m, headers: { 'content-type': 'application/json', 'x-org-id': ORG }, body: JSON.stringify(b) });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['cc-main', 'cc-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: USERS } } });
  for (const id of USERS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  const mk = async (slug: string, members: [string, string][]) => {
    const o = await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: members[0][0] } });
    for (const [userId, role] of members) await prisma.membership.create({ data: { orgId: o.id, userId, role } });
    return o.id;
  };
  ORG = await mk('cc-main', [['cc_owner', 'owner'], ['cc_manager', 'manager'], ['cc_agent', 'agent'], ['cc_agent2', 'agent'], ['cc_viewer', 'viewer']]);
  OTHER = await mk('cc-other', [['cc_other', 'owner']]);
});

describe('identity: one person, one contact', () => {
  it('the same person via email, then phone written differently, is one contact', async () => {
    const a = await resolveContact(ORG, { name: 'Ada Obi', email: 'Ada@Clinic.test' });
    const b = await resolveContact(ORG, { email: ' ada@clinic.test ' });
    // Typed by the public, a further phone is shown to the team but does not become hers; added by a team member, it does.
    await resolveContact(ORG, { email: 'ada@clinic.test', phone: '0803 123 4567' });
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: a.contact.id } })).phoneNorm).toBeNull(); expect(await prisma.crmInteraction.count({ where: { contactId: a.contact.id, summary: { contains: '2348031234567' } } })).toBe(1);
    const c = await resolveContact(ORG, { name: 'Ada Obi', email: 'ada@clinic.test', phone: '0803 123 4567', actorId: 'cc_owner' });
    const d = await resolveContact(ORG, { phone: '+234 803 123 4567' });
    expect(a.created).toBe(true);
    expect([b.created, c.created, d.created]).toEqual([false, false, false]);
    expect(new Set([a.contact.id, b.contact.id, c.contact.id, d.contact.id]).size).toBe(1);
  });
  it('never overwrites existing data with what a visitor types', async () => {
    const a = await resolveContact(ORG, { name: 'Keep Me', email: 'keep@x.test' });
    await resolveContact(ORG, { name: 'Attacker', email: 'keep@x.test' });
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: a.contact.id } })).name).toBe('Keep Me');
  });
  it('concurrent first contacts from the same person create exactly one record', async () => {
    const rs = await Promise.all(Array.from({ length: 6 }, () => resolveContact(ORG, { name: 'Race', email: 'race@x.test' })));
    expect(new Set(rs.map((r) => r.contact.id)).size).toBe(1);
    expect(rs.filter((r) => r.created)).toHaveLength(1);
    expect(await prisma.crmContact.count({ where: { orgId: ORG, emailNorm: 'race@x.test' } })).toBe(1);
  });
  it('queues, but does not merge, an email/phone conflict and a same-name-only match', async () => {
    const e = await resolveContact(ORG, { name: 'Conflict One', email: 'c1@x.test' });
    const p = await resolveContact(ORG, { name: 'Conflict Two', phone: '08055550001' });
    const r = await resolveContact(ORG, { email: 'c1@x.test', phone: '08055550001' });
    expect(r.contact.id).toBe(e.contact.id);
    expect(await prisma.crmContact.findUnique({ where: { id: p.contact.id } })).toMatchObject({ deletedAt: null });
    const n1 = await resolveContact(ORG, { name: 'Same Name Person', email: 'sn1@x.test' });
    const n2 = await resolveContact(ORG, { name: 'Same Name Person', email: 'sn2@x.test' });
    expect(n1.contact.id).not.toBe(n2.contact.id);
    const d = await listDuplicates(manager());
    expect(d.map((x) => x.reason)).toEqual(expect.arrayContaining(['email_phone_conflict', 'same_name']));
  });
  it('the same email in another organization is a separate contact', async () => {
    const x = await resolveContact(OTHER, { name: 'Ada', email: 'ada@clinic.test' });
    const mine = await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: 'ada@clinic.test' } });
    expect(x.contact.id).not.toBe(mine.id);
  });
});

describe('enquiries and history', () => {
  it('five chats from one person are one lead with five timeline entries; same chat id twice is idempotent', async () => {
    let leadId = '';
    for (let i = 0; i < 5; i++) { const r = await recordEnquiry(ORG, { name: 'Chidi', email: 'chidi@x.test', source: 'ai_receptionist', service: 'Cleaning', message: `message ${i}` }); leadId ||= r.leadId; expect(r.leadId).toBe(leadId); }
    expect(await prisma.crmLead.count({ where: { orgId: ORG, contact: { emailNorm: 'chidi@x.test' } } })).toBe(1);
    const a = await recordEnquiry(ORG, { email: 'sam@x.test', source: 'website_chat', sourceRef: 'chat_1' });
    const b = await recordEnquiry(ORG, { email: 'sam@x.test', source: 'website_chat', sourceRef: 'chat_1' });
    expect(b.leadId).toBe(a.leadId); expect(b.createdLead).toBe(false);
    const t = await contactTimeline(owner(), a.contactId);
    expect(t.timeline.length).toBeGreaterThanOrEqual(1);
  });
  it('converting a lead makes the contact a customer and keeps the whole history', async () => {
    const r = await recordEnquiry(ORG, { name: 'Conv', email: 'conv@x.test', source: 'manual' });
    await updateLead(agent(), r.leadId, { status: 'contacted' });
    await updateLead(agent(), r.leadId, { status: 'converted' });
    const t = await contactTimeline(owner(), r.contactId);
    expect(t.contact.status).toBe('customer');
    expect(t.timeline.filter((x) => x.kind === 'status_change')).toHaveLength(2);
  });
  it('rejects bad values and assignees from outside the organization', async () => {
    const r = await recordEnquiry(ORG, { email: 'bad@x.test' });
    await expect(updateLead(agent(), r.leadId, { status: 'nonsense' })).rejects.toBeInstanceOf(CrmError);
    await expect(updateLead(manager(), r.leadId, { assigneeId: 'cc_other' })).rejects.toThrow(/not in this organization/);
  });
});

describe('roles and tenancy', () => {
  it('viewers cannot write; agents see only theirs and unassigned; agents cannot assign to others', async () => {
    const mine = await recordEnquiry(ORG, { email: 'mine@x.test', assigneeId: 'cc_agent' });
    const theirs = await recordEnquiry(ORG, { email: 'theirs@x.test' });
    await prisma.crmContact.update({ where: { id: theirs.contactId }, data: { assigneeId: 'cc_agent2' } });
    await expect(updateLead(viewer(), mine.leadId, { status: 'contacted' })).rejects.toThrow(/read-only/);
    const emails = (await listLeads(agent(), { limit: 200 })).leads.map((l) => l.contact.email);
    expect(emails).not.toContain('theirs@x.test');
    const all = (await listLeads(manager(), { limit: 200 })).leads.map((l) => l.contact.email);
    expect(all).toContain('theirs@x.test');
    await expect(updateLead(agent(), theirs.leadId, { status: 'contacted' })).rejects.toThrow(/not found/i);
    await expect(updateLead(agent(), mine.leadId, { assigneeId: 'cc_manager' })).rejects.toThrow(/only assign to yourself/);
    await expect(contactTimeline(agent(), theirs.contactId)).rejects.toThrow(/not found/i);
  });
  it('another organization sees nothing and cannot touch these rows', async () => {
    const o = act('cc_other', 'owner', OTHER);
    const r = await recordEnquiry(ORG, { email: 'isolated@x.test' });
    expect((await listLeads(o, { q: 'isolated' })).total).toBe(0);
    await expect(updateLead(o, r.leadId, { status: 'lost' })).rejects.toThrow(/not found/i);
    await expect(mergeContacts(o, r.contactId, r.contactId)).rejects.toBeInstanceOf(CrmError);
    expect((await crmSummary(o)).leads).toBeLessThan((await crmSummary(owner())).leads);
  });
  it('bulk update reports what it changed and skips what the caller cannot see', async () => {
    const x = await recordEnquiry(ORG, { email: 'b1@x.test', assigneeId: 'cc_agent' });
    const y = await recordEnquiry(ORG, { email: 'b2@x.test' });
    await prisma.crmContact.update({ where: { id: y.contactId }, data: { assigneeId: 'cc_agent2' } });
    expect(await bulkUpdateLeads(agent(), [x.leadId, y.leadId], { status: 'contacted' })).toEqual({ updated: 1, skipped: 1 });
  });
  it('the HTTP routes enforce the role table and the flag', async () => {
    uid = 'cc_viewer';
    expect((await leadsRoute.GET(req('/api/crm-core/leads', { headers: { 'x-org-id': ORG } }))).status).toBe(200);
    expect((await leadsRoute.POST(req('/api/crm-core/leads', json({ email: 'v@x.test' })))).status).toBe(403);
    uid = 'cc_agent';
    expect((await fieldsRoute.POST(req('/api/crm-core/fields', json({ entity: 'lead', label: 'X', type: 'text' })))).status).toBe(403);
    expect((await dupRoute.GET(req('/api/crm-core/duplicates', { headers: { 'x-org-id': ORG } }))).status).toBe(403);
    uid = 'cc_owner';
    expect((await leadsRoute.POST(req('/api/crm-core/leads', json({ name: 'Route Lead', email: 'route@x.test' })))).status).toBe(201);
    // a forged org header from someone who is not a member falls back to their own org, never the target
    uid = 'cc_other';
    const r = await leadsRoute.GET(req('/api/crm-core/leads?q=route', { headers: { 'x-org-id': ORG } }));
    expect((await r.json()).total).toBe(0);
    vi.stubEnv('CRM_CORE', '0');
    expect((await leadsRoute.GET(req('/api/crm-core/leads'))).status).toBe(404);
    vi.unstubAllEnvs();
  });
});

describe('list routes without paging parameters', () => {
  it('return rows by default (a missing limit must not mean zero)', async () => {
    uid = 'cc_owner';
    await recordEnquiry(ORG, { email: 'paging@x.test', company: 'Paging Co' });
    for (const url of ['/api/crm-core/leads', '/api/crm-core/contacts', '/api/crm-core/companies']) {
      const j = await (await (url.includes('leads') ? leadsRoute.GET(req(url, { headers: { 'x-org-id': ORG } })) : url.includes('contacts') ? contactsRoute.GET(req(url, { headers: { 'x-org-id': ORG } })) : companiesRoute.GET(req(url, { headers: { 'x-org-id': ORG } })))).json();
      expect(j.total).toBeGreaterThan(0);
      expect((j.leads ?? j.contacts ?? j.companies).length).toBeGreaterThan(0);
    }
  });
});

describe('merge', () => {
  it('moves leads, timeline and companies, keeps the survivor\'s values, and retires the duplicate without deleting it', async () => {
    const a = await recordEnquiry(ORG, { name: 'Merge Keep', email: 'mk@x.test', company: 'Acme Dental', tags: 'vip' });
    const b = await recordEnquiry(ORG, { name: 'Merge Drop', phone: '08031230099', company: 'Acme Dental', tags: 'recall', source: 'whatsapp' });
    await expect(mergeContacts(agent(), a.contactId, b.contactId)).rejects.toThrow(/managers/);
    await mergeContacts(manager(), a.contactId, b.contactId);
    const t = await contactTimeline(owner(), a.contactId);
    expect(t.contact.name).toBe('Merge Keep');
    expect(t.contact.phoneNorm).toBe('2348031230099');
    expect(t.contact.tags).toEqual(['vip', 'recall']);
    expect(t.contact.leads).toHaveLength(2);
    expect(t.contact.companies).toHaveLength(1);
    expect(t.timeline.some((x) => x.kind === 'merge')).toBe(true);
    const dropped = await prisma.crmContact.findUniqueOrThrow({ where: { id: b.contactId } });
    expect(dropped).toMatchObject({ mergedIntoId: a.contactId, emailNorm: null, phoneNorm: null });
    expect(dropped.deletedAt).not.toBeNull();
    // after the merge a new message on the dropped phone lands on the survivor
    expect((await resolveContact(ORG, { phone: '08031230099' })).contact.id).toBe(a.contactId);
  });
});

describe('custom fields, import and export', () => {
  it('validates custom values against the organization\'s definitions', async () => {
    await createField(owner(), { entity: 'lead', label: 'Budget', type: 'number' });
    await expect(createField(owner(), { entity: 'lead', label: 'Budget', type: 'number' })).rejects.toThrow(/already exists/);
    const ok = await recordEnquiry(ORG, { email: 'cf@x.test', custom: { budget: '250', junk: 'x' } });
    expect((await prisma.crmLead.findUniqueOrThrow({ where: { id: ok.leadId } })).custom).toEqual({ budget: 250 });
    await expect(recordEnquiry(ORG, { email: 'cf2@x.test', custom: { budget: 'lots' } })).rejects.toThrow(/number/);
  });
  it('import previews without writing, commits, and is idempotent on re-import', async () => {
    const csv = 'Full Name,E-mail,Phone,Company,Tags\nIfy One,ify1@imp.test,,Imp Co,vip\nIfy Two,,0809 000 1111,Imp Co,\nBad Row,nope,12,,\nIfy One Again,IFY1@imp.test,,,\n';
    const before = await prisma.crmContact.count({ where: { orgId: ORG } });
    const prev = await importContacts(manager(), csv, false);
    expect(prev).toMatchObject({ total: 4, created: 2, matched: 1, committed: false });
    expect(prev.invalid).toHaveLength(1);
    expect(await prisma.crmContact.count({ where: { orgId: ORG } })).toBe(before);
    await importContacts(manager(), csv, true, { asLeads: true, source: 'manual' });
    expect(await prisma.crmContact.count({ where: { orgId: ORG } })).toBe(before + 2);
    const again = await importContacts(manager(), csv, true, { asLeads: true });
    expect(again.created).toBe(0);
    expect(await prisma.crmContact.count({ where: { orgId: ORG } })).toBe(before + 2);
    expect(await prisma.crmCompany.count({ where: { orgId: ORG, nameNorm: 'imp co' } })).toBe(1);
  });
  it('rejects files with no identifier column', async () => { await expect(importContacts(manager(), 'name\nA\n', false)).rejects.toThrow(/email or phone/); });
  it('export neutralises spreadsheet formulas and only includes this organization', async () => {
    await recordEnquiry(ORG, { name: '=HYPERLINK("http://evil")', email: 'inj@x.test' });
    await recordEnquiry(OTHER, { name: 'Other Org Person', email: 'other-only@x.test' });
    const csv = await exportCsv(manager(), 'leads');
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).not.toContain('other-only@x.test');
  });
  it('contacts can be edited, and a clashing email is a clear conflict, not a crash', async () => {
    const a = await resolveContact(ORG, { name: 'Edit A', email: 'ea@x.test' }); const b = await resolveContact(ORG, { name: 'Edit B', email: 'eb@x.test' });
    await expect(updateContact(agent(), b.contact.id, { email: 'ea@x.test' })).rejects.toThrow(/already has that email/);
    await updateContact(agent(), a.contact.id, { tags: 'Hot, vip' });
    expect((await listContacts(manager(), { tag: 'hot' })).contacts.map((c) => c.id)).toContain(a.contact.id);
  });
});
