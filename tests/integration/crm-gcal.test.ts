import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

vi.mock('@/lib/email', async (orig) => ({ ...(await orig<typeof import('@/lib/email')>()), createTransporter: () => ({ sendMail: async () => ({}) }) }));
vi.mock('@/lib/integrations/providers', async (orig) => ({ ...(await orig<typeof import('@/lib/integrations/providers')>()), gcalToken: async () => ({ token: 'fake-token', tz: 'UTC' }) }));

// ── an in-memory stand-in for the Google Calendar API ────────────────────────────────────────────────────────────────────────────────
type Ev = Record<string, any>;
const cals = new Map<string, Map<string, Ev>>();
let down = false; const calls: string[] = [];
const cal = (id: string) => { if (!cals.has(id)) cals.set(id, new Map()); return cals.get(id)!; };
const json = (status: number, body: unknown = {}) => status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fakeGoogle = async (url: string, init: RequestInit = {}) => {
  const u = new URL(url); if (!u.hostname.endsWith('googleapis.com')) return json(404);
  const m = u.pathname.match(/\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/(.+))?$/); if (!m) return json(404);
  const c = decodeURIComponent(m[1]), id = m[2], method = init.method ?? 'GET'; calls.push(`${method} ${c}${id ? '/' + id : ''}`);
  if (down) return json(503, { error: { message: 'down' } });
  const store = cal(c);
  if (method === 'GET') return json(200, { items: Array.from(store.values()) });
  if (method === 'POST') { const b = JSON.parse(String(init.body)); if (store.has(b.id)) return json(409); store.set(b.id, { ...b, _su: u.searchParams.get('sendUpdates') }); return json(200, b); }
  if (method === 'PUT') { if (!store.has(id!)) return json(404); const b = JSON.parse(String(init.body)); store.set(id!, { ...b, _su: u.searchParams.get('sendUpdates') }); return json(200, b); }
  if (method === 'DELETE') { if (!store.has(id!)) return json(404); store.delete(id!); return json(204); }
  return json(400);
};

import { prisma } from '@/lib/prisma';
import { findSlots, book, confirm, cancel, reschedule, type BookCtx } from '@/lib/crm/scheduling/service';
import { saveSettings, saveService, saveStaff } from '@/lib/crm/scheduling/config';
import { pushAppointment, syncSweep, resetGcalCache, eventIdFor, isBusyEvent, eventInterval } from '@/lib/crm/scheduling/gcal';
import { wallToInstant, wallOf, dateKey, addDays } from '@/lib/crm/scheduling/time';
import { resolveContact, type Actor } from '@/lib/crm/core/service';

let ORG = '', OFF = '', SVC = '', A = '', B = '', MON = '';
const TZ = 'Africa/Lagos', B_CAL = 'dr-b@group.calendar.google.com';
const owner = (o = ORG): Actor => ({ orgId: o, userId: 'gc_owner', role: 'owner' });
const ctx: BookCtx = { get orgId() { return ORG; }, userId: 'gc_owner', role: 'owner', source: 'manual', byStaff: true } as BookCtx;
const at = (hhmm: string, day = MON) => { const [h, m] = hhmm.split(':').map(Number); const [y, mo, d] = day.split('-').map(Number); return wallToInstant(y, mo, d, h * 60 + m, TZ); };
const dayN = (n: number) => { const [y, m, d] = MON.split('-').map(Number); const x = addDays(y, m, d, n); return dateKey(x.y, x.m, x.d); };
const mkContact = async (tag: string) => (await resolveContact(ORG, { name: tag, email: `${tag}@gc.test` })).contact.id;
const waitFor = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timed out'); };
const appt = (id: string) => prisma.crmAppointment.findUniqueOrThrow({ where: { id } });
const slotsAt = async (staffId: string) => (await findSlots(ORG, { serviceId: SVC, staffId, from: MON, days: 1 })).slots.map((s) => s.start.getTime());
const userEvent = (id: string, from: string, to: string, extra: Ev = {}) => ({ id, status: 'confirmed', start: { dateTime: at(from).toISOString() }, end: { dateTime: at(to).toISOString() }, ...extra });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['gc-main', 'gc-off'] } } });
  await prisma.user.deleteMany({ where: { id: 'gc_owner' } });
  await prisma.user.create({ data: { id: 'gc_owner', email: 'gc_owner@t.test', name: 'o', emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'Clinic', slug: 'gc-main', kind: 'business', createdById: 'gc_owner' } })).id;
  OFF = (await prisma.organization.create({ data: { name: 'No Google', slug: 'gc-off', kind: 'business', createdById: 'gc_owner' } })).id;
  await saveSettings(owner(), { timezone: TZ, minNoticeMinutes: 0, slotStepMinutes: 60, confirmationPolicy: 'staff' });
  SVC = (await saveService(owner(), null, { name: 'Check-up', durationMin: 60 })).id;
  const hours = [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ kind: 'hours', weekday, startMin: 540, endMin: 720 }));
  A = (await saveStaff(owner(), null, { name: 'Dr A', rules: hours, serviceIds: [SVC] })).id;
  B = (await saveStaff(owner(), null, { name: 'Dr B', rules: hours, serviceIds: [SVC], gcalCalendarId: B_CAL })).id;
  const w = wallOf(new Date(), TZ); let d = addDays(w.y, w.m, w.d, 8); // a day well in the future
  MON = dateKey(d.y, d.m, d.d);
});
beforeEach(() => { vi.stubGlobal('fetch', fakeGoogle); cals.clear(); calls.length = 0; down = false; resetGcalCache(); });

