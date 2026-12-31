/**
 * Organization isolation, on a REAL disposable MySQL: every /api/crm-core route is found by listing the files, so a new one is covered the day it is added.
 * Each is called with another organization's record ids. Nothing may be read, and nothing may change.
 */
import { it, vi, expect, beforeAll } from 'vitest';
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
  a.suggestion = `handoff:${a.conv}:1700000000000`; return a;
}
const TABLES = ['CrmContact', 'CrmLead', 'CrmCompany', 'CrmContactCompany', 'CrmInteraction', 'CrmDuplicate', 'CrmCustomField', 'CrmConversation', 'CrmConversationNote', 'CrmAppointment', 'CrmService', 'CrmStaff', 'CrmAutomation', 'CrmAutomationRun', 'CrmAutomationSend', 'CrmContactTask', 'CrmPipeline', 'CrmStage', 'CrmOpportunity', 'CrmSchedulingSettings', 'CrmProfile', 'CrmStageChange', 'CrmContactIdentity', 'CrmNotification', 'CrmNotificationPref', 'CrmSuggestionDecision', 'CrmSavedFilter', 'CrmImport', 'CrmDoNotContact'];
async function snap(org: string) { const out: Record<string, string> = {}; for (const t of TABLES) { const rows = t === 'CrmContactCompany' ? await prisma.$queryRawUnsafe(`SELECT cc.* FROM CrmContactCompany cc JOIN CrmContact c ON c.id=cc.contactId WHERE c.orgId=? ORDER BY 1,2`, org) : await prisma.$queryRawUnsafe(`SELECT * FROM ${t} WHERE orgId=? ORDER BY id`, org); out[t] = createHash('md5').update(JSON.stringify(rows, (_, v) => (typeof v === 'bigint' ? String(v) : v))).digest('hex'); } return out; }
const PARAM = (path: string, a: Ids) => path.includes('/import/[id]') ? a.import : path.includes('/runs/[id]') ? a.run : path.includes('/sends/') ? a.send : path.includes('/automations/') ? a.auto : path.includes('/companies/[id]') ? a.company : path.includes('/contacts/') ? a.contact : path.includes('/conversations/') ? a.conv : path.includes('/leads/') ? a.lead : path.includes('/opportunities/') ? a.opp : path.includes('/pipelines/') ? a.pipeline : path.includes('/appointments/') ? a.appt : path.includes('/tasks/') ? a.task : '';
const start = () => new Date(Date.now() + 2 * 864e5).toISOString();
function bodies(path: string, m: string, a: Ids, own: Ids): any[] {
  if (m === 'GET') return [undefined]; const s = (...x: string[]) => x.map((action) => ({ action }));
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
  st.uid = uid; const mod: any = await mods[path](); const qs = m === 'GET' ? `?contactId=${a.contact}&serviceId=${a.service}&metric=leads&key=leads&entity=${path.includes('saved-filters') ? 'leads' : 'contacts'}&pipelineId=${a.pipeline}&kind=contacts&limit=100&q=` : '';
  const r = await mod[m](new NextRequest(`http://x/api${qs}`, { method: m, headers: { 'content-type': 'application/json', 'x-org-id': org, cookie: `rvx_org=${org}` }, ...(b ? { body: JSON.stringify(b) } : {}) }), { params: { id: PARAM(path, a), messageId: 'm' } });
  return { status: r.status, text: await r.text() };
}
beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['mx-a', 'mx-b'] } } }); await prisma.customAgent.deleteMany({ where: { userId: { startsWith: 'mxa_' } } }); await prisma.customAgent.deleteMany({ where: { userId: { startsWith: 'mxb_' } } }); await prisma.user.deleteMany({ where: { OR: [{ id: { startsWith: 'mxa_' } }, { id: { startsWith: 'mxb_' } }] } });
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
  const r = await attack('mxa_g', ids.A, (p) => /\/(contacts|leads|conversations|opportunities|tasks|runs|sends)\/.*\[id\]/.test(p));
  expect(r.calls.length).toBeGreaterThan(15);
  expect(r.tags((c) => c.leak || c.status < 300 || c.status >= 500)).toEqual([]);
  // The diary is shared, so appointments can be read, but not changed.
  const d = await attack('mxa_g', ids.A, (p, m) => p.includes('/appointments/[id]') && m !== 'GET');
  expect(d.calls.length).toBeGreaterThan(5); expect(d.tags((c) => c.status !== 403)).toEqual([]); expect(d.changed).toEqual([]);
}, 90_000);
