import { describe, it, expect, vi, beforeAll } from 'vitest';

const mails: Array<{ to: string; subject: string }> = [];
vi.mock('@/lib/email', async (orig) => ({ ...(await orig<typeof import('@/lib/email')>()), createTransporter: () => ({ sendMail: async (m: { to: string; subject: string }) => { mails.push({ to: m.to, subject: m.subject }); return {}; } }) }));

import { prisma } from '@/lib/prisma';
import { findSlots, book, requestAppointment, confirm, cancel, reschedule, markOutcome, listAppointments, contactAppointments, noteAttempt, sweepAttempts, appointmentCounts, type BookCtx } from '@/lib/crm/scheduling/service';
import { saveSettings, saveService, saveStaff, addBlocked } from '@/lib/crm/scheduling/config';
import { sendDueReminders } from '@/lib/crm/scheduling/notify';
import { wallToInstant, wallOf, dateKey, addDays } from '@/lib/crm/scheduling/time';
import { resolveContact, type Actor } from '@/lib/crm/core/service';

let ORG = '', OTHER = '', SVC = '', SVC_LONG = '', A = '', B = '', C = '', MON = '';
const TZ = 'Africa/Lagos';
const owner = (): Actor => ({ orgId: ORG, userId: 'sc_owner', role: 'owner' });
const staffCtx = (role: BookCtx['role'] = 'agent'): BookCtx => ({ orgId: ORG, userId: 'sc_agent', role, source: 'manual', byStaff: true });
const customer: BookCtx = { get orgId() { return ORG; }, userId: null, role: null, source: 'ai_receptionist', byStaff: false } as BookCtx;
const at = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); const [y, mo, d] = MON.split('-').map(Number); return wallToInstant(y, mo, d, h * 60 + m, TZ); };
const mkContact = async (tag: string, email = true) => (await resolveContact(ORG, { name: tag, email: email ? `${tag}@sc.test` : undefined, phone: email ? undefined : '0803' + String(Math.floor(Math.random() * 9e6 + 1e6)) })).contact.id;
const fails = async (p: Promise<unknown>, re: RegExp) => { await expect(p).rejects.toThrow(re); };

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['sc-main', 'sc-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: ['sc_owner', 'sc_agent', 'sc_viewer'] } } });
  for (const id of ['sc_owner', 'sc_agent', 'sc_viewer']) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'Clinic', slug: 'sc-main', kind: 'business', createdById: 'u-sc-owner' } })).id;
  OTHER = (await prisma.organization.create({ data: { name: 'Other', slug: 'sc-other', kind: 'business' } })).id;
  for (const [u, r] of [['sc_owner', 'owner'], ['sc_agent', 'agent'], ['sc_viewer', 'viewer']]) await prisma.membership.create({ data: { orgId: ORG, userId: u, role: r } });
  await saveSettings(owner(), { timezone: TZ, minNoticeMinutes: 0, slotStepMinutes: 30, confirmationPolicy: 'staff', cancelNoticeHours: 24 });
  SVC = (await saveService(owner(), null, { name: 'Check-up', durationMin: 60, bufferAfterMin: 0 })).id;
  SVC_LONG = (await saveService(owner(), null, { name: 'Whitening', durationMin: 90, bufferAfterMin: 30 })).id;
  const hours = [{ kind: 'hours', weekday: 1, startMin: 540, endMin: 1020 }, { kind: 'break', weekday: 1, startMin: 720, endMin: 780 }];
  A = (await saveStaff(owner(), null, { name: 'Dr A', email: 'dra@sc.test', rules: hours, serviceIds: [SVC, SVC_LONG] })).id;
  B = (await saveStaff(owner(), null, { name: 'Dr B', rules: hours, serviceIds: [SVC] })).id;
  C = (await saveStaff(owner(), null, { name: 'Dr C', rules: hours, serviceIds: [SVC] })).id;
  // a Monday at least 8 days away, in the clinic's own time zone
  const w = wallOf(new Date(), TZ); let d = addDays(w.y, w.m, w.d, 8);
  while (wallOf(wallToInstant(d.y, d.m, d.d, 720, TZ), TZ).weekday !== 1) d = addDays(d.y, d.m, d.d, 1);
  MON = dateKey(d.y, d.m, d.d);
});

