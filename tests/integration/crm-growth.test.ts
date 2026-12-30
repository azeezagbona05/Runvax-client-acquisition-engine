/** Import with matched columns and in the background, export of what is on screen, saved filters, forecast, repeating tasks, company to lead and company merge. Real disposable MySQL. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
vi.mock('@/lib/email', async (o) => ({ ...(await o<typeof import('@/lib/email')>()), createTransporter: () => ({ sendMail: async () => ({}) }) }));
import { prisma } from '@/lib/prisma';
import { listLeads, recordEnquiry, type Actor } from '@/lib/crm/core/service';
import { createField, createContact, duplicateCompanies, exportCsv, leadFromCompany, linkContactToCompany, mergeCompanies, saveCompany } from '@/lib/crm/core/queries';
import { cancelImport, currentImport, getImport, importContacts, previewImport, startImport, sweepImports, workImport } from '@/lib/crm/core/importer';
import { deleteFilter, listSavedFilters, saveFilter } from '@/lib/crm/core/savedFilters';
import { createOpportunity, forecast, listPipelines, saveStage } from '@/lib/crm/core/pipeline';
import { createTask, updateTask } from '@/lib/crm/core/tasks';
import { saveSettings } from '@/lib/crm/scheduling/config';
import { parseCsv } from '@/lib/crm/core/normalize';

const U = ['gw_o', 'gw_m', 'gw_g', 'gw_h', 'gw_v', 'gw_x'];
let A = '', B = '';
const as = (u: string, role: Actor['role'], orgId = A): Actor => ({ orgId, userId: u, role });
const owner = () => as('gw_o', 'owner'), agent = () => as('gw_g', 'agent'), other = () => as('gw_x', 'owner', B);
const wipe = async () => { const org = { slug: { in: ['gw-a', 'gw-b'] } }; await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: (await prisma.organization.findMany({ where: org, select: { id: true } })).map((x) => x.id) } } }); await prisma.crmOpportunity.deleteMany({ where: { org } }); await prisma.crmContact.deleteMany({ where: { org } }); await prisma.organization.deleteMany({ where: { slug: { in: ['gw-a', 'gw-b'] } } }); await prisma.user.deleteMany({ where: { id: { in: U } } }); };
beforeAll(async () => {
  await wipe();
  for (const id of U) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  A = (await prisma.organization.create({ data: { name: 'Growth', slug: 'gw-a', kind: 'business', createdById: 'gw_o' } })).id;
  B = (await prisma.organization.create({ data: { name: 'Other', slug: 'gw-b', kind: 'business', createdById: 'gw_x' } })).id;
  for (const [u, r] of [['gw_o', 'owner'], ['gw_m', 'manager'], ['gw_g', 'agent'], ['gw_h', 'agent'], ['gw_v', 'viewer']]) await prisma.membership.create({ data: { orgId: A, userId: u, role: r } });
  await prisma.membership.create({ data: { orgId: B, userId: 'gw_x', role: 'owner' } });
  await saveSettings(owner(), { timezone: 'Africa/Lagos' });
  await createField(owner(), { entity: 'contact', label: 'Shoe size', type: 'number' }); await createField(owner(), { entity: 'lead', label: 'Budget', type: 'text' });
}, 60_000);
afterAll(wipe);
const byEmail = (e: string) => prisma.crmContact.findFirstOrThrow({ where: { orgId: A, emailNorm: e, deletedAt: null } });

describe('import', () => {
  it('matches columns itself, lists the ones left out, and brings in custom fields and notes', async () => {
    const csv = 'First name;Surname;Email address;Shoe size;Budget;Notes;Favourite colour\nAda;Lovelace;ada@gw.test;41;500;Met at the fair;Blue\nBen;;ben@gw.test;big;;;Red';
    const p = await previewImport(owner(), csv, { asLeads: true });
    expect(p.columns.map((c) => c.target.replace(/:.*/, ''))).toEqual(['firstName', 'lastName', 'email', 'custom', 'lead', 'note', '']);
    expect(p).toMatchObject({ total: 2, created: 2, matched: 0, committed: false }); expect(p.warnings.map((w) => w.row)).toEqual([3]); // "big" is not a number, and says so
    expect(await prisma.crmContact.count({ where: { orgId: A } })).toBe(0);
    expect(await importContacts(owner(), csv, true, { asLeads: true })).toMatchObject({ created: 2, newLeads: 2 });
    const ada = await byEmail('ada@gw.test'); expect(ada.name).toBe('Ada Lovelace'); expect(Object.values(ada.custom as object)).toEqual([41]);
    expect(await prisma.crmInteraction.count({ where: { contactId: ada.id, kind: 'note', body: 'Met at the fair' } })).toBe(1);
    expect(Object.values((await prisma.crmLead.findFirstOrThrow({ where: { contactId: ada.id } })).custom as object)).toEqual(['500']);
    // the same file again adds nobody and repeats no note
    expect(await importContacts(owner(), csv, true, { asLeads: true })).toMatchObject({ created: 0, matched: 2, newLeads: 0 });
    expect(await prisma.crmInteraction.count({ where: { contactId: ada.id, kind: 'note' } })).toBe(1);
  });
  it('asks which column holds the email when it cannot tell, and refuses a bad match', async () => {
    const csv = 'Who,Reach\nCy,cy@gw.test';
    const p = await previewImport(owner(), csv, {}); expect(p.needs).toMatch(/email or phone/); expect(p.columns.map((c) => c.header)).toEqual(['Who', 'Reach']);
    expect((await previewImport(owner(), csv, { mapping: ['name', 'email'] })).created).toBe(1);
    await expect(previewImport(owner(), csv, { mapping: ['email', 'email'] })).rejects.toThrow(/Two columns/); await expect(previewImport(owner(), csv, { mapping: ['email', 'custom:nope'] })).rejects.toThrow(/does not exist/);
  });
  it('keeps what the CRM already holds', async () => {
    const { id } = await createContact(owner(), { name: 'Dee Known', email: 'dee@gw.test' });
    await importContacts(owner(), 'name,email,address\nWrong Name,dee@gw.test,1 High St', true, {});
    expect(await prisma.crmContact.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'Dee Known', address: '1 High St' });
  });
  it('5,000 rows go in a slice at a time, once each, however often it is asked', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => `Bulk ${i},bulk${i}@gw.test,Firm ${i % 50}`);
    rows[10] = 'No way to reach,,Firm 1'; rows[20] = 'Bulk again,bulk0@gw.test,Firm 1';
    const job = await startImport(owner(), `name,email,company\n${rows.join('\n')}`, {}); expect(job).toMatchObject({ status: 'running', total: 4999 });
    await expect(startImport(owner(), 'email\nq@gw.test', {})).rejects.toThrow(/still being imported/);
    let calls = 0, longest = 0;
    for (; calls < 200; calls++) { const t = Date.now(); await Promise.all([workImport(job.id, 8000), workImport(job.id, 8000)]); longest = Math.max(longest, Date.now() - t); if ((await getImport(owner(), job.id)).status !== 'running') break; }
    const end = await getImport(owner(), job.id);
    console.log(`5,000 rows: ${calls + 1} requests, longest ${longest} ms`);
    expect(end).toMatchObject({ status: 'done', done: 4999, created: 4998, matched: 1, problemCount: 2 }); expect(longest).toBeLessThan(20_000);
    expect((end.problems as { row: number }[]).map((x) => x.row)).toEqual([12, 22]);
    expect(await prisma.crmContact.count({ where: { orgId: A, emailNorm: { startsWith: 'bulk' } } })).toBe(4998); expect(await prisma.crmCompany.count({ where: { orgId: A, name: { startsWith: 'Firm ' } } })).toBe(50);
    expect((await prisma.crmImport.findUniqueOrThrow({ where: { id: job.id } })).csv).toBe(''); // the file is not kept
  }, 280_000);
  it('is finished by the hourly job, can be stopped, and stops with the person who started it', async () => {
    const one = await startImport(owner(), 'email\nsweep1@gw.test\nsweep2@gw.test', {}); expect((await currentImport(owner()))?.id).toBe(one.id);
    await sweepImports(5000); expect(await getImport(owner(), one.id)).toMatchObject({ status: 'done', created: 2 });
    const two = await startImport(owner(), 'email\nstop1@gw.test', {}); await cancelImport(owner(), two.id); await workImport(two.id, 1000); expect(await prisma.crmContact.count({ where: { orgId: A, emailNorm: 'stop1@gw.test' } })).toBe(0);
    const three = await startImport(as('gw_m', 'manager'), 'email\ngone1@gw.test', {}); await prisma.membership.updateMany({ where: { orgId: A, userId: 'gw_m' }, data: { status: 'removed' } });
    await workImport(three.id, 1000); expect((await getImport(owner(), three.id)).status).toBe('failed'); expect(await prisma.crmContact.count({ where: { orgId: A, emailNorm: 'gone1@gw.test' } })).toBe(0);
    await prisma.membership.updateMany({ where: { orgId: A, userId: 'gw_m' }, data: { status: 'active' } });
    await expect(startImport(agent(), 'email\nz@gw.test', {})).rejects.toThrow(/managers/); await expect(getImport(other(), one.id)).rejects.toThrow(/not found/);
  }, 30_000);
});

