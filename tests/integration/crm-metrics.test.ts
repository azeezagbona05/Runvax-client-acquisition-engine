import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { dashboard, saveMetricSettings, getProfile } from '@/lib/crm/metrics/metrics';
import { exportReport } from '@/lib/crm/metrics/reports';
import { resolveRange } from '@/lib/crm/metrics/range';
import { saveSettings } from '@/lib/crm/scheduling/config';
import { parseCsv } from '@/lib/crm/core/normalize';
import type { Actor } from '@/lib/crm/core/service';

let ORG = '', OTHER = '', EMPTY = '', S1 = '';
const TZ = 'Africa/Lagos';
const owner = (o = ORG): Actor => ({ orgId: o, userId: 'mt_owner', role: 'owner' });
const manager = (): Actor => ({ orgId: ORG, userId: 'mt_mgr', role: 'manager' });
const agent = (): Actor => ({ orgId: ORG, userId: 'mt_agent', role: 'agent' });
const ago = (days: number, extraMs = 0) => new Date(Date.now() - days * 86_400_000 + extraMs);
const HOUR = 3_600_000;
const val = (res: Awaited<ReturnType<typeof dashboard>>, id: string) => { for (const g of res.groups) { const x = g.metrics.find((y) => y.id === id); if (x) return x; } const t = res.today.find((y) => y.id === id); if (t) return t; throw new Error('no metric ' + id); };

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['mt-main', 'mt-other', 'mt-empty'] } } });
  await prisma.user.deleteMany({ where: { id: { in: ['mt_owner', 'mt_mgr', 'mt_agent', 'mt_peer'] } } });
  for (const id of ['mt_owner', 'mt_mgr', 'mt_agent', 'mt_peer']) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id === 'mt_peer' ? 'Peer Person' : id, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: 'mt_owner' } })).id;
  ORG = await mk('mt-main'); OTHER = await mk('mt-other'); EMPTY = await mk('mt-empty');
  await saveSettings(owner(), { timezone: TZ }); await saveSettings(owner(EMPTY), { timezone: TZ }); await saveSettings(owner(OTHER), { timezone: TZ });
  const today = resolveRange({ preset: 'today' }, TZ);

  const contact = (o: string, name: string, extra: Record<string, unknown> = {}) => prisma.crmContact.create({ data: { orgId: o, name, email: `${name.replace(/\W/g, '').toLowerCase()}@mt.test`, ...extra } });
  const c1 = await contact(ORG, 'C1'), c2 = await contact(ORG, 'C2', { createdAt: ago(5) }), c3 = await contact(ORG, 'C3', { emailOptOutAt: new Date() });
  const c4 = await contact(ORG, '=HYPERLINK("http://evil.test")', { assigneeId: 'mt_peer', name: '=HYPERLINK("http://evil.test")' });
  await contact(ORG, 'Gone', { deletedAt: new Date() }); await contact(OTHER, 'O1');
  const lead = (o: string, c: string, extra: Record<string, unknown> = {}) => prisma.crmLead.create({ data: { orgId: o, contactId: c, source: 'manual', ...extra } });
  await lead(ORG, c1.id, { source: 'ai_receptionist', sourceRef: 'chat-1', status: 'converted', convertedAt: new Date(), createdAt: new Date() });
  await lead(ORG, c2.id, { createdAt: ago(5) }); await lead(ORG, c2.id, { source: 'website_form', status: 'lost', createdAt: ago(5), sourceRef: 'x' });
  await lead(ORG, c1.id, { createdAt: ago(45), status: 'converted', source: 'website_form', sourceRef: 'old' }); // previous period
  await lead(ORG, c4.id, { assigneeId: 'mt_peer', sourceRef: 'peer' });
  for (let i = 0; i < 6; i++) await lead(OTHER, (await contact(OTHER, `OX${i}`)).id);

  await prisma.orgIntegration.create({ data: { orgId: ORG, provider: 'mailbox', status: 'connected', connectedById: 'mt_owner' } });
  const svc = await prisma.crmService.create({ data: { orgId: ORG, name: 'Check-up', durationMin: 60 } });
  S1 = (await prisma.crmStaff.create({ data: { orgId: ORG, name: 'Dr One', active: true, rules: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ orgId: ORG, kind: 'hours', weekday, startMin: 540, endMin: 1020 })) } } })).id;
  const ap = (o: string, status: string, startsAt: Date | null, extra: Record<string, unknown> = {}) => prisma.crmAppointment.create({ data: { orgId: o, contactId: c1.id, staffId: S1, serviceId: svc.id, serviceName: 'Check-up', status, startsAt, endsAt: startsAt ? new Date(startsAt.getTime() + HOUR) : null, ...extra } });
  await ap(ORG, 'completed', ago(3), { source: 'ai_receptionist', createdAt: ago(6) }); await ap(ORG, 'completed', ago(3, -2 * HOUR)); await ap(ORG, 'no_show', ago(4)); await ap(ORG, 'cancelled', ago(2));
  await ap(ORG, 'confirmed', ago(-2)); await ap(ORG, 'pending_confirmation', ago(-1)); await ap(ORG, 'requested', null); await ap(ORG, 'completed', ago(40), { createdAt: ago(41) });
  await ap(ORG, 'confirmed', new Date(today.from.getTime() + 60_000)); await ap(OTHER, 'completed', ago(3));

  const conv = (o: string, extra: Record<string, unknown>) => prisma.crmConversation.create({ data: { orgId: o, chatId: `mt-${Math.random().toString(36).slice(2)}`, agentId: 'a1', channel: 'web', ...extra } });
  await conv(ORG, { contactId: c1.id, handoffAt: new Date(), takeoverAt: new Date(Date.now() + 10 * 60_000) }); await conv(ORG, {});
  await conv(ORG, { contactId: c2.id, createdAt: ago(5) }); await conv(ORG, { assigneeId: 'mt_peer' }); await conv(OTHER, {});

  const au = await prisma.crmAutomation.create({ data: { orgId: ORG, kind: 'followup', name: 'F', trigger: 'manual', stopOn: [] } });
  const r1 = await prisma.crmAutomationRun.create({ data: { orgId: ORG, automationId: au.id, contactId: c1.id, refKey: 'a' } });
  await prisma.crmAutomationRun.create({ data: { orgId: ORG, automationId: au.id, contactId: c2.id, refKey: 'b', status: 'stopped', stopReason: 'replied', endedAt: new Date() } });
  const send = (stepPosition: number, status: string, extra: Record<string, unknown> = {}) => prisma.crmAutomationSend.create({ data: { orgId: ORG, runId: r1.id, contactId: c1.id, stepPosition, status, toEmail: 'c1@mt.test', subject: 'S', body: 'B', ...extra } });
  await send(0, 'sent', { sentAt: new Date() }); await send(1, 'sent', { sentAt: ago(5) }); await send(2, 'pending_approval');
  await prisma.crmProfile.create({ data: { orgId: ORG, capabilities: { defaultCountryCode: '234' } } });
});