const connect = async () => { await prisma.orgIntegration.upsert({ where: { orgId_provider: { orgId: ORG, provider: 'gcal' } }, create: { orgId: ORG, provider: 'gcal', status: 'connected', connectedById: 'gc_owner', meta: { email: 'clinic@gmail.com' } }, update: { status: 'connected' } }); };

describe('turning sync on', () => {
  it('needs a connected Google Calendar, and does nothing while off', async () => {
    await expect(saveSettings(owner(), { gcalSync: true })).rejects.toThrow(/Connect Google Calendar first/);
    await expect(saveSettings(owner(OFF), { gcalSync: true })).rejects.toThrow(/Connect Google Calendar first/);
    await saveSettings(owner(), { gcalSync: false });
    const c = await mkContact('off1'); const a = await book(ctx, { contactId: c, serviceId: SVC, staffId: A, start: at('09:00', dayN(5)) });
    await new Promise((r) => setTimeout(r, 300));
    expect(calls).toEqual([]);
    expect((await appt(a.id)).gcalSyncState).toBeNull();
    expect(await pushAppointment(a.id)).toBe('skipped');
  });
  it('rejects a malformed calendar id and clears invite when sync is turned off', async () => {
    await expect(saveStaff(owner(), A, { gcalCalendarId: 'not a calendar' })).rejects.toThrow(/email-style/);
    await connect(); await saveSettings(owner(), { gcalSync: true, gcalInvite: true });
    await saveSettings(owner(), { gcalSync: false });
    expect((await prisma.crmSchedulingSettings.findUniqueOrThrow({ where: { orgId: ORG } })).gcalInvite).toBe(false);
  });
});