describe('export', () => {
  it('holds the rows and order on screen, with custom fields, and comes back in unchanged', async () => {
    await recordEnquiry(A, { name: 'Eve Exp', email: 'eve@gw.test', service: 'Roofing', source: 'referral', quiet: true });
    const f = { source: 'referral', sort: 'newest' }, grid = parseCsv(await exportCsv(owner(), 'leads', f)), screen = await listLeads(owner(), { ...f, limit: 100 });
    expect(grid.length - 1).toBe(screen.total); expect(grid[1].join()).toContain('eve@gw.test');
    const c = parseCsv(await exportCsv(owner(), 'contacts', { q: 'Lovelace' })); expect(c).toHaveLength(2); expect(c[0]).toContain('Shoe size'); expect(c[1]).toContain('41');
    expect(await previewImport(owner(), await exportCsv(owner(), 'contacts', { q: 'Lovelace' }), {})).toMatchObject({ created: 0, matched: 1, invalid: [] });
    expect(parseCsv(await exportCsv(owner(), 'contacts', { q: 'bulk' })).length - 1).toBe(4998);
  }, 60_000);
});

describe('saved filters', () => {
  it('reopens exactly; private stays private; sharing needs a manager', async () => {
    const query = { status: 'new', tag: 'VIP, gold', sort: 'oldest' };
    await saveFilter(agent(), { entity: 'leads', name: 'Mine', query }); const s = await saveFilter(as('gw_m', 'manager'), { entity: 'leads', name: 'Team', query, shared: true });
    const seen = async (a: Actor) => (await listSavedFilters(a, 'leads')).map((f) => f.name);
    expect((await listSavedFilters(agent(), 'leads')).find((f) => f.name === 'Mine')?.query).toEqual(query);
    expect(await seen(agent())).toEqual(['Mine', 'Team']); expect(await seen(as('gw_h', 'agent'))).toEqual(['Team']); expect(await seen(owner())).toEqual(['Team']); expect(await seen(other())).toEqual([]);
    await expect(saveFilter(agent(), { entity: 'leads', name: 'x', query, shared: true })).rejects.toThrow(/managers/); await expect(saveFilter(as('gw_v', 'viewer'), { entity: 'leads', name: 'x', query })).rejects.toThrow(/read-only/);
    await expect(saveFilter(agent(), { entity: 'leads', name: 'x', query: { orgId: B } })).rejects.toThrow(/not a filter/);
    await expect(deleteFilter(agent(), s.id)).rejects.toThrow(/not found/); await expect(deleteFilter(other(), s.id)).rejects.toThrow(/not found/); await deleteFilter(owner(), s.id); expect(await seen(agent())).toEqual(['Mine']);
  });
  it('a shared filter shows each person only what they may see', async () => {
    const e = await recordEnquiry(A, { name: 'Hidden One', email: 'hidden@gw.test', quiet: true, tags: 'secret' });
    await prisma.crmContact.update({ where: { id: e.contactId }, data: { assigneeId: 'gw_h' } }); await prisma.crmLead.update({ where: { id: e.leadId }, data: { assigneeId: 'gw_h' } });
    expect((await listLeads(owner(), { q: 'Hidden', limit: 10 })).total).toBe(1); expect((await listLeads(agent(), { q: 'Hidden', limit: 10 })).total).toBe(0);
    await saveFilter(owner(), { entity: 'contacts', name: 'Old', query: { view: 'archived' }, shared: true });
    expect(await listSavedFilters(agent(), 'contacts')).toEqual([]); expect(await listSavedFilters(owner(), 'contacts')).toHaveLength(1);
  });
});

