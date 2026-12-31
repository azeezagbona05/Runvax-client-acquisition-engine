/** The first-customer guide (ticked from real records only) and the watch on scheduled jobs. Real disposable MySQL. */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
const { st } = vi.hoisted(() => { process.env.ADMIN_EMAILS = 'boss@t.test'; process.env.SMTP_HOST ??= 'smtp.t.test'; return { st: { uid: 'fc_o', admin: true, mails: [] as { html: string }[], breaks: false } }; });
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: st.uid }), requireUser: async () => ({ ok: true, userId: st.uid }) }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<any>()), createTransporter: () => ({ sendMail: async (m: { html: string }) => { st.mails.push(m); return {}; } }) }));
vi.mock('@/lib/adminAuth', () => ({ requireAdmin: async () => (st.admin ? { ok: true, email: 'a@t.test' } : { ok: false, response: new Response('{}', { status: 403 }) }) }));
vi.mock('@/lib/adminOps', async (o) => ({ ...(await o<any>()), getOrCreateTodaysAdminBrief: async () => ({ summary: 'Hello', date: '2026-01-01', recommendations: [] }) }));
vi.mock('@/lib/crm/scheduling/service', async (o) => { const m = await o<any>(); return { ...m, sweepAttempts: async () => { if (st.breaks) throw new Error('down'); return m.sweepAttempts(); } }; });
import { prisma } from '@/lib/prisma';
import * as route from '@/app/api/crm-core/first-customer/route';
import { GET as health } from '@/app/api/health/route';
import { GET as adminOverview } from '@/app/api/admin/overview/route';
import { GET as brief } from '@/app/api/cron/admin-daily-brief/route';
import { GET as crmJob } from '@/app/api/cron/crm-reminders/route';
import { saveSetup } from '@/lib/crm/core/setup';
import { setAutoErase, getAutoErase } from '@/lib/crm/core/erase';
import { saveService } from '@/lib/crm/scheduling/config';
import { notifyDueTasks } from '@/lib/crm/core/notify';
import { sendDueReminders } from '@/lib/crm/scheduling/notify';
import { JOBS, jobHealth } from '@/lib/jobWatch';
import type { Guide } from '@/lib/crm/core/firstCustomer';
import type { Actor } from '@/lib/crm/core/service';

let ORG = '', OTHER = '';
const act = (role: Actor['role'] = 'owner'): Actor => ({ orgId: ORG, userId: 'fc_o', role });
const req = (org: string, b?: unknown) => new NextRequest('http://x/x', { ...(b === undefined ? {} : { method: 'POST', body: JSON.stringify(b) }), headers: { 'x-org-id': org, cookie: `rvx_org=${org}` } } as never);
const guide = async (u = 'fc_o', org = ORG) => { st.uid = u; return (await (await route.GET(req(org))).json()) as Guide; };
const step = (g: Guide, id: string) => g.steps.find((s) => s.id === id)!;
const cron = (path: string, key = 'secret') => new NextRequest(`http://x/api/${path}`, { headers: { authorization: `Bearer ${key}` } });

beforeAll(async () => {
  process.env.CRON_SECRET = 'secret';
  for (const u of ['o', 'a', 'm', 'g', 'v', 'x']) await prisma.user.create({ data: { id: `fc_${u}`, email: `fc_${u}@t.test`, name: u, emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'G', slug: 'fc-one', kind: 'personal', createdById: 'fc_o', legacyOwnerUserId: 'fc_o' } })).id; OTHER = (await prisma.organization.create({ data: { name: 'H', slug: 'fc-two', kind: 'business', createdById: 'fc_x' } })).id;
  for (const [u, role] of [['o', 'owner'], ['a', 'admin'], ['m', 'manager'], ['g', 'agent'], ['v', 'viewer']]) await prisma.membership.create({ data: { orgId: ORG, userId: `fc_${u}`, role } });
  await prisma.membership.create({ data: { orgId: OTHER, userId: 'fc_x', role: 'owner' } });
});

