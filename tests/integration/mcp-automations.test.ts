/** Automations through a connected AI app, on a real disposable MySQL, with the real engine. Mail is captured, never sent. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const { who, mails } = vi.hoisted(() => ({ who: { id: '' }, mails: [] as { to: string; subject: string }[] }));
const guard = vi.hoisted(() => async () => ({ ok: true, userId: who.id }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: guard, requireUser: guard }));
vi.mock('@/lib/org/integrations', async (o) => ({ ...(await o<object>()), loadOrgMailbox: async () => ({ fromAddress: 'team@au.test', fromName: 'Team', transport: { sendMail: async (m: { to: string; subject: string }) => { mails.push(m); return {}; } } }) }));
import { prisma } from '@/lib/prisma';
import { fireTrigger, tick } from '@/lib/crm/automation/engine';
import { decideSend, saveAutomation, setAutomationStatus } from '@/lib/crm/automation/service';
import { listPipelines } from '@/lib/crm/core/pipeline';
import { recordEnquiry, type Actor } from '@/lib/crm/core/service';
import { saveService } from '@/lib/crm/scheduling/config';
import { allScopes } from '@/lib/mcp/scopes';
import { APP, call, connect, person, run } from '../helpers/mcp';

type P = { id: string; org: string }; let a: P, b: P, agent: P, access: string, other: string, asAgent: string, asManager: string, asViewer: string, boss: Actor;
const DAY = 86_400_000, row = (id: string) => prisma.crmAutomation.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: { position: 'asc' } } } });
const mail = { type: 'email', subject: 'Hello {{firstName}}', message: 'Hi {{firstName}}, thanks for asking {{business}}.' }, always = { send_from_hour: 0, send_until_hour: 24, weekdays_only: false };
const draft = async (o: object = {}, t = access) => (await call(t, 'create_automation_draft', { name: `Auto ${Math.random()}`, trigger: 'lead_created', steps: [mail], ...always, ...o }));
const details = async (id: string, t = access) => (await call(t, 'get_automation_details', { automation_id: id })).data;
const on = async (id: string, t = access) => call(t, 'activate_automation', { automation_id: id, version: (await row(id)).updatedAt.toISOString() });
const enquiry = (tag: string, org = a.org) => recordEnquiry(org, { name: `${tag} Smith`, email: `${tag}-${run}@au.test`, quiet: true });
const mailbox = (org: string) => prisma.orgIntegration.create({ data: { orgId: org, provider: 'mailbox', status: 'connected', connectedById: a.id } });

beforeAll(async () => {
  Object.assign(process.env, { MCP_CONNECTIONS: '1', NEXTAUTH_URL: APP, ORG_SCOPED_READS: '1' }); process.env.NEXTAUTH_SECRET ??= 'x'.repeat(40); for (const k of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY']) delete process.env[k];
  a = await person('aa'); b = await person('ab'); agent = await person('ag', a.org, 'agent'); const m = await person('am', a.org, 'manager'), v = await person('av', a.org, 'viewer'); boss = { orgId: a.org, userId: a.id, role: 'owner' };
  const link = async (id: string, org: string) => { who.id = id; return (await connect([org])).access; }; other = await link(b.id, b.org); asAgent = await link(agent.id, a.org); asManager = await link(m.id, a.org); asViewer = await link(v.id, a.org); access = await link(a.id, a.org);
});
beforeEach(() => { mails.length = 0; });

describe('drafting', () => {
  it('needs something connected before it can go on, and says so', async () => {
    const d = (await draft()).data; expect(d).toMatchObject({ status: 'draft', person_approves_messages: true, messages_customers: true, switching_on: { possible_here: false } }); expect(d.switching_on.problem).toMatch(/mailbox/);
    const r = await on(d.automation_id); expect(r.category).toBe('conflict'); expect(r.text).toMatch(/mailbox/); expect((await row(d.automation_id)).status).toBe('draft'); await mailbox(a.org); await mailbox(b.org);
  });
  it('saves every kind of step as asked, always asks a person first, and a repeat makes no second one', async () => {
    const args = { name: 'Welcome', trigger: 'lead_created', only_sources: ['website_form'], stop_when: ['replied'], ...always, idempotency_key: `welcome-${run}`, steps: [mail, { type: 'ai_email', wait_minutes: 1440, instructions: 'Ask if they have questions' }, { type: 'task', subject: 'Ring them', person_id: agent.id, due_in_days: 3, priority: 'high' }, { type: 'assign' }, { type: 'notify', subject: 'New lead' }] };
    const d = (await call(access, 'create_automation_draft', args)).data; expect(d).toMatchObject({ repeated: false, trigger: 'lead_created', only_sources: ['website_form'], stop_when: ['replied'], sending_hours: { from_hour: 0, until_hour: 24, weekdays_only: false }, open_in_runvax: `${APP}/crm/follow-ups` });
    expect(d.steps).toMatchObject([{ number: 1, type: 'email', message: mail.message, person: null }, { type: 'ai_email', wait_minutes: 1440, subject: null, instructions: 'Ask if they have questions' }, { type: 'task', subject: 'Ring them', person: 'ag', person_id: agent.id, due_in_days: 3, priority: 'high' }, { type: 'assign', person: 'The team’s assignment rule', person_id: null }, { type: 'notify', person: 'Whoever has the customer' }]);
    expect((await call(access, 'create_automation_draft', args)).data).toMatchObject({ repeated: true, automation_id: d.automation_id }); expect(await prisma.crmAutomation.count({ where: { orgId: a.org, name: 'Welcome' } })).toBe(1);
    expect(await row(d.automation_id)).toMatchObject({ requireApproval: true, status: 'draft', createdById: a.id }); expect(await prisma.orgAuditLog.findFirst({ where: { orgId: a.org, action: 'crm.automation.saved', targetId: d.automation_id } })).toMatchObject({ actorLabel: 'via Claude', targetName: 'Welcome' });
  });
  it('refuses what would do nothing or could never start, instead of dropping it quietly', async () => {
    const bad: [object, RegExp][] = [
      [{ steps: [{ type: 'notify', subject: 'x', message: 'lost' }] }, /notify does not use message/], [{ steps: [{ ...mail, person_id: agent.id }] }, /email does not use person_id/], [{ steps: [{ type: 'email', message: 'no subject' }] }, /subject/], [{ steps: [{ ...mail, message: 'Hi {{nickname}}' }] }, /nickname/],
      [{ steps: [{ type: 'ai_email', instructions: 'x', message: 'fallback' }] }, /both subject and message/], [{ steps: [{ type: 'telegram', message: 'x'.repeat(1001) }] }, /1000/], [{ steps: [{ type: 'whatsapp', whatsapp_template_id: 'nope' }] }, /template/], [{ steps: [{ type: 'assign', person_id: b.id }] }, /team/],
      [{ only_service_ids: ['x'] }, /does not apply/], [{ quiet_days: 5 }, /does not apply/], [{ trigger: 'appointment_booked', only_sources: ['manual'] }, /does not apply/], [{ trigger: 'appointment_booked', only_service_ids: ['nope'] }, /service/], [{ send_from_hour: 18, send_until_hour: 9 }, /window/], [{ require_approval: false }, /require_approval/],
    ];
    const n = await prisma.crmAutomation.count({ where: { orgId: a.org } }); for (const [o, why] of bad) { const r = await draft(o); expect(r.category, JSON.stringify(o)).toBe('invalid_input'); expect(r.text).toMatch(why); } expect(await prisma.crmAutomation.count({ where: { orgId: a.org } })).toBe(n);
  });
  it('edits only what was asked, and drops conditions the new trigger cannot check', async () => {
    const svc = (await saveService(boss, null, { name: 'Check-up', durationMin: 30 })).id, d = (await draft({ only_sources: ['manual'] })).data, id = d.automation_id;
    const e = (await call(access, 'update_automation_draft', { automation_id: id, version: d.version, name: 'Renamed' })).data; expect(e).toMatchObject({ name: 'Renamed', only_sources: ['manual'], steps: d.steps, sending_hours: d.sending_hours }); expect(e.version).not.toBe(d.version);
    const f = (await call(access, 'update_automation_draft', { automation_id: id, version: e.version, trigger: 'appointment_booked', only_service_ids: [svc, svc], steps: [{ type: 'task', subject: 'Prepare' }] })).data; expect(f).toMatchObject({ trigger: 'appointment_booked', only_sources: [], only_service_ids: [svc], messages_customers: false, steps: [{ type: 'task', due_in_days: 1, priority: 'normal' }] });
    expect((await call(access, 'update_automation_draft', { automation_id: id, version: f.version })).text).toMatch(/what to change/); expect((await call(access, 'update_automation_draft', { automation_id: id, version: d.version, name: 'Old view' })).category).toBe('conflict'); expect((await row(id)).name).toBe('Renamed');
  });
  it('two edits of the same version at once: one is saved whole, the other is refused', async () => {
    const d = (await draft()).data, edit = (t: string) => call(access, 'update_automation_draft', { automation_id: d.automation_id, version: d.version, name: t, steps: [{ ...mail, subject: t }, { type: 'task', subject: t }] });
    const r = await Promise.all(['One', 'Two', 'Three'].map(edit)); expect(r.filter((x) => !x.failed)).toHaveLength(1); const now = await row(d.automation_id); expect(now.steps.map((s) => s.subject)).toEqual([now.name, now.name]);
  });
});

describe('switching on', () => {
  it('runs the draft for a new enquiry, and nothing reaches the customer until a person approves', async () => {
    const d = (await draft({ steps: [mail, { type: 'task', subject: 'Ring them' }] })).data; expect(d.switching_on).toMatchObject({ possible_here: true, problem: null });
    const r = (await on(d.automation_id)).data; expect(r).toMatchObject({ status: 'active' }); expect(r.note).toMatch(/approves each message/); expect((await on(d.automation_id)).text).toMatch(/already on/); expect((await details(d.automation_id)).switching_on).toBeNull();
    const c = await enquiry('ada'); await fireTrigger(a.org, 'lead_created', { contactId: c.contactId, leadId: c.leadId }); await tick(); await tick(); expect(mails).toEqual([]);
    const h = (await call(access, 'get_automation_execution_history', { automation_id: d.automation_id })).data; expect(h.runs).toMatchObject([{ customer_id: c.contactId, customer: 'ada Smith', status: 'running', steps: [{ number: 1, subject: 'Hello ada', result: 'waiting_for_approval', sent_at: null }] }]);
    expect((await call(access, 'list_automations')).data.messages_waiting_for_approval).toBeGreaterThan(0);
    await decideSend(boss, (await prisma.crmAutomationSend.findFirstOrThrow({ where: { runId: h.runs[0].run_id } })).id, { action: 'approve' }); await tick(); expect(mails.map((m) => m.to)).toEqual([`ada-${run}@au.test`]);
    const after = (await call(access, 'get_automation_execution_history', { customer_id: c.contactId, status: 'completed' })).data.runs; expect(after).toMatchObject([{ status: 'completed', steps: [{ result: 'sent' }, { result: 'done', subject: 'Ring them' }] }]); expect(JSON.stringify(after)).not.toContain('thanks for asking'); // wording is read elsewhere
    expect(await prisma.orgAuditLog.findFirst({ where: { orgId: a.org, action: 'crm.automation.status', targetId: d.automation_id } })).toMatchObject({ actorId: a.id, actorLabel: 'via Claude' });
  });
  it('is refused when it changed after it was read, even at the same moment', async () => {
    const d = (await draft()).data, id = d.automation_id; await saveAutomation(boss, id, { name: 'Changed by a person', steps: [{ mode: 'template', subject: 'Other', body: 'Other words' }] });
    const r = await call(access, 'activate_automation', { automation_id: id, version: d.version }); expect(r.category).toBe('conflict'); expect(r.text).toMatch(/changed since/); expect((await row(id)).status).toBe('draft');
    for (let i = 0; i < 5; i++) { const x = (await draft()).data, [go, edit] = await Promise.all([call(access, 'activate_automation', { automation_id: x.automation_id, version: x.version }), call(access, 'update_automation_draft', { automation_id: x.automation_id, version: x.version, name: 'Raced' })]); expect([go, edit].filter((y) => !y.failed), String(i)).toHaveLength(1); expect(await row(x.automation_id)).toMatchObject(go.failed ? { status: 'draft', name: 'Raced' } : { status: 'active', name: x.name }); await setAutomationStatus(boss, x.automation_id, 'archive'); }
  });
  it('one that sends without approval can be neither changed nor switched on here', async () => {
    const d = (await draft()).data, id = d.automation_id; await saveAutomation(boss, id, { requireApproval: false }); const now = await details(id); expect(now).toMatchObject({ person_approves_messages: false, switching_on: { possible_here: false } });
    for (const [t, o] of [['activate_automation', {}], ['update_automation_draft', { steps: [mail] }]] as const) { const r = await call(access, t, { automation_id: id, version: now.version, ...o }); expect(r.category).toBe('conflict'); expect(r.text).toMatch(/only a person in RUNVAX/); }
    expect(await row(id)).toMatchObject({ status: 'draft', requireApproval: false }); await setAutomationStatus(boss, id, 'activate'); await call(access, 'pause_automation', { automation_id: id }); expect((await on(id)).text).toMatch(/only a person in RUNVAX/); expect((await row(id)).status).toBe('paused');
  });
  it('says how many existing leads it starts with, and that is how many it does', async () => {
    const quiet = await Promise.all(['q1', 'q2', 'q3'].map((t) => enquiry(t))); const old = new Date(Date.now() - 10 * DAY); for (const q of quiet) { await prisma.crmLead.update({ where: { id: q.leadId! }, data: { createdAt: old, lastInteractionAt: old } }); await prisma.crmContact.update({ where: { id: q.contactId }, data: { lastInteractionAt: old } }); }
    await prisma.crmContact.update({ where: { id: quiet[2].contactId }, data: { emailOptOutAt: new Date() } });
    const d = (await draft({ trigger: 'lead_inactive', quiet_days: 5 })).data; expect(d).toMatchObject({ quiet_days: 5, switching_on: { existing_leads_that_start: 2 } }); expect((await on(d.automation_id)).data.existing_leads_that_start).toBe(2); await tick(); await tick(); expect(await prisma.crmAutomationRun.count({ where: { automationId: d.automation_id } })).toBe(2);
    expect((await call(access, 'pause_automation', { automation_id: d.automation_id })).data).toMatchObject({ status: 'paused', customers_waiting: 2 }); expect((await call(access, 'pause_automation', { automation_id: d.automation_id })).data.status).toBe('paused');
    const s = await prisma.crmAutomationSend.findFirstOrThrow({ where: { run: { automationId: d.automation_id } } }); await decideSend(boss, s.id, { action: 'approve' }); await tick(); expect(mails).toEqual([]); // paused: held
    expect((await details(d.automation_id)).switching_on).toMatchObject({ existing_leads_that_start: 0, customers_who_continue: 2, approved_messages_waiting: 1 }); expect((await call(access, 'update_automation_draft', { automation_id: d.automation_id, version: (await details(d.automation_id)).version, name: 'New name' })).text).toMatch(/already been switched on/);
    const back = (await on(d.automation_id)).data; expect(back).toMatchObject({ customers_who_continue: 2, approved_messages_waiting: 1 }); expect(back.note).toMatch(/already approved/); await tick(); expect(mails).toHaveLength(1);
    await setAutomationStatus(boss, d.automation_id, 'archive'); expect((await on(d.automation_id)).text).toMatch(/archived/); expect((await call(access, 'pause_automation', { automation_id: d.automation_id })).category).toBe('conflict');
  });
});

describe('who may do what', () => {
  it('lists choices that really work, and filters by state', async () => {
    expect((await call(asViewer, 'list_automations', { show_choices: true })).data.choices.stages).toEqual([]); expect(await prisma.crmPipeline.count({ where: { orgId: a.org } })).toBe(0); await listPipelines(boss); // looking makes no pipeline
    const l = (await call(asViewer, 'list_automations', { show_choices: true })).data; expect(l.choices).toMatchObject({ connected: { whatsapp: false, telegram: false }, whatsapp_templates: [], services: [{ name: 'Check-up' }] }); expect(l.choices.triggers.map((t: { trigger: string }) => t.trigger)).toContain('deal_won');
    for (const s of [l.choices.stages[0]]) expect((await draft({ trigger: 'deal_stage_changed', only_stage_ids: [s.stage_id] })).data.only_stage_ids).toEqual([s.stage_id]); for (const t of l.choices.triggers) expect((await draft({ trigger: t.trigger, steps: [{ type: 'task', subject: 'x' }] })).failed, t.trigger).toBe(false);
    const d = (await call(access, 'list_automations', { status: 'draft' })).data; expect(d.choices).toBeNull(); expect(d.total).toBe(d.automations.length); expect(d.automations.every((x: { status: string }) => x.status === 'draft')).toBe(true);
  });
  it('needs a manager to write, edit, switch on or pause, and the right permission', async () => {
    const d = (await draft({}, asManager)).data, id = d.automation_id, v = d.version; expect(d.status).toBe('draft');
    for (const t of [asAgent, asViewer]) { expect((await draft({}, t)).category).toBe('forbidden'); for (const [n, o] of [['update_automation_draft', { version: v, name: 'xx' }], ['activate_automation', { version: v }], ['pause_automation', {}]] as const) expect((await call(t, n, { automation_id: id, ...o })).category, n).toBe('forbidden'); expect((await details(id, t)).name).toBe(d.name); }
    who.id = a.id; const limited = (await connect([a.org], allScopes().filter((s) => s !== 'automations:execute'))).access; expect((await call(limited, 'activate_automation', { automation_id: id, version: v })).http).toBe(403); expect(await row(id)).toMatchObject({ status: 'draft', updatedAt: new Date(v) });
  });
  it('another organization’s automations and customers stay out of reach', async () => {
    const d = (await draft({ name: 'SECRET plan' })).data, id = d.automation_id, before = await row(id), c = await enquiry('hidden');
    for (const [n, o] of [['get_automation_details', {}], ['update_automation_draft', { version: d.version, name: 'xx' }], ['activate_automation', { version: d.version }], ['pause_automation', {}], ['get_automation_execution_history', {}]] as const) { const r = await call(other, n, { automation_id: id, ...o }); expect(r.category, n).toBe('not_found'); expect(r.text).not.toContain('SECRET'); }
    expect((await call(other, 'get_automation_execution_history', { customer_id: c.contactId })).category).toBe('not_found'); expect((await call(other, 'list_automations', { show_choices: true })).data).toMatchObject({ total: 0, choices: { services: [], stages: [] } }); expect((await call(other, 'get_automation_execution_history')).data.runs).toEqual([]);
    expect(await row(id)).toEqual(before);
  });
  it('an agent sees history only for customers they may see', async () => {
    const d = (await draft()).data; await on(d.automation_id); const [mine, theirs] = [await enquiry('mine'), await enquiry('theirs')]; await prisma.crmContact.update({ where: { id: theirs.contactId }, data: { assigneeId: a.id } });
    for (const c of [mine, theirs]) await fireTrigger(a.org, 'lead_created', { contactId: c.contactId, leadId: c.leadId });
    expect((await call(access, 'get_automation_execution_history', { automation_id: d.automation_id })).data.runs).toHaveLength(2); expect((await call(access, 'get_automation_execution_history', { automation_id: d.automation_id, limit: 1 })).data).toMatchObject({ more: true });
    expect((await call(asAgent, 'get_automation_execution_history', { automation_id: d.automation_id })).data.runs).toMatchObject([{ customer_id: mine.contactId }]); expect((await call(asAgent, 'get_automation_execution_history', { customer_id: theirs.contactId })).category).toBe('not_found');
  });
});