describe('forecast', () => {
  it('uses only the percentages the organization set, month by month', async () => {
    const p = (await listPipelines(owner()))[0], [s1, s2] = p.stages.filter((s) => s.kind === 'open'), won = p.stages.find((s) => s.kind === 'won')!;
    expect(p.stages.every((s) => s.probability === null)).toBe(true); // nothing is made up
    const c = (await byEmail('ada@gw.test')).id, now = new Date(), month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 12)).toISOString();
    const add = (title: string, value: number | null, stageId: string, expectedCloseAt: string | null) => createOpportunity(owner(), { contactId: c, title, value, stageId, expectedCloseAt });
    await add('a', 1000, s1.id, end); await add('b', 300, s2.id, end); await add('c', 50, s1.id, '2020-01-05T12:00:00Z'); await add('d', null, s1.id, null); await add('e', 9999, won.id, end);
    expect((await forecast(owner(), {})).total).toMatchObject({ count: 4, weighted: null, noChance: 4 });
    await saveStage(owner(), p.id, s1.id, { probability: 25 });
    const f = await forecast(owner(), {}), row = (k: string) => f.rows.find((r) => r.key === k)!;
    expect(row(month)).toMatchObject({ count: 2, value: 1300, weighted: 250, noChance: 1 }); expect(row('overdue')).toMatchObject({ count: 1, weighted: 12.5 }); expect(row('undated')).toMatchObject({ count: 1, value: 0, noValue: 1 });
    expect(f.total).toMatchObject({ count: 4, value: 1350, weighted: 262.5 }); expect(f.unset).toContain(s2.name); expect(f.unset).not.toContain(won.name);
    for (const probability of [101, -1, 5.5, 'x']) await expect(saveStage(owner(), p.id, s1.id, { probability })).rejects.toThrow(/0 to 100/);
    await expect(saveStage(agent(), p.id, s1.id, { probability: 5 })).rejects.toThrow();
  });
});