describe('slots come only from real rules', () => {
  it('lists working hours minus breaks for each staff member, and nothing for a service nobody offers', async () => {
    const r = await findSlots(ORG, { serviceId: SVC, from: MON, days: 1 });
    const a = r.slots.filter((s) => s.staffId === A);
    expect(a[0].start.getTime()).toBe(at('09:00').getTime());
    expect(a.some((s) => s.start.getTime() === at('12:00').getTime())).toBe(false);
    expect(new Set(r.slots.map((s) => s.staffId))).toEqual(new Set([A, B, C]));
    const none = await saveService(owner(), null, { name: 'Unstaffed', durationMin: 30 });
    expect((await findSlots(ORG, { serviceId: none.id, from: MON, days: 1 })).slots).toEqual([]);
    expect((await findSlots(OTHER, { serviceId: SVC, from: MON, days: 1 })).slots).toEqual([]);
  });
});

describe('booking and double-booking protection', () => {
  it('a customer-facing booking waits for confirmation; staff bookings are confirmed; the slot is then held', async () => {
    const c1 = await mkContact('ann'), c2 = await mkContact('bob');
    const p = await book(customer, { contactId: c1, serviceId: SVC, staffId: A, start: at('09:00') });
    expect(p).toMatchObject({ status: 'pending_confirmation', source: 'ai_receptionist', slotKey: `${A}|${at('09:00').getTime()}` });
    const free = (await findSlots(ORG, { serviceId: SVC, staffId: A, from: MON, days: 1 })).slots.map((s) => s.start.getTime());
    expect(free).not.toContain(at('09:00').getTime()); expect(free).not.toContain(at('09:30').getTime()); expect(free).toContain(at('10:00').getTime());
    const s = await book(staffCtx(), { contactId: c2, serviceId: SVC, staffId: A, start: at('10:00') });
    expect(s.status).toBe('confirmed');
    await confirm(staffCtx(), p.id);
    expect((await prisma.crmAppointment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('confirmed');
    await fails(confirm(staffCtx(), p.id), /pending/);
    await fails(confirm({ ...staffCtx('viewer') }, s.id), /read-only/);
  });
  it('an overlapping start, a buffer clash and a stale slot are all refused', async () => {
    const c = await mkContact('cat');
    await fails(book(staffCtx(), { contactId: c, serviceId: SVC, staffId: A, start: at('09:30') }), /no longer available/);
    await book(staffCtx(), { contactId: c, serviceId: SVC_LONG, staffId: A, start: at('13:00') }); // 13:00-14:30, +30 buffer to 15:00
    const d = await mkContact('dan');
    await fails(book(staffCtx(), { contactId: d, serviceId: SVC, staffId: A, start: at('14:30') }), /no longer available/);
    await book(staffCtx(), { contactId: d, serviceId: SVC, staffId: A, start: at('15:00') });
    await fails(book(staffCtx(), { contactId: d, serviceId: SVC, staffId: A, start: at('12:00') }), /no longer available/); // lunch
    await fails(book(staffCtx(), { contactId: d, serviceId: SVC, staffId: A, start: new Date(Date.now() - 3600_000) }), /passed/);
  });
  it('ten simultaneous bookings of the same slot produce exactly one appointment', async () => {
    const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => mkContact(`race${i}`)));
    const results = await Promise.allSettled(ids.map((contactId) => book(customer, { contactId, serviceId: SVC, staffId: B, start: at('10:00') })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.crmAppointment.count({ where: { orgId: ORG, staffId: B, startsAt: at('10:00') } })).toBe(1);
  });
  it('simultaneous bookings of OVERLAPPING (not identical) times also yield one', async () => {
    const ids = await Promise.all(Array.from({ length: 4 }, (_, i) => mkContact(`ovl${i}`)));
    const starts = ['14:00', '14:30', '14:00', '14:30'];
    const results = await Promise.allSettled(ids.map((contactId, i) => book(customer, { contactId, serviceId: SVC, staffId: B, start: at(starts[i]) })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('the database itself refuses two holds on one staff+start, even if the application check were skipped', async () => {
    const c = await mkContact('direct');
    await expect(prisma.crmAppointment.create({ data: { orgId: ORG, contactId: c, staffId: A, startsAt: at('09:00'), endsAt: at('10:00'), status: 'confirmed', slotKey: `${A}|${at('09:00').getTime()}` } })).rejects.toThrow(/Unique constraint/);
  });
  it('the same customer cannot hold two overlapping appointments, even with different staff', async () => {
    const c = await mkContact('twice');
    await book(staffCtx(), { contactId: c, serviceId: SVC, staffId: A, start: at('16:00') });
    await fails(book(staffCtx(), { contactId: c, serviceId: SVC, staffId: B, start: at('16:00') }), /already has an appointment/);
  });
  it('another organization cannot book this one\'s staff, services or contacts', async () => {
    const c = await mkContact('iso');
    const evil: BookCtx = { orgId: OTHER, userId: 'sc_owner', role: 'owner', source: 'manual', byStaff: true };
    await fails(book(evil, { contactId: c, serviceId: SVC, staffId: A, start: at('11:00') }), /does not offer|not found/i);
    const oc = (await resolveContact(OTHER, { email: 'o@other.test' })).contact.id;
    await fails(book(evil, { contactId: oc, serviceId: SVC, staffId: A, start: at('11:00') }), /does not offer|not found/i);
  });
  it('time off and closures remove slots and block booking', async () => {
    const c = await mkContact('off');
    const s = at('11:00'); await addBlocked(owner(), { staffId: B, startsAt: s.toISOString(), endsAt: new Date(s.getTime() + 3600_000).toISOString(), reason: 'training' });
    await fails(book(staffCtx(), { contactId: c, serviceId: SVC, staffId: B, start: s }), /no longer available/);
    await book(staffCtx(), { contactId: c, serviceId: SVC, staffId: A, start: s });
  });
});

describe('cancel, reschedule, outcomes', () => {
  it('cancelling frees the slot; a customer must respect the notice, staff need not', async () => {
    const c = await mkContact('cx');
    const a = await book(staffCtx(), { contactId: c, serviceId: SVC, staffId: C, start: at('09:00') });
    await cancel({ ...customer, orgId: ORG }, a.id); // a week away: a customer may cancel online
    expect((await prisma.crmAppointment.findUniqueOrThrow({ where: { id: a.id } })).slotKey).toBeNull();
    const near = await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: c, staffId: C, serviceName: 'x', startsAt: new Date(Date.now() + 5 * 3600_000), endsAt: new Date(Date.now() + 6 * 3600_000), status: 'confirmed' } });
    await fails(cancel({ ...customer, orgId: ORG }, near.id), /24 hours/);
    await cancel(staffCtx(), near.id, 'customer called');
    expect(await prisma.crmAppointment.findUniqueOrThrow({ where: { id: near.id } })).toMatchObject({ status: 'cancelled', cancelReason: 'customer called' });
    await book(staffCtx(), { contactId: await mkContact('cx2'), serviceId: SVC, staffId: C, start: at('09:00') }); // the cancelled slot is free again
    await fails(cancel(staffCtx(), near.id), /no longer be cancelled/);
  });
  it('reschedules into a free slot (its own old time is not a conflict) and refuses a taken one', async () => {
    const c = await mkContact('rs');
    const a = await book(staffCtx(), { contactId: c, serviceId: SVC, staffId: C, start: at('13:00') });
    await reschedule(staffCtx(), a.id, { start: at('13:30') }); // overlaps its own old time: allowed
    const moved = await prisma.crmAppointment.findUniqueOrThrow({ where: { id: a.id } });
    expect(moved).toMatchObject({ startsAt: at('13:30'), rescheduledCount: 1, slotKey: `${C}|${at('13:30').getTime()}` });
    await fails(reschedule(staffCtx(), a.id, { start: at('09:00') }), /no longer available/); // Dr C is booked then
    await fails(reschedule(staffCtx('viewer'), a.id, { start: at('15:30') }), /read-only/);
    expect(await prisma.crmAppointment.findFirst({ where: { slotKey: `${C}|${at('13:00').getTime()}` } })).toBeNull();
  });
  it('completed and no-show only apply to a confirmed appointment that has started', async () => {
    const c = await mkContact('past');
    const future = await book(staffCtx(), { contactId: c, serviceId: SVC, staffId: B, start: at('15:30') });
    await fails(markOutcome(staffCtx(), future.id, 'completed'), /not started/);
    const past = await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: c, staffId: B, serviceName: 'x', startsAt: new Date(Date.now() - 7200_000), endsAt: new Date(Date.now() - 3600_000), status: 'confirmed' } });
    expect((await markOutcome(staffCtx(), past.id, 'no_show')).status).toBe('no_show');
    await fails(markOutcome(staffCtx(), past.id, 'completed'), /confirmed/);
  });
});