describe('events on Google become busy time', () => {
  beforeAll(async () => { await connect(); await saveSettings(owner(), { gcalSync: true, gcalInvite: false }); });
  it('removes clashing slots for that person only, using each staff member\'s own calendar', async () => {
    expect(await slotsAt(A)).toContain(at('10:00').getTime());
    cal('primary').set('u1', userEvent('u1', '10:00', '11:00'));
    cal(B_CAL).set('u2', userEvent('u2', '09:00', '10:00'));
    resetGcalCache();
    const a = await slotsAt(A), b = await slotsAt(B);
    expect(a).not.toContain(at('10:00').getTime()); expect(a).toContain(at('09:00').getTime());
    expect(b).not.toContain(at('09:00').getTime()); expect(b).toContain(at('10:00').getTime());
  });
  it('ignores free, cancelled, declined and CRM-written events, and blocks whole days for all-day events', async () => {
    const p = cal('primary');
    p.set('t', userEvent('t', '09:00', '10:00', { transparency: 'transparent' }));
    p.set('c', userEvent('c', '10:00', '11:00', { status: 'cancelled' }));
    p.set('d', userEvent('d', '11:00', '12:00', { attendees: [{ self: true, responseStatus: 'declined' }] }));
    p.set('x', userEvent('x', '09:00', '10:00', { extendedProperties: { private: { crmAppointmentId: 'something' } } }));
    resetGcalCache();
    expect((await slotsAt(A)).length).toBe(3);
    const next = (() => { const [y, m, d] = MON.split('-').map(Number); const n = addDays(y, m, d, 1); return dateKey(n.y, n.m, n.d); })();
    p.set('allday', { id: 'allday', status: 'confirmed', start: { date: MON }, end: { date: next } });
    resetGcalCache();
    expect(await slotsAt(A)).toEqual([]);
  });
  it('refuses to book a time Google shows busy even if it was offered a moment ago', async () => {
    const before = await slotsAt(A); expect(before).toContain(at('09:00').getTime());
    cal('primary').set('late', userEvent('late', '09:00', '10:00'));
    const c = await mkContact('late1');
    await expect(book(ctx, { contactId: c, serviceId: SVC, staffId: A, start: at('09:00') })).rejects.toThrow(/no longer available/);
    expect(await prisma.crmAppointment.count({ where: { orgId: ORG, contactId: c } })).toBe(0);
  });
  it('a Google outage warns but does not stop bookings', async () => {
    down = true;
    const r = await findSlots(ORG, { serviceId: SVC, staffId: A, from: MON, days: 1 });
    expect(r.calendarWarning).toMatch(/could not be read/); expect(r.slots.length).toBe(3);
    const c = await mkContact('down1'); const a = await book(ctx, { contactId: c, serviceId: SVC, staffId: A, start: at('09:00') });
    expect(a.status).toBe('confirmed');
    // Its push runs in the background. Let it fail here, or it lands in the next test's calendar once Google is "back".
    await waitFor(async () => (await appt(a.id)).gcalSyncState === 'error');
  });
});