describe('repeating tasks', () => {
  it('the next one appears once, however often it is ticked', async () => {
    const contactId = (await byEmail('ada@gw.test')).id, dueAt = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 86_400_000).toISOString();
    const t = await createTask(owner(), { contactId, title: 'Ring', dueAt, assigneeId: 'gw_h', repeat: { unit: 'week', every: 1 } });
    await Promise.all([updateTask(owner(), t.id, { done: true }), updateTask(owner(), t.id, { done: true })]); await updateTask(owner(), t.id, { done: false }); await updateTask(owner(), t.id, { done: true });
    const all = await prisma.crmContactTask.findMany({ where: { orgId: A, title: 'Ring' }, orderBy: { dueAt: 'asc' } });
    expect(all).toHaveLength(2); expect(all[1]).toMatchObject({ previousId: t.id, doneAt: null, assigneeId: 'gw_h', repeatRule: { unit: 'week', every: 1 } }); expect(all[1].dueAt!.getTime() - all[0].dueAt!.getTime()).toBe(7 * 86_400_000);
    await updateTask(owner(), all[1].id, { repeat: null }); await updateTask(owner(), all[1].id, { done: true }); expect(await prisma.crmContactTask.count({ where: { orgId: A, title: 'Ring' } })).toBe(2);
    await expect(createTask(owner(), { contactId, title: 'x', repeat: { unit: 'day', every: 1 } })).rejects.toThrow(/due date/);
  });
});