describe('dashboard figures are exact counts of this organization\'s own records', () => {
  it('today, overall and previous-period values', async () => {
    const d = await dashboard(manager(), { preset: '30d' });
    expect(d.timezone).toBe(TZ); expect(d.scope).toBe('all'); expect(d.range.days).toBe(30);
    // today
    expect(val(d, 'tLeads').value).toBe(2);          // the converted AI lead and the peer-assigned lead
    expect(val(d, 'tContacts').value).toBe(3);       // c1, c3, c4 (c2 is 5 days old, the deleted one is excluded)
    expect(val(d, 'tConvs').value).toBe(3);          // conv 1, 2 and the peer-assigned one
    expect(val(d, 'tHandoffs').value).toBe(1);
    expect(val(d, 'tAppts').value).toBe(1);          // the one starting just after local midnight
    expect(val(d, 'tPending').value).toBe(1);        // tomorrow's pending request
    expect(val(d, 'tEmails').value).toBe(1); expect(val(d, 'tApprovals').value).toBe(1);
    // customers
    expect(val(d, 'leads')).toMatchObject({ value: 4, previous: 1 });
    expect(val(d, 'conversion')).toMatchObject({ value: 25, unit: 'percent', note: expect.stringContaining('1 of 4') });
    expect(val(d, 'contacts').value).toBe(4);
    // scheduling
    expect(val(d, 'apptHeld')).toMatchObject({ value: 2, previous: 1 });
    expect(val(d, 'showRate').value).toBe(66.7); expect(val(d, 'noShowRate').value).toBe(33.3);
    expect(val(d, 'apptCancelled').value).toBe(1);
    expect(val(d, 'apptBooked')).toMatchObject({ value: 7, previous: 1 }); // requested (no time) never counts as booked; cancelled still counts as booked
    expect(val(d, 'aiShare').value).toBe(14.3);
    // receptionist
    expect(val(d, 'convs')).toMatchObject({ value: 4 }); expect(val(d, 'handoffRate').value).toBe(25); expect(val(d, 'capture').value).toBe(50); expect(val(d, 'aiLeads').value).toBe(1);
    expect(val(d, 'takeover')).toMatchObject({ value: 10, unit: 'minutes', available: true });
    // follow-ups
    expect(val(d, 'emailsSent').value).toBe(2); expect(val(d, 'runsStarted').value).toBe(2); expect(val(d, 'replyStops').value).toBe(50); expect(val(d, 'unsub').value).toBe(1);
    expect(d.groups.map((g) => [g.id, g.enabled])).toEqual([['customers', true], ['pipeline', false], ['scheduling', true], ['receptionist', true], ['followups', true], ['email', true], ['activity', true]]);
  });
  it('things we do not record are marked unavailable with a reason, never zero', async () => {
    const d = await dashboard(manager(), { preset: '7d' });
    for (const id of ['visitorsOnline', 'visitorsToday', 'mailDelivered', 'revenue']) { const x = val(d, id); expect(x).toMatchObject({ value: null, available: false }); expect(x.reason).toMatch(/\w{4}/); }
  });
  it('charts are zero-filled per local day and add up to the counts', async () => {
    const d = await dashboard(manager(), { preset: '30d' });
    expect(d.series.leads).toHaveLength(30); expect(d.series.leads.reduce((s, x) => s + x.count, 0)).toBe(4);
    expect(d.series.conversations.reduce((s, x) => s + x.count, 0)).toBe(4); expect(d.series.emails.reduce((s, x) => s + x.count, 0)).toBe(2);
    expect(d.series.appointments.reduce((s, x) => s + x.count, 0)).toBe(4); // non-cancelled, with a time, already started in the period (future ones are outside it)
    expect(d.breakdowns.leadSources.find((x) => x.key === 'manual')?.count).toBe(2); expect(d.breakdowns.leadStatus.find((x) => x.key === 'lost')?.count).toBe(1);
    expect(d.breakdowns.appointmentsByService).toEqual([{ key: 'Check-up', count: 4 }]);
    expect(d.breakdowns.appointmentsByWeekday.reduce((s, x) => s + x.count, 0)).toBe(4);
    expect(d.breakdowns.appointmentsByStatus.find((x) => x.key === 'cancelled')?.count).toBe(1);
  });
  it('another organization\'s records are never counted', async () => {
    const d = await dashboard(owner(OTHER), { preset: '30d' });
    expect(val(d, 'leads').value).toBe(6); expect(val(d, 'apptHeld').value).toBe(1); expect(val(d, 'convs').value).toBe(1); expect(val(d, 'emailsSent').value).toBe(0);
  });
  it('a brand-new organization shows no rates (null) and groups that are not set up', async () => {
    const d = await dashboard(owner(EMPTY), { preset: '30d' });
    expect(d.groups.filter((g) => g.id !== 'customers').every((g) => !g.enabled && g.setup)).toBe(true);
    for (const id of ['conversion', 'showRate', 'noShowRate', 'handoffRate', 'aiShare']) expect(val(d, id).value).toBeNull();
    expect(val(d, 'leads').value).toBe(0); expect(d.staff).toEqual([]);
  });
});