describe('appointments are mirrored to Google', () => {
  beforeAll(async () => { await connect(); await saveSettings(owner(), { gcalSync: true, gcalInvite: false }); });
  it('creates, confirms, moves and removes the event as the appointment changes', async () => {
    const c = await mkContact('mir1');
    const a = await book({ ...ctx, byStaff: false, source: 'ai_receptionist' } as BookCtx, { contactId: c, serviceId: SVC, staffId: A, start: at('09:00', dayN(2)) });
    expect(a.status).toBe('pending_confirmation');
    await waitFor(async () => (await appt(a.id)).gcalSyncState === 'ok');
    const id = eventIdFor(a.id); expect(id).toMatch(/^[a-v0-9]{5,}$/);
    let ev = cal('primary').get(id)!;
    expect(ev.status).toBe('tentative'); expect(ev.summary).toMatch(/^Unconfirmed: Check-up · mir1/);
    expect(ev.attendees).toBeUndefined(); expect(ev._su).toBe('none');
    expect(ev.extendedProperties.private).toMatchObject({ crmAppointmentId: a.id, crmOrgId: ORG });
    expect((await appt(a.id)).gcalCalendarId).toBe('primary');

    await confirm(ctx, a.id); await waitFor(async () => cal('primary').get(id)?.status === 'confirmed');
    expect(cal('primary').get(id)!.summary).not.toMatch(/Unconfirmed/);

    await reschedule(ctx, a.id, { start: at('10:00', dayN(2)) });
    await waitFor(async () => cal('primary').get(id)?.start.dateTime === at('10:00', dayN(2)).toISOString());

    await cancel(ctx, a.id, 'changed my mind');
    await waitFor(async () => !cal('primary').has(id) && (await appt(a.id)).gcalCalendarId === null);
    const done = await appt(a.id); expect(done.gcalCalendarId).toBeNull(); expect(done.gcalSyncState).toBe('ok');
    expect(cal('primary').size).toBe(0);
  });
  it('writes to the staff member\'s own calendar, and moves the event when the appointment changes staff', async () => {
    const c = await mkContact('mir2');
    const a = await book(ctx, { contactId: c, serviceId: SVC, staffId: B, start: at('11:00', dayN(3)) });
    await waitFor(async () => (await appt(a.id)).gcalSyncState === 'ok');
    const id = eventIdFor(a.id);
    expect(cal(B_CAL).has(id)).toBe(true); expect(cal('primary').has(id)).toBe(false);
    await reschedule(ctx, a.id, { start: at('11:00', dayN(3)), staffId: A });
    await waitFor(async () => cal('primary').has(id) && !cal(B_CAL).has(id));
    expect((await appt(a.id)).gcalCalendarId).toBe('primary');
  });
  it('a failed push never breaks the booking, is marked, and the hourly sweep retries it', async () => {
    down = true;
    const c = await mkContact('mir3');
    const a = await book(ctx, { contactId: c, serviceId: SVC, staffId: A, start: at('09:00', dayN(4)) });
    expect(a.status).toBe('confirmed');
    await waitFor(async () => (await appt(a.id)).gcalSyncState === 'error');
    down = false;
    const r = await syncSweep(100, ORG); expect(r.pushed).toBeGreaterThanOrEqual(1);
    expect((await appt(a.id)).gcalSyncState).toBe('ok'); expect(cal('primary').has(eventIdFor(a.id))).toBe(true);
    expect(await pushAppointment(a.id)).toBe('ok'); // idempotent: updates the same event
    expect(Array.from(cal('primary').keys()).filter((k) => k === eventIdFor(a.id))).toHaveLength(1);
  });
  it('pushes appointments that existed before sync was switched on, but only when sync is on', async () => {
    await saveSettings(owner(), { gcalSync: false });
    const c = await mkContact('mir4'); const a = await book(ctx, { contactId: c, serviceId: SVC, staffId: A, start: at('11:00', dayN(6)) });
    await new Promise((r) => setTimeout(r, 200)); expect(cal('primary').size).toBe(0);
    expect((await syncSweep(100, ORG)).pushed).toBe(0);
    await saveSettings(owner(), { gcalSync: true });
    await syncSweep(100, ORG); expect(cal('primary').has(eventIdFor(a.id))).toBe(true);
  });
  it('invites the customer only when the organization switches that on', async () => {
    const c = await mkContact('mir5'); const a = await book(ctx, { contactId: c, serviceId: SVC, staffId: A, start: at('10:00', dayN(7)) });
    await waitFor(async () => (await appt(a.id)).gcalSyncState === 'ok');
    expect(cal('primary').get(eventIdFor(a.id))!.attendees).toBeUndefined();
    await saveSettings(owner(), { gcalInvite: true });
    expect(await pushAppointment(a.id)).toBe('ok');
    const ev = cal('primary').get(eventIdFor(a.id))!; expect(ev.attendees).toEqual([{ email: 'mir5@gc.test' }]); expect(ev._su).toBe('all');
    await saveSettings(owner(), { gcalInvite: false });
  });
  it('does nothing for an organization with no Google connection', async () => {
    const o = await resolveContact(OFF, { name: 'x', email: 'x@off.test' });
    const row = await prisma.crmAppointment.create({ data: { orgId: OFF, contactId: o.contact.id, serviceName: 'X', startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 90_000_000), status: 'confirmed' } });
    calls.length = 0; expect(await pushAppointment(row.id)).toBe('skipped'); expect(calls).toEqual([]);
  });
});

describe('pure helpers', () => {
  it('classifies events and reads all-day events in the organization zone', () => {
    expect(isBusyEvent({ id: 'a', start: { dateTime: 'x' }, end: { dateTime: 'y' } })).toBe(true);
    expect(isBusyEvent({ id: 'a', transparency: 'transparent', start: {}, end: {} })).toBe(false);
    expect(isBusyEvent({ id: 'a', start: { date: '2027-01-02' } })).toBe(false);
    const iv = eventInterval({ id: 'a', start: { date: '2027-01-02' }, end: { date: '2027-01-03' } }, 'Africa/Lagos')!;
    expect(iv.start.toISOString()).toBe('2027-01-01T23:00:00.000Z'); expect(iv.end.getTime() - iv.start.getTime()).toBe(86_400_000);
  });
});