describe('the first-customer guide', () => {
  it('starts empty, and is only for people who can act on it', async () => {
    const g = await guide(); expect(g).toMatchObject({ show: true, done: 0 }); expect(g.steps.map((s) => s.id)).toEqual(['email', 'door', 'hours', 'people']);
    expect(step(await guide('fc_m'), 'email').mine).toBe(false); expect(step(await guide('fc_a'), 'email').mine).toBe(true);
    for (const u of ['fc_g', 'fc_v']) expect(await guide(u)).toEqual({ show: false, hidden: false, done: 0, steps: [] });
  });
  it('ticks each step only for the real thing, in this organization', async () => {
    const agent = (o: object) => prisma.customAgent.create({ data: { userId: 'fc_o', kind: 'assistant', name: 'A', status: 'active', publicKey: `rva_fc${Math.random()}`.slice(0, 24), config: {}, ...o } });
    // Near misses: a draft agent, one that only answers staff, another organization's, a broken mailbox, a service nobody does, an archived contact.
    await agent({ orgId: ORG, status: 'draft' }); await agent({ orgId: ORG, config: { template: 'internal' } }); await agent({ orgId: ORG, kind: 'visibility' }); await agent({ orgId: OTHER, userId: 'fc_x' });
    await prisma.orgIntegration.create({ data: { orgId: ORG, provider: 'mailbox', status: 'error', connectedById: 'fc_o' } });
    const svc = (await saveService(act(), null, { name: 'Check-up', durationMin: 30 })) as { id: string };
    await prisma.crmContact.create({ data: { orgId: ORG, name: 'Old', deletedAt: new Date() } }); await prisma.crmContact.create({ data: { orgId: OTHER, name: 'Theirs' } });
    let g = await guide(); expect(g.done).toBe(0); expect(step(g, 'email').found).toBe('Needs reconnecting');
    await prisma.orgIntegration.updateMany({ where: { orgId: ORG }, data: { status: 'connected' } }); expect(step(await guide(), 'email').done).toBe(true);
    const old = await agent({ orgId: null }); expect(step(await guide(), 'door').found).toBe('On: AI Receptionist'); // made before organizations existed
    await prisma.customAgent.delete({ where: { id: old.id } }); expect(step(await guide(), 'door').done).toBe(false);
    await prisma.crmSchedulingSettings.create({ data: { orgId: ORG, bookingOn: true } }); expect(step(await guide(), 'door').found).toBe('On: booking page');
    const staff = await prisma.crmStaff.create({ data: { orgId: ORG, name: 'Dr' } as any }); await prisma.crmStaffService.create({ data: { staffId: staff.id, serviceId: svc.id } as any }); expect(step(await guide(), 'hours').done).toBe(false);
    await prisma.crmAvailabilityRule.create({ data: { orgId: ORG, staffId: staff.id, weekday: 1, startMin: 540, endMin: 1020 } }); expect(step(await guide(), 'hours')).toMatchObject({ done: true, found: '1 service can be booked' });
    g = await guide(); expect(g).toMatchObject({ show: true, done: 3 });
    await prisma.crmContact.create({ data: { orgId: ORG, name: 'Ada' } }); expect(await guide()).toMatchObject({ show: false, done: 4 });
    expect((await guide('fc_x', OTHER)).done).toBe(2); // their own agent and contact, nothing of ours
  });
  it('can be hidden and shown again by managers, without losing other settings', async () => {
    await prisma.crmContact.deleteMany({ where: { orgId: ORG } }); await saveSetup(act(), { defaultCountryCode: '44' }); await setAutoErase(act(), true); const since = (await getAutoErase(act())).since;
    for (const u of ['fc_g', 'fc_v']) { st.uid = u; expect((await route.POST(req(ORG, { hidden: true }))).status).toBe(403); }
    st.uid = 'fc_m'; expect((await route.POST(req(ORG, { hidden: 'yes' }))).status).toBe(400); expect(await (await route.POST(req(ORG, { hidden: true }))).json()).toMatchObject({ show: false, hidden: true });
    await saveSetup(act(), { defaultCountryCode: '1' }); expect((await guide()).show).toBe(false); expect((await getAutoErase(act())).since).toEqual(since);
    st.uid = 'fc_m'; expect(await (await route.POST(req(ORG, { hidden: false }))).json()).toMatchObject({ show: true, hidden: false });
    expect((await prisma.crmProfile.findUniqueOrThrow({ where: { orgId: ORG } })).capabilities).toMatchObject({ defaultCountryCode: '1', autoErase: { by: 'fc_o' } });
  });
});