describe('companies', () => {
  it('a found company becomes one lead, once, and a colleague\'s customer stays theirs', async () => {
    const co = await saveCompany(owner(), null, { name: 'Prospect Ltd' });
    const r = await leadFromCompany(agent(), co.id, { name: 'Pat', email: 'pat@gw.test', service: 'Website' }); expect(r.existed).toBe(false);
    expect(await leadFromCompany(agent(), co.id, { name: 'Pat', email: 'pat@gw.test' })).toMatchObject({ leadId: r.leadId, existed: true });
    expect(await prisma.crmLead.findUniqueOrThrow({ where: { id: r.leadId } })).toMatchObject({ source: 'prospecting', assigneeId: 'gw_g' }); expect(await prisma.crmContactCompany.count({ where: { companyId: co.id } })).toBe(1);
    expect(await prisma.crmInteraction.count({ where: { contactId: r.contactId, summary: { contains: 'New enquiry' } } })).toBe(0); // they did not write in
    const hidden = await byEmail('hidden@gw.test'); const x = await leadFromCompany(agent(), co.id, { email: 'hidden@gw.test' }).catch((e: Error) => e.message);
    if (typeof x !== 'string') expect(x.contactId).not.toBe(hidden.id); expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: hidden.id } })).assigneeId).toBe('gw_h'); expect(await prisma.crmContactCompany.count({ where: { contactId: hidden.id } })).toBe(0);
    await expect(leadFromCompany(owner(), co.id, { name: 'No way' })).rejects.toThrow(/email or phone/); await expect(leadFromCompany(other(), co.id, { email: 'q@gw.test' })).rejects.toThrow(/not found/);
  });
  it('a merge moves people, opportunities and notes, and later enquiries find the kept one', async () => {
    const keep = await saveCompany(owner(), null, { name: 'Acme', notes: 'First' }), drop = await saveCompany(owner(), null, { name: 'Acme Inc', website: 'https://acme-gw.test', phone: '+2348011112222', notes: 'Second' });
    await prisma.crmCompany.update({ where: { id: drop.id }, data: { name: 'Acme', nameNorm: keep.nameNorm } });
    const c = (await byEmail('ada@gw.test')).id, d = (await byEmail('dee@gw.test')).id; await linkContactToCompany(owner(), c, keep.id); await linkContactToCompany(owner(), c, drop.id); await linkContactToCompany(owner(), d, drop.id);
    const opp = await createOpportunity(owner(), { contactId: d, title: 'Acme deal', companyId: drop.id });
    expect((await duplicateCompanies(owner())).map((g) => g.map((x) => x.id).sort())).toContainEqual([keep.id, drop.id].sort());
    await expect(mergeCompanies(agent(), keep.id, drop.id)).rejects.toThrow(/managers/); await expect(mergeCompanies(other(), keep.id, drop.id)).rejects.toThrow(/not found/); await expect(mergeCompanies(owner(), keep.id, keep.id)).rejects.toThrow(/different/);
    await mergeCompanies(owner(), keep.id, drop.id);
    const k = await prisma.crmCompany.findUniqueOrThrow({ where: { id: keep.id }, include: { contacts: true } });
    expect(k.contacts.map((x) => x.contactId).sort()).toEqual([c, d].sort()); expect(k.notes).toBe('First\n\nSecond'); expect(k.phone).toBe('+2348011112222'); expect(k.domain).toBe('acme-gw.test');
    expect((await prisma.crmOpportunity.findUniqueOrThrow({ where: { id: opp.id } })).companyId).toBe(keep.id); expect(await prisma.crmCompany.findUniqueOrThrow({ where: { id: drop.id } })).toMatchObject({ mergedIntoId: keep.id }); expect(await duplicateCompanies(owner())).toEqual([]);
    await expect(mergeCompanies(owner(), keep.id, drop.id)).rejects.toThrow(/not found/);
  });
});