describe('people tables and role scoping', () => {
  it('managers get staff performance and team conversion', async () => {
    const d = await dashboard(manager(), { preset: '30d' });
    const s = d.staff!.find((x) => x.staffId === S1)!;
    expect(s).toMatchObject({ booked: 4, completed: 2, noShow: 1, cancelled: 1, showRate: 66.7, bookedHours: 4 });
    expect(s.scheduledHours).toBe(240); expect(s.utilisation).toBe(1.7);
    expect(d.team!.find((x) => x.name === 'Unassigned')).toMatchObject({ leads: 3, converted: 1, conversion: 33.3 });
    expect(d.team!.find((x) => x.name === 'Peer Person')).toMatchObject({ leads: 1, converted: 0, conversion: 0 });
  });
  it('agents see only the contacts and conversations they may, and no people tables', async () => {
    const d = await dashboard(agent(), { preset: '30d' });
    expect(d.scope).toBe('mine'); expect(d.staff).toBeNull(); expect(d.team).toBeNull();
    expect(val(d, 'leads').value).toBe(3); expect(val(d, 'convs').value).toBe(3); expect(val(d, 'tLeads').value).toBe(1);
  });
});

describe('wording, groups and ranges', () => {
  it('business type changes the words and managers can hide groups, without disturbing other profile settings', async () => {
    await expect(saveMetricSettings(agent(), { businessType: 'healthcare' })).rejects.toThrow(/managers/);
    await expect(saveMetricSettings(manager(), { businessType: 'spaceship' })).rejects.toThrow(/Unknown/);
    await saveMetricSettings(manager(), { businessType: 'healthcare', hiddenGroups: ['followups', 'bogus'] });
    const d = await dashboard(manager(), { preset: '30d' });
    expect(d.terms.customers).toBe('Patients'); expect(d.groups.find((g) => g.id === 'scheduling')!.label).toBe('Appointments');
    expect(d.groups.find((g) => g.id === 'followups')!.hidden).toBe(true); expect((await getProfile(ORG)).hidden).toEqual(['followups']);
    expect(((await prisma.crmProfile.findUniqueOrThrow({ where: { orgId: ORG } })).capabilities as { defaultCountryCode: string }).defaultCountryCode).toBe('234');
    await saveMetricSettings(manager(), { businessType: 'general', hiddenGroups: [] });
  });
  it('a longer range includes older records, and bad ranges are refused', async () => {
    expect(val(await dashboard(manager(), { preset: '90d' }), 'leads').value).toBe(5);
    expect(val(await dashboard(manager(), { preset: 'today' }), 'leads').value).toBe(2);
    await expect(dashboard(manager(), { from: '2027-02-01', to: '2027-01-01' })).rejects.toThrow(/not be before/);
  });
});