describe('requests, attempts, lists, reminders', () => {
  it('a booking request holds no time; an abandoned attempt never does; counts are separate', async () => {
    const c = await mkContact('req');
    const r = await requestAppointment(customer, { contactId: c, serviceId: SVC, note: 'Saturdays only' });
    expect(r).toMatchObject({ status: 'requested', startsAt: null, slotKey: null });
    await noteAttempt(ORG, 'chat_x1', { contactId: c, serviceId: SVC, detail: 'asked about Tuesday' }, -1);
    expect(await sweepAttempts()).toBeGreaterThanOrEqual(1);
    expect((await prisma.crmBookingAttempt.findFirstOrThrow({ where: { chatId: 'chat_x1' } })).status).toBe('abandoned');
    const counts = await appointmentCounts(ORG);
    expect(counts.requested).toBeGreaterThanOrEqual(1); expect(counts.byStatus.pending_confirmation).toBeDefined();
  });
  it('filters by day, staff, status and customer; a customer\'s upcoming list is what the receptionist consults', async () => {
    const from = at('00:00').toISOString(), to = new Date(at('00:00').getTime() + 86_400_000).toISOString();
    const all = await listAppointments(ORG, { from, to });
    expect(all.length).toBeGreaterThan(5);
    expect((await listAppointments(ORG, { from, to, staffId: B })).every((x) => x.staffId === B)).toBe(true);
    expect((await listAppointments(ORG, { from, to, status: 'cancelled' })).every((x) => x.status === 'cancelled')).toBe(true);
    expect((await listAppointments(ORG, { q: 'ann' })).every((x) => x.contact?.email === 'ann@sc.test')).toBe(true);
    expect((await listAppointments(OTHER, { from, to }))).toEqual([]);
    const ann = (await resolveContact(ORG, { email: 'ann@sc.test' })).contact.id;
    const mine = await contactAppointments(ORG, ann);
    expect(mine.upcoming).toHaveLength(1);
  });
  it('sends one reminder per confirmed appointment inside the window, and none for pending or far-off ones', async () => {
    vi.stubEnv('RESEND_API_KEY', 'test'); mails.length = 0;
    const c = await mkContact('rem');
    const mk = (status: string, hrs: number) => prisma.crmAppointment.create({ data: { orgId: ORG, contactId: c, staffId: A, serviceName: 'Check-up', startsAt: new Date(Date.now() + hrs * 3600_000), endsAt: new Date(Date.now() + (hrs + 1) * 3600_000), status } });
    const soon = await mk('confirmed', 10), pending = await mk('pending_confirmation', 10), far = await mk('confirmed', 60);
    const r1 = await sendDueReminders();
    expect(r1.sent).toBeGreaterThanOrEqual(1);
    expect(mails.filter((m) => m.to === 'rem@sc.test')).toHaveLength(1);
    expect((await prisma.crmAppointment.findUniqueOrThrow({ where: { id: soon.id } })).reminderSentAt).not.toBeNull();
    expect((await prisma.crmAppointment.findUniqueOrThrow({ where: { id: pending.id } })).reminderSentAt).toBeNull();
    expect((await prisma.crmAppointment.findUniqueOrThrow({ where: { id: far.id } })).reminderSentAt).toBeNull();
    mails.length = 0; await sendDueReminders();
    expect(mails.filter((m) => m.to === 'rem@sc.test')).toHaveLength(0);
    vi.unstubAllEnvs();
  });
  it('writes appointment events on the contact timeline', async () => {
    const ann = (await resolveContact(ORG, { email: 'ann@sc.test' })).contact.id;
    const t = await prisma.crmInteraction.findMany({ where: { contactId: ann, kind: 'appointment' } });
    expect(t.map((x) => x.summary).join(' ')).toMatch(/Appointment requested, awaiting confirmation[\s\S]*|confirmed/);
    expect(t.length).toBeGreaterThanOrEqual(2);
  });
});
