/**
 * Organization isolation, on a REAL disposable MySQL: every /api/crm-core route is found by listing the files, so a new one is covered the day it is added.
 * Each is called with another organization's record ids. Nothing may be read, and nothing may change.
 */
import { it, vi, expect, beforeAll, afterAll } from 'vitest';
import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
const { st, guard } = vi.hoisted(() => { const st = { uid: '' as string }; return { st, guard: async () => (st.uid ? { ok: true, userId: st.uid } : { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }) }; });
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: guard, requireUser: guard }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<any>()), createTransporter: () => ({ sendMail: async () => ({}) }) }));
vi.mock('@/lib/usage', async (o) => ({ ...(await o<any>()), checkAndIncrementAIForUser: async () => ({ ok: false }) }));
import { prisma } from '@/lib/prisma';
import { recordEnquiry, type Actor } from '@/lib/crm/core/service';
import { saveCompany, linkContactToCompany, createField } from '@/lib/crm/core/queries';
import { createOpportunity, listPipelines } from '@/lib/crm/core/pipeline';
import { createTask } from '@/lib/crm/core/tasks';
import { saveService, saveStaff, saveSettings } from '@/lib/crm/scheduling/config';
import { saveProduct, saveCategory, saveUnit } from '@/lib/crm/sales/catalogue';
import { createSale } from '@/lib/crm/sales/sales';
import { createInvoice } from '@/lib/crm/sales/invoices';
import { issueCredit } from '@/lib/crm/sales/credits';
import { recordPayment } from '@/lib/crm/sales/payments';
import { saveRule } from '@/lib/crm/sales/commission';
import { saveRole } from '@/lib/crm/sales/team';
import { uploadFile } from '@/lib/crm/sales/files';
import { saveSalesSettings } from '@/lib/crm/sales/settings';
import { wipeOrgs } from '../helpers/crmSales';
import { saveAutomation } from '@/lib/crm/automation/service';
// @ts-expect-error Vite replaces this at build time; the app's own types do not know it.
const mods: Record<string, () => Promise<any>> = import.meta.glob('/src/app/api/crm-core/**/route.ts');
const MARK = 'SECRETA'; type Ids = Record<string, string>; const ids: Record<string, Ids> = {};
const act = (o: string, u: string, role: any): Actor => ({ orgId: o, userId: u, role });
async function seed(slug: string, mark: string, pre: string): Promise<Ids> {
  const O = `${pre}_o`, a: Ids = {}; const org = (await prisma.organization.create({ data: { name: `${mark} Ltd`, slug, kind: 'business', createdById: O } })).id; a.org = org;
  for (const [u, r] of [['o', 'owner'], ['g', 'agent'], ['h', 'agent'], ['v', 'viewer']]) await prisma.membership.create({ data: { orgId: org, userId: `${pre}_${u}`, role: r } });
  const w = act(org, O, 'owner'); const e = await recordEnquiry(org, { name: `${mark} Person`, email: `${mark}@x.test`.toLowerCase(), service: `${mark} service`, quiet: true, message: mark }); a.contact = e.contactId; a.lead = e.leadId;
  a.contact2 = (await recordEnquiry(org, { name: `${mark} Second`, email: `${mark}2@x.test`.toLowerCase(), quiet: true })).contactId;
  await prisma.crmContact.updateMany({ where: { orgId: org }, data: { assigneeId: `${pre}_h` } }); await prisma.crmLead.updateMany({ where: { orgId: org }, data: { assigneeId: `${pre}_h` } });
  a.company = (await saveCompany(w, null, { name: `${mark} Company` })).id; await linkContactToCompany(w, a.contact, a.company);
  const p = (await listPipelines(w))[0]; a.pipeline = p.id; a.stage = p.stages[0].id; a.opp = (await createOpportunity(w, { contactId: a.contact, title: `${mark} deal`, value: 10, assigneeId: `${pre}_h` })).id;
  a.task = (await createTask(w, { contactId: a.contact, title: `${mark} task`, assigneeId: `${pre}_h` }) as any).id;
  await saveSettings(w, { timezone: 'Africa/Lagos' }); a.service = (await saveService(w, null, { name: `${mark} svc`, durationMin: 30 }) as any).id;
  a.staff = (await prisma.crmStaff.create({ data: { orgId: org, name: `${mark} Staff` } as any })).id;
  a.appt = (await prisma.crmAppointment.create({ data: { orgId: org, contactId: a.contact, serviceId: a.service, staffId: a.staff, serviceName: `${mark} svc`, status: 'confirmed', startsAt: new Date(Date.now() + 864e5), endsAt: new Date(Date.now() + 866e5), notes: mark } })).id;
  const ag = await prisma.customAgent.create({ data: { userId: O, orgId: org, kind: 'assistant', name: `${mark} desk`, status: 'active', publicKey: `rva_mx${pre}aaaaaaaaaaaa`.slice(0, 24), config: { business: { name: 'x', about: 'y' } } } });
  const chat = await prisma.customAgentChat.create({ data: { agentId: ag.id, userId: O, channel: 'web', externalId: `mx${pre}`, visitor: {}, messages: [{ r: 'v', t: mark, at: 1 }], status: 'open' } });
  a.conv = (await prisma.crmConversation.create({ data: { orgId: org, chatId: chat.id, agentId: ag.id, channel: 'web', visitorLabel: mark, contactId: a.contact, leadId: a.lead, assigneeId: `${pre}_h` } })).id;
  const au = await saveAutomation(w, null, { kind: 'followup', name: `${mark} auto`, trigger: 'manual', steps: [{ delayMinutes: 0, subject: mark, body: `${mark} hello there` }] }); a.auto = au.id;
  a.run = (await prisma.crmAutomationRun.create({ data: { orgId: org, automationId: au.id, contactId: a.contact, refKey: 'z', nextAt: null } })).id;
  a.send = (await prisma.crmAutomationSend.create({ data: { orgId: org, runId: a.run, contactId: a.contact, stepPosition: 0, status: 'pending_approval', toEmail: 'z@x.test', subject: mark, body: mark } })).id;
  a.field = (await createField(w, { entity: 'contact', label: `${mark} field`, type: 'text' }) as any).id;
  a.dup = (await prisma.crmDuplicate.create({ data: { orgId: org, aId: a.contact, bId: a.contact2, reason: 'name' } })).id; a.member = `${pre}_h`;
  a.identity = (await prisma.crmContactIdentity.create({ data: { orgId: org, contactId: a.contact, kind: 'email', value: `${mark}.also@x.test`, norm: `${mark}.also@x.test`.toLowerCase() } })).id;
  a.notice = (await prisma.crmNotification.create({ data: { orgId: org, userId: `${pre}_h`, kind: 'assigned', title: `${mark} notice`, href: '/crm', dedupeKey: 'seed' } })).id;
  a.filter = (await prisma.crmSavedFilter.create({ data: { orgId: org, userId: O, entity: 'leads', name: `${mark} filter`, query: { q: mark }, shared: true } })).id;
  a.import = (await prisma.crmImport.create({ data: { orgId: org, userId: O, status: 'running', csv: `email\n${mark}3@x.test`, options: { mapping: ['email'] }, total: 1, problems: [{ row: 2, reason: mark }] } })).id;
  await prisma.crmNotificationPref.create({ data: { orgId: org, userId: `${pre}_h`, muted: ['assigned'], email: [] } });
  await prisma.crmConversation.update({ where: { id: a.conv }, data: { handoffAt: new Date(1_700_000_000_000) } });
  await saveSalesSettings(w, { businessName: `${mark} Shop`, taxId: mark }); a.unit = (await saveUnit(w, null, { name: `${mark} box` })).id; a.category = (await saveCategory(w, null, `${mark} things`)).id;
  a.product = (await saveProduct(w, null, { name: `${mark} lamp`, unitId: a.unit, categoryId: a.category, price: 10, cost: 4 })).id; a.rule = (await saveRule(w, null, { name: `${mark} rule`, basis: 'collected', value: 10 })).id; a.role = (await saveRole(w, null, { name: `${mark} role`, perms: ['sales.view'] })).id;
  a.sale = (await createSale(w, { contactId: a.contact, salespersonId: `${pre}_h`, status: 'confirmed', notes: mark, items: [{ productId: a.product, quantity: 3 }] })).id; a.payment = (await recordPayment(w, a.sale, { amount: 10, method: 'cash', confirm: true, reference: mark })).id; await recordPayment(w, a.sale, { amount: 5, method: 'card' });
  a.invoice = (await createInvoice(w, a.sale, { issue: true })).id; a.receipt = (await prisma.crmReceipt.findUniqueOrThrow({ where: { paymentId: a.payment } })).id; a.commission = (await prisma.crmCommission.findFirstOrThrow({ where: { saleId: a.sale } })).id;
  a.credit = (await issueCredit(w, a.invoice, { amount: 1, reason: mark })).id;
  a.file = (await uploadFile(w, { kind: 'sale', name: `${mark}.pdf`, bytes: Buffer.from(`%PDF-1.4 ${mark}`), saleId: a.sale, shared: true })).id; await prisma.crmPortalInvite.create({ data: { orgId: org, contactId: a.contact, email: 'p@x.test', tokenHash: createHash('sha256').update(slug).digest('hex'), expiresAt: new Date(Date.now() + 864e5) } });
  await prisma.crmPortalAccess.create({ data: { orgId: org, contactId: a.contact2, userId: `${pre}_p` } }); await prisma.crmPortalMessage.create({ data: { orgId: org, contactId: a.contact2, body: mark } });
  a.suggestion = `handoff:${a.conv}:1700000000000`; return a;
}
const TABLES = ['CrmContact', 'CrmLead', 'CrmCompany', 'CrmContactCompany', 'CrmInteraction', 'CrmDuplicate', 'CrmCustomField', 'CrmConversation', 'CrmConversationNote', 'CrmAppointment', 'CrmService', 'CrmStaff', 'CrmAutomation', 'CrmAutomationRun', 'CrmAutomationSend', 'CrmContactTask', 'CrmPipeline', 'CrmStage', 'CrmOpportunity', 'CrmSchedulingSettings', 'CrmProfile', 'CrmStageChange', 'CrmContactIdentity', 'CrmNotification', 'CrmNotificationPref', 'CrmSuggestionDecision', 'CrmSavedFilter', 'CrmImport', 'CrmDoNotContact', 'CrmUnit', 'CrmProductCategory', 'CrmProduct', 'CrmSale', 'CrmSaleItem', 'CrmPayment', 'CrmInvoice', 'CrmReceipt', 'CrmCreditNote', 'CrmCustomerNotice', 'CrmSalesSettings', 'CrmCommission', 'CrmCommissionRule', 'CrmRole', 'CrmTeamProfile', 'CrmFile', 'CrmPortalInvite', 'CrmPortalAccess', 'CrmPortalMessage', 'Membership', 'Invitation'];
async function snap(org: string) { const out: Record<string, string> = {}; for (const t of TABLES) { const rows = t === 'CrmContactCompany' ? await prisma.$queryRawUnsafe(`SELECT cc.* FROM CrmContactCompany cc JOIN CrmContact c ON c.id=cc.contactId WHERE c.orgId=? ORDER BY 1,2`, org) : await prisma.$queryRawUnsafe(`SELECT * FROM ${t} WHERE orgId=? ORDER BY 1`, org); out[t] = createHash('md5').update(JSON.stringify(rows, (_, v) => (typeof v === 'bigint' ? String(v) : v))).digest('hex'); } return out; }
const PARAM = (path: string, a: Ids) => path.includes('/sales/[id]') ? a.sale : path.includes('/payments/[id]') ? a.payment : path.includes('/invoices/[id]') ? a.invoice : path.includes('/receipts/[id]') ? a.receipt : path.includes('/credit-notes/[id]') ? a.credit : path.includes('/products/[id]') ? a.product : path.includes('/files/[id]') ? a.file : path.includes('/import/[id]') ? a.import : path.includes('/runs/[id]') ? a.run : path.includes('/sends/') ? a.send : path.includes('/automations/') ? a.auto : path.includes('/companies/[id]') ? a.company : path.includes('/contacts/') ? a.contact : path.includes('/conversations/') ? a.conv : path.includes('/leads/') ? a.lead : path.includes('/opportunities/') ? a.opp : path.includes('/pipelines/') ? a.pipeline : path.includes('/appointments/') ? a.appt : path.includes('/tasks/') ? a.task : '';
const start = () => new Date(Date.now() + 2 * 864e5).toISOString();
function bodies(path: string, m: string, a: Ids, own: Ids): any[] {
  if (m === 'GET') return [undefined]; const s = (...x: string[]) => x.map((action) => ({ action }));
  if (path.includes('/sales/[id]/payments')) return [{ amount: 1, method: 'cash' }, { amount: 1, method: 'cash', confirm: true }]; if (path.includes('/sales/[id]')) return [{ action: 'status', to: 'pending' }, { action: 'cancel', reason: 'hacked' }, { notes: 'hacked' }, { salespersonId: own.member }, { items: [{ productId: own.product, quantity: 1 }] }];
  if (path.includes('/sales/route')) return [{ contactId: a.contact, items: [] }, { contactId: own.contact, items: [{ productId: a.product, quantity: 1 }] }, { contactId: own.contact, salespersonId: a.member, items: [] }, { contactId: own.contact, opportunityId: a.opp, items: [] }, { contactId: own.contact, leadId: a.lead, items: [] }];
  if (path.includes('/payments/[id]')) return ['confirm', 'reject', 'refund', 'reverse', 'receipt'].map((action) => ({ action, reason: 'hacked' })); if (path.includes('/invoices/[id]')) return ['issue', 'send', 'remind', 'due', 'credit', 'revise', 'cancel'].map((action) => ({ action, reason: 'hacked', amount: 1, dueAt: start(), to: 'hacked@x.test' })); if (path.includes('/credit-notes/[id]')) return ['send', 'cancel'].map((action) => ({ action, reason: 'hacked', to: 'hacked@x.test' })); if (path.includes('/invoices/route')) return [{ saleId: a.sale, issue: true }]; if (path.includes('/receipts/[id]')) return [{ to: 'hacked@x.test' }];
  if (path.includes('/products/')) return [{ name: 'hacked', price: 1, active: false }, { name: 'hacked', price: 1, unitId: a.unit }, { name: 'hacked', price: 1, categoryId: a.category }, { name: 'hacked', price: 1, imageFileId: a.file }]; if (path.includes('/catalogue')) return m === 'DELETE' ? [{ id: a.category }] : [{ what: 'category', id: a.category, name: 'hacked' }, { what: 'unit', id: a.unit, name: 'hacked' }];
  if (path.includes('/commission-rules')) return [{ id: a.rule, name: 'hacked', value: 99 }, { name: 'hacked', basis: 'sale', value: 1, productId: a.product }, { name: 'hacked', basis: 'sale', value: 1, userId: a.member }]; if (path.includes('/commissions')) return [{ ids: [a.commission], action: 'approve' }, { ids: [a.commission], action: 'pay' }];
  if (path.includes('/sales-team/roles')) return m === 'DELETE' ? [{ id: a.role }] : [{ id: a.role, name: 'hacked', perms: [] }]; if (path.includes('/sales-team')) return m === 'PATCH' ? [{ userId: a.member, choice: 'admin' }, { userId: a.member, reportsToId: own.member }, { userId: own.member, choice: a.role }, { userId: own.member, reportsToId: a.member }] : [{ email: 'hacked@x.test', choice: a.role }, { email: 'hacked@x.test', choice: 'agent', reportsToId: a.member }];
  if (path.includes('/sales-settings')) return [{ businessName: 'hacked' }, { logoFileId: a.file }]; if (path.includes('/files/[id]')) return [{ name: 'hacked', shared: false }]; if (path.includes('/contacts/[id]/messages')) return [{ text: 'hacked' }]; if (path.includes('/contacts/[id]/portal')) return [{}];
  if (path.includes('/conversations/[id]/route')) return [...s('takeover', 'release', 'resolve', 'reopen', 'summarise'), { action: 'assign', assigneeId: own.member }, { action: 'note', text: 'hacked' }];
  if (path.includes('/conversations/[id]/reply')) return [{ text: 'hacked' }]; if (path.includes('send-template')) return [{ templateId: 'x', params: [] }];
  if (path.includes('/appointments/[id]')) return [...s('confirm', 'cancel', 'complete', 'no_show'), { action: 'notes', notes: 'hacked' }, { action: 'reschedule', start: start() }, { action: 'schedule', serviceId: a.service, staffId: a.staff, start: start() }];
  if (path.includes('/appointments/route')) return [{ contactId: a.contact, serviceId: a.service, staffId: a.staff, start: start() }, { contactId: own.contact, serviceId: a.service, staffId: a.staff, start: start() }, { contactId: a.contact, request: true, serviceId: own.service }];
  if (path.includes('/runs/[id]')) return s('pause', 'resume', 'cancel', 'replied'); if (path.includes('/sends/')) return s('approve', 'reject'); if (path.includes('/enrol')) return [{ contactId: a.contact }, { contactId: own.contact }];
  if (path.includes('/automations/[id]')) return [...s('activate', 'pause', 'archive'), { name: 'hacked' }]; if (path.includes('/pipelines/[id]')) return [{ action: 'rename', name: 'hacked' }, { action: 'archive' }, { action: 'stage', name: 'hacked', kind: 'open' }, { action: 'delete_stage', stageId: a.stage }, { action: 'move_stage', stageId: a.stage, direction: 'down' }];
  if (path.includes('/import/[id]')) return s('continue', 'cancel'); if (path.includes('/companies/[id]/lead')) return [{ name: 'hacked', email: 'hacked@x.test' }]; if (path.includes('/saved-filters')) return m === 'DELETE' ? [{ id: a.filter }] : [{ entity: 'leads', name: 'hacked', query: { q: 'x' } }, { entity: 'leads', name: 'hacked', query: { q: 'x' }, shared: true }];
  if (path.includes('/duplicates')) return [{ action: 'merge_company', keepId: own.company, dropId: a.company }, { action: 'merge_company', keepId: a.company, dropId: own.company }, { action: 'merge', keepId: own.contact, dropId: a.contact }, { action: 'dismiss', id: a.dup }]; if (path.includes('/contacts/[id]/companies')) return [{ companyId: a.company }, { companyId: own.company }];
  if (path.includes('/contacts/[id]/erase')) return [{ confirm: `${MARK} Person` }, {}]; if (path.includes('/auto-erase')) return [{ on: true }];
  if (path.includes('/contacts/[id]/suggestions')) return [{ key: a.suggestion, decision: 'accept' }, { key: a.suggestion, decision: 'dismiss' }];
  if (path.includes('/contacts/[id]/identities')) return [{ kind: 'email', value: 'hacked@x.test', id: a.identity }];
  if (path.includes('/notifications')) return [{ action: 'read', ids: [a.notice] }, { action: 'read' }, { action: 'settings', muted: [], email: ['assigned'] }];
  if (path.includes('/contacts/[id]/optout')) return [{ optedOut: true }, { optedOut: true, channel: 'whatsapp' }, { optedOut: true, channel: 'telegram' }]; if (path.includes('/contacts/[id]/notes')) return [{ body: 'hacked', text: 'hacked', note: 'hacked' }]; if (path.includes('/scheduling/config')) return [{ kind: 'service', what: 'service', id: a.service, name: 'hacked', durationMin: 30 }, { kind: 'staff', what: 'staff', id: a.staff, name: 'hacked' }, { id: a.service }];
  if (path.includes('/fields')) return [{ id: a.field, entity: 'contact', label: 'hacked', type: 'text' }]; if (path.includes('/opportunities/route')) return [{ fromLead: a.lead }, { contactId: a.contact, title: 'hacked' }, { contactId: own.contact, title: 'hacked', companyId: a.company }, { contactId: own.contact, title: 'hacked', stageId: a.stage, pipelineId: a.pipeline }, { contactId: own.contact, title: 'hacked', leadId: a.lead }, { contactId: own.contact, title: 'hacked', assigneeId: a.member }];
  if (path.includes('/tasks/route')) return [{ contactId: a.contact, title: 'hacked' }, { contactId: own.contact, title: 'hacked', assigneeId: a.member }, { contactId: own.contact, title: 'hacked', leadId: a.lead }, { contactId: own.contact, title: 'hacked', opportunityId: a.opp }];
  if (path.endsWith('/leads/route.ts') || path.endsWith('/contacts/route.ts')) return m === 'PATCH' ? [{ ids: [a.lead, a.contact], priority: 'high', addTag: 'hacked', assigneeId: null }, { ids: [a.contact], archive: true }] : [{ name: 'New', email: `n${Math.random()}@x.test` }];
  return [{ name: 'hacked', title: 'hacked', status: 'lost', done: true, stageId: a.stage, website: '', csv: 'name,email\nz,z@x.test', commit: true, tag: 'none', to: 'x', businessType: 'general' }];
}
async function call(path: string, m: string, uid: string, org: string, a: Ids, own: Ids, b: any) {
  st.uid = uid; const mod: any = await mods[path](); const qs = m === 'GET' ? `?invoice=${a.invoice}&contactId=${a.contact}&serviceId=${a.service}&metric=leads&key=leads&entity=${path.includes('saved-filters') ? 'leads' : 'contacts'}&pipelineId=${a.pipeline}&kind=contacts&limit=100&saleId=${a.sale}&productId=${a.product}&report=lines&q=` : '';
  const r = await mod[m](new NextRequest(`http://x/api${qs}`, { method: m, headers: { 'content-type': 'application/json', 'x-org-id': org, cookie: `rvx_org=${org}` }, ...(b ? { body: JSON.stringify(b) } : {}) }), { params: { id: PARAM(path, a), messageId: 'm' } });
  return { status: r.status, text: await r.text() };
}
afterAll(() => wipeOrgs(['mx-a', 'mx-b'])); // an organization with sales cannot simply be deleted, so other suites must not inherit one
beforeAll(async () => {
  await wipeOrgs(['mx-a', 'mx-b']); await prisma.customAgent.deleteMany({ where: { userId: { startsWith: 'mxa_' } } }); await prisma.customAgent.deleteMany({ where: { userId: { startsWith: 'mxb_' } } }); await prisma.user.deleteMany({ where: { OR: [{ id: { startsWith: 'mxa_' } }, { id: { startsWith: 'mxb_' } }] } });
  for (const p of ['mxa', 'mxb']) for (const u of ['o', 'g', 'h', 'v']) await prisma.user.create({ data: { id: `${p}_${u}`, email: `${p}_${u}@t.test`, name: u, emailVerified: new Date() } });
  ids.A = await seed('mx-a', MARK, 'mxa'); ids.B = await seed('mx-b', 'OWNB', 'mxb');
}, 60000);
const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];
async function attack(uid: string, own: Ids, only: (path: string, m: string) => boolean = () => true) {
  const before = await snap(ids.A.org), calls: { tag: string; status: number; leak: boolean }[] = [];
  for (const path of Object.keys(mods).sort()) {
    const mod = await mods[path]();
    for (const m of METHODS) if (mod[m] && only(path, m)) for (const b of bodies(path, m, ids.A, own)) {
      const x = await call(path, m, uid, ids.A.org, ids.A, own, b);
      calls.push({ tag: `${m} ${path.replace('/src/app/api/crm-core/', '').replace('/route.ts', '')} ${b?.action ?? ''} ${x.status}`, status: x.status, leak: /secreta/i.test(x.text) });
    }
  }
  const after = await snap(ids.A.org);
  return { calls, changed: TABLES.filter((t) => before[t] !== after[t]), tags: (f: (c: (typeof calls)[number]) => boolean) => calls.filter(f).map((c) => c.tag) };
}
it('another organization reads and changes nothing', async () => {
  const r = await attack('mxb_o', ids.B);
  expect(r.calls.length).toBeGreaterThan(100);
  expect(r.tags((c) => c.leak)).toEqual([]); expect(r.changed).toEqual([]); expect(r.tags((c) => c.status >= 500)).toEqual([]);
  // nor can it hang its own records on theirs
  const a = ids.A, orgId = ids.B.org;
  expect(await prisma.crmOpportunity.count({ where: { orgId, OR: [{ companyId: a.company }, { stageId: a.stage }, { leadId: a.lead }, { assigneeId: a.member }, { contactId: a.contact }] } })).toBe(0);
  expect(await prisma.crmContactTask.count({ where: { orgId, OR: [{ contactId: a.contact }, { leadId: a.lead }, { opportunityId: a.opp }, { assigneeId: a.member }] } })).toBe(0);
  expect(await prisma.crmAppointment.count({ where: { orgId, OR: [{ contactId: a.contact }, { serviceId: a.service }, { staffId: a.staff }] } })).toBe(0);
  expect(await prisma.crmSale.count({ where: { orgId, OR: [{ contactId: a.contact }, { salespersonId: a.member }, { opportunityId: a.opp }, { leadId: a.lead }, { items: { some: { productId: a.product } } }] } })).toBe(0);
  expect(await prisma.crmProduct.count({ where: { orgId, OR: [{ unitId: a.unit }, { categoryId: a.category }, { imageFileId: a.file }] } })).toBe(0); expect(await prisma.crmCommissionRule.count({ where: { orgId, OR: [{ productId: a.product }, { userId: a.member }] } })).toBe(0);
  expect(await prisma.crmTeamProfile.count({ where: { orgId, OR: [{ roleKey: a.role }, { reportsToId: a.member }] } })).toBe(0); expect(await prisma.crmSalesSettings.count({ where: { orgId, logoFileId: a.file } })).toBe(0);
  expect(await prisma.crmContactCompany.count({ where: { OR: [{ companyId: a.company, contactId: ids.B.contact }, { contactId: a.contact, companyId: ids.B.company }] } })).toBe(0);
}, 90_000);
it('signed out: every route refuses', async () => {
  const r = await attack('', ids.B);
  expect(r.tags((c) => c.status !== 401)).toEqual([]); expect(r.changed).toEqual([]);
}, 90_000);
it('a viewer changes nothing', async () => {
  const r = await attack('mxa_v', ids.A);
  expect(r.tags((c) => !c.tag.startsWith('GET') && c.status < 300)).toEqual([]); expect(r.changed).toEqual([]); expect(r.tags((c) => c.status >= 500)).toEqual([]);
}, 90_000);
it("an agent cannot open or change a colleague's customer", async () => {
  const r = await attack('mxa_g', ids.A, (p) => /\/(contacts|leads|conversations|opportunities|tasks|runs|sends|sales|payments|invoices|receipts|credit-notes|files)\/.*\[id\]/.test(p));
  expect(r.calls.length).toBeGreaterThan(15);
  expect(r.tags((c) => c.leak || c.status < 300 || c.status >= 500)).toEqual([]);
  // The diary is shared, so appointments can be read, but not changed.
  const d = await attack('mxa_g', ids.A, (p, m) => p.includes('/appointments/[id]') && m !== 'GET');
  expect(d.calls.length).toBeGreaterThan(5); expect(d.tags((c) => c.status !== 403)).toEqual([]); expect(d.changed).toEqual([]);
}, 90_000);