describe('CSV exports', () => {
  it('are for managers, cover the period only, and neutralise spreadsheet formulas', async () => {
    await expect(exportReport(agent(), 'leads', {})).rejects.toThrow(/managers/);
    await expect(exportReport(manager(), 'nope', {})).rejects.toThrow(/Unknown report/);
    const e = await exportReport(manager(), 'leads', { preset: '30d' });
    expect(e.filename).toMatch(/^crm-leads-\d{4}-\d{2}-\d{2}_to_\d{4}-\d{2}-\d{2}\.csv$/);
    const rows = parseCsv(e.csv); expect(rows[0]).toContain('source'); expect(rows).toHaveLength(1 + 4);
    expect(e.csv).toContain(`'=HYPERLINK`); expect(rows.flat().some((c) => c.startsWith('=HYPERLINK'))).toBe(false);
    expect(parseCsv((await exportReport(manager(), 'leads', { preset: '90d' })).csv)).toHaveLength(1 + 5);
  });
  it('appointments, conversations and emails export this organization\'s rows only', async () => {
    const ap = parseCsv((await exportReport(manager(), 'appointments', { preset: '30d' })).csv); expect(ap[0][0]).toBe('starts'); expect(ap).toHaveLength(1 + 5); // started in the last 30 days incl. cancelled; not future, not requested, not the other org
    expect(ap.slice(1).every((r) => r[4] === 'Dr One')).toBe(true);
    expect(parseCsv((await exportReport(manager(), 'conversations', { preset: '30d' })).csv)).toHaveLength(1 + 4);
    const em = parseCsv((await exportReport(manager(), 'emails', { preset: '30d' })).csv); expect(em).toHaveLength(1 + 3); expect(em.slice(1).map((r) => r[5]).sort()).toEqual(['pending_approval', 'sent', 'sent']);
  });
});