describe('the watch on scheduled jobs', () => {
  const now = new Date('2026-12-31T13:11:00Z'), set = (name: string, at: Date) => prisma.jobRun.upsert({ where: { name }, create: { name, lastRunAt: at }, update: { lastRunAt: at } });
  const all = async (at: Date) => { for (const j of JOBS) await set(j.name, at); };
  const state = async (name: string, at = now) => (await jobHealth(at)).find((j) => j.name === name)!.state;
  beforeEach(async () => { await prisma.jobRun.deleteMany({}); });
  it('covers every job there is', async () => {
    const { readdirSync } = await import('node:fs'); const known = new Set(JOBS.map((j) => j.name));
    // Replaced by lifecycle-emails, and the parked Career Agent.
    expect(readdirSync('src/app/api/cron').filter((n) => !known.has(n))).toEqual(['career-discover', 'career-reminders', 'onboarding-emails']);
  });
  it('notices a frequent job that only runs once a day, and leaves daily ones alone', async () => {
    await all(new Date('2026-12-31T05:45:07Z'));
    expect(await state('crm-reminders')).toBe('late'); expect(await state('expire-plans')).toBe('ok');
    await set('crm-reminders', new Date('2026-12-31T13:00:00Z')); expect(await state('crm-reminders')).toBe('ok');
    expect(await state('expire-plans', new Date('2027-01-01T06:30:00Z'))).toBe('ok'); expect(await state('expire-plans', new Date('2027-01-01T08:00:00Z'))).toBe('late');
  });
  it('tells a missing job from one nothing needs', async () => {
    expect(await state('crm-reminders')).toBe('never'); expect(await state('run-tasks')).toBe('idle');
    await prisma.agentTask.create({ data: { userId: 'fc_o', type: 'x', status: 'pending', scheduledAt: new Date(Date.now() - 60_000) } }); expect(await state('run-tasks')).toBe('never');
    expect((await jobHealth(now, [{ ...JOBS[0], needed: async () => { throw new Error('down'); } }]))[0].state).toBe('never');
  });
  it('shows in the admin Overview, the health check and the daily email, and to nobody else', async () => {
    await all(new Date()); await set('crm-reminders', new Date(Date.now() - 7 * 3_600_000));
    const a = await (await adminOverview(new NextRequest('http://x/api/admin/overview'))).json(); expect(a.jobs.filter((j: { state: string }) => j.state === 'late').map((j: { name: string }) => j.name)).toEqual(['crm-reminders']);
    st.admin = false; expect((await adminOverview(new NextRequest('http://x/api/admin/overview'))).status).toBe(403); st.admin = true;
    const h = await health(cron('health')); expect(h.status).toBe(503); expect((await h.json()).stale).toEqual(['crm-reminders']);
    const open = await health(new NextRequest('http://x/api/health')); expect(open.status).toBe(200); expect(await open.json()).toEqual({ ok: true });
    st.mails = []; await brief(cron('cron/admin-daily-brief')); expect(st.mails).toHaveLength(1); expect(st.mails[0].html).toContain('CRM reminders and follow-ups');
    await set('crm-reminders', new Date()); expect((await health(cron('health'))).status).toBe(200); st.mails = []; await brief(cron('cron/admin-daily-brief')); expect(st.mails[0].html).not.toContain('Background jobs');
  });
});

describe('the CRM job', () => {
  it('needs the secret, records its run, and answers with every part of the work', async () => {
    expect((await crmJob(cron('cron/crm-reminders', 'wrong'))).status).toBe(401);
    const r = await crmJob(cron('cron/crm-reminders')); expect(r.status).toBe(200); const j = await r.json();
    for (const k of ['sent', 'skipped', 'abandoned', 'dueTasks', 'imports', 'erased', 'google', 'inboxes', 'automations']) expect(j).toHaveProperty(k);
    await vi.waitFor(async () => expect(await prisma.jobRun.count({ where: { name: 'crm-reminders' } })).toBe(1));
  });
  it('starts nothing after its time is up, and does it next time', async () => {
    const c = await prisma.crmContact.create({ data: { orgId: ORG, name: 'Due', email: 'due@t.test', emailNorm: 'due@t.test' } });
    await prisma.crmContactTask.create({ data: { orgId: ORG, contactId: c.id, title: 'Ring', dueAt: new Date(Date.now() - 60_000), assigneeId: 'fc_m' } });
    await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: c.id, status: 'confirmed', startsAt: new Date(Date.now() + 3_600_000), endsAt: new Date(Date.now() + 5_400_000) } });
    const past = Date.now() - 1; st.mails = [];
    expect(await notifyDueTasks(new Date(), past)).toBe(0); expect(await sendDueReminders(new Date(), 200, past)).toEqual({ sent: 0, skipped: 0 }); expect(st.mails).toHaveLength(0);
    const j = await (await crmJob(cron('cron/crm-reminders'))).json(); expect(j).toMatchObject({ dueTasks: 1, sent: 1 });
  });
  it('tells the scheduler when a part fails, and still does the rest', async () => {
    st.breaks = true; const r = await crmJob(cron('cron/crm-reminders')); st.breaks = false;
    expect(r.status).toBe(500); expect(await r.json()).toMatchObject({ abandoned: 0, automations: { held: 0 } });
  });
});
