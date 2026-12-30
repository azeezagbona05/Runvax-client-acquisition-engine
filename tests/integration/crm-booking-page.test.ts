/** The public booking page and the customer's own link, through the real routes on a REAL disposable MySQL. Mail is caught, never sent. */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
const mails = vi.hoisted(() => [] as { to: string; subject: string; html: string }[]);
vi.mock('@/lib/email', async (o) => ({ ...(await o<typeof import('@/lib/email')>()), createTransporter: () => ({ sendMail: async (m: { to: string; subject: string; html: string }) => { mails.push(m); return {}; } }) }));
const limit = vi.hoisted(() => ({ ok: true }));
vi.mock('@/lib/sharedLimit', () => ({ sharedRateLimit: async () => (limit.ok ? { ok: true } : { ok: false, retryAfter: 1 }) }));
process.env.SMTP_HOST = 'fake';
import { prisma } from '@/lib/prisma';
import { GET, POST } from '@/app/api/book/[slug]/route';
import { GET as mGET, POST as mPOST } from '@/app/api/book/manage/[token]/route';
import { bookingPageSettings, HOURLY_CAP, loadBookingPage, loadManaged, OPEN_PER_PERSON, saveBookingPage } from '@/lib/crm/scheduling/bookingPage';
import { manageToken } from '@/lib/crm/scheduling/manage';
import { saveService, saveSettings, saveStaff } from '@/lib/crm/scheduling/config';
import type { Actor } from '@/lib/crm/core/service';

let ORG = '', OTHER = '', SVC = '', HIDDEN = '', A = '', B = '', OTHER_SVC = '';
const act = (role: Actor['role'] = 'owner', org = ORG): Actor => ({ orgId: org, userId: 'bp_owner', role });
const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ kind: 'hours', weekday, startMin: 540, endMin: 1020 }));
const req = (url: string, body?: unknown, origin: string | null = 'http://x') => new NextRequest(`http://x${url}`, { method: body === undefined ? 'GET' : 'POST', headers: { host: 'x', ...(origin ? { origin } : {}) }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
const times = async (q = `service=${SVC}`, slug = 'bp-clinic') => { const r = await GET(req(`/api/book/${slug}?${q}`), { params: { slug } }); return { status: r.status, j: await r.json() }; };
const send = async (body: unknown, slug = 'bp-clinic', origin: string | null = 'http://x') => { const r = await POST(req(`/api/book/${slug}`, body, origin), { params: { slug } }); return { status: r.status, j: await r.json() }; };
const manage = async (token: string, body: unknown) => { const r = await mPOST(req(`/api/book/manage/${token}`, body), { params: { token } }); return { status: r.status, j: await r.json() }; };
let n = 0; const sid = () => `submission${String(++n).padStart(10, '0')}`;
/** The nth free time from three days ahead, so the notice period never matters. */
const slot = async (i = 0) => { const t = await times(); return t.j.days[4].times[i] as { start: string; staffId: string }; };
const form = async (who: string, o: Record<string, unknown> = {}) => { const s = await slot(); return { service: SVC, staff: s.staffId, start: s.start, name: who, email: `${who.toLowerCase()}@bp.test`, submissionId: sid(), ...o }; };
const settle = () => new Promise((r) => setTimeout(r, 250));

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['bp-main', 'bp-other'] } } }); await prisma.user.deleteMany({ where: { id: 'bp_owner' } });
  await prisma.user.create({ data: { id: 'bp_owner', email: 'bp_owner@t.test', name: 'o', emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'Bright Smiles', slug: 'bp-main', kind: 'business', createdById: 'bp_owner' } })).id;
  OTHER = (await prisma.organization.create({ data: { name: 'Other', slug: 'bp-other', kind: 'business', createdById: 'bp_owner' } })).id;
  for (const orgId of [ORG, OTHER]) await prisma.membership.create({ data: { orgId, userId: 'bp_owner', role: 'owner' } });
});

describe('switching it on', () => {
  it('needs something to book, an address nobody else has, and a manager', async () => {
    await expect(saveBookingPage(act(), { on: true, slug: 'bp-clinic' })).rejects.toThrow(/Add a service/);
    await saveSettings(act(), { timezone: 'Africa/Lagos', minNoticeMinutes: 0, confirmationPolicy: 'staff', cancelNoticeHours: 24 });
    SVC = (await saveService(act(), null, { name: 'Check-up', durationMin: 60 })).id; HIDDEN = (await saveService(act(), null, { name: 'Staff only', durationMin: 60, online: false })).id;
    A = (await saveStaff(act(), null, { name: 'Dr A', email: 'dra@bp.test', rules: hours, serviceIds: [SVC, HIDDEN] })).id; B = (await saveStaff(act(), null, { name: 'Dr B', rules: hours, serviceIds: [SVC] })).id;
    OTHER_SVC = (await saveService(act('owner', OTHER), null, { name: 'Other svc', durationMin: 30 })).id; await saveStaff(act('owner', OTHER), null, { name: 'Zed', rules: hours, serviceIds: [OTHER_SVC] });
    expect((await bookingPageSettings(ORG))).toMatchObject({ on: false, suggested: 'bright-smiles', ready: true, url: null });
    await expect(saveBookingPage(act(), { on: true })).rejects.toThrow(/address/); await expect(saveBookingPage(act(), { slug: 'manage' })).rejects.toThrow(/address/);
    await expect(saveBookingPage(act('agent'), { on: true, slug: 'bp-clinic' })).rejects.toThrow(/managers/);
    await saveBookingPage(act(), { slug: 'bp-clinic' }); expect(await loadBookingPage('bp-clinic')).toBeNull(); expect((await times()).status).toBe(404);
    expect((await saveBookingPage(act('manager'), { on: true, intro: 'Welcome' })).on).toBe(true);
    await expect(saveBookingPage(act('owner', OTHER), { on: true, slug: 'bp-clinic' })).rejects.toThrow(/taken/);
  });
  it('shows only what is meant to be seen', async () => {
    const p = (await loadBookingPage('bp-clinic'))!;
    expect(p.services.map((s) => s.name)).toEqual(['Check-up']); expect(p).toMatchObject({ business: 'Bright Smiles', intro: 'Welcome', confirms: false });
    expect(JSON.stringify(p)).not.toContain('@');
    await prisma.organization.update({ where: { id: ORG }, data: { status: 'suspended' } }); expect(await loadBookingPage('bp-clinic')).toBeNull();
    await prisma.organization.update({ where: { id: ORG }, data: { status: 'active' } });
  });
});

describe('free times', () => {
  it('are the calendar\'s own, once each, two weeks at a time', async () => {
    const { j } = await times(), day = j.days[4];
    expect(new Set(day.times.map((t: { start: string }) => t.start)).size).toBe(day.times.length); expect(j.days.length).toBeLessThanOrEqual(14); expect(j.next).toBeTruthy();
    expect((await times(`service=${SVC}&from=${j.next}`)).j.days[0].date >= j.next).toBe(true);
    expect((await times(`service=${SVC}&staff=${B}`)).j.days[4].times.every((t: { staffId: string }) => t.staffId === B)).toBe(true);
    expect((await times(`service=${SVC}&from=1999-01-01`)).j.from).toBe(j.from); expect((await times(`service=${SVC}&from=2999-01-01`)).j.next).toBeNull();
  });
  it('are refused for a hidden service or another business\'s', async () => { for (const q of [`service=${HIDDEN}`, `service=${OTHER_SVC}`, 'service=', `service=${SVC}&staff=nobody`]) expect((await times(q)).status).toBe(404); });
});

describe('booking', () => {
  it('makes one contact, enquiry and held appointment, tells the team, and emails a private link', async () => {
    mails.length = 0; const f = await form('Ada', { note: 'Sore tooth', phone: '08031234567' }), r = await send(f);
    expect(r).toMatchObject({ status: 200, j: { ok: true, emailed: true, appointment: { status: 'pending_confirmation', service: 'Check-up' } } });
    const a = await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, source: 'website' } }), c = await prisma.crmContact.findUniqueOrThrow({ where: { id: a.contactId }, include: { leads: true } });
    expect(a).toMatchObject({ status: 'pending_confirmation', notes: 'Sore tooth', createdById: null }); expect(a.startsAt!.toISOString()).toBe(f.start);
    expect(c).toMatchObject({ emailNorm: 'ada@bp.test', phoneNorm: '2348031234567' }); expect(c.leads).toHaveLength(1); expect(c.leads[0]).toMatchObject({ source: 'website_form', service: 'Check-up' }); expect(a.leadId).toBe(c.leads[0].id);
    expect(await prisma.crmNotification.count({ where: { orgId: ORG, href: `/crm/appointments/${a.id}` } })).toBe(1);
    await settle(); expect(mails.find((m) => m.to === 'ada@bp.test')!.html).toContain(r.j.manage); expect(mails.some((m) => m.to === 'dra@bp.test' && m.html.includes('/book/manage/'))).toBe(false);
    expect((await times()).j.days[4].times.find((t: { start: string }) => t.start === f.start)?.staffId).not.toBe(f.staff);
    // The same form again after a dropped connection: the same booking.
    expect((await send(f)).j.manage).toBe(r.j.manage); expect(await prisma.crmAppointment.count({ where: { orgId: ORG } })).toBe(1);
  });
  it('gives one time to one person when many ask at once, and one booking to a form sent many times', async () => {
    const s = await slot(3), one = await Promise.all(['Q1', 'Q2', 'Q3', 'Q4', 'Q5'].map(async (w) => send(await form(w, { start: s.start, staff: s.staffId }))));
    expect(one.filter((r) => r.status === 200)).toHaveLength(1); expect(one.filter((r) => r.status === 409)).toHaveLength(4);
    const t = await slot(5), f = await form('Twin', { start: t.start, staff: t.staffId }), many = await Promise.all([1, 2, 3, 4].map(() => send(f)));
    expect(many.map((r) => r.status)).toEqual([200, 200, 200, 200]); expect(new Set(many.map((r) => r.j.manage)).size).toBe(1);
  });
  it('checks the details and never trusts the sender about who, what or when', async () => {
    const before = await prisma.crmAppointment.count(), f = await form('Eve');
    expect(await send({ ...f, email: 'nope' })).toMatchObject({ status: 400, j: { fields: ['email'] } }); expect((await send({ ...f, name: ' ' })).j.fields).toEqual(['name']); expect((await send({ ...f, email: '' })).status).toBe(400);
    const at3am = new Date(f.start); at3am.setUTCHours(2, 0, 0, 0);
    for (const x of [{ service: HIDDEN, staff: A }, { service: OTHER_SVC }, { staff: 'x' }, { start: at3am.toISOString() }, { start: new Date(Date.now() - 864e5).toISOString() }, { start: 'soon' }]) expect((await send({ ...f, ...x })).status).toBe(409);
    expect((await send(f, 'bp-clinic', 'http://evil.test')).status).toBe(403); expect((await send(f, 'bp-clinic', null)).status).toBe(403);
    expect((await send('{')).status).toBe(400); expect((await send({ ...f, note: 'x'.repeat(9000) })).status).toBe(413); expect((await send(f, 'nobody-here')).status).toBe(404);
    expect((await send({ ...f, website: 'spam' })).j).toEqual({ ok: true });
    limit.ok = false; expect((await send(f)).status).toBe(429); expect((await times()).status).toBe(429); limit.ok = true;
    expect(await prisma.crmAppointment.count()).toBe(before); expect(await prisma.crmContact.count({ where: { emailNorm: 'eve@bp.test' } })).toBe(0);
  });
  it('says the same thing to a stranger whether or not the person has an appointment, and does not rename them', async () => {
    const a = await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, notes: 'Sore tooth' } }), free = await findFree(a.startsAt!);
    const taken = await send({ service: SVC, staff: a.staffId, start: a.startsAt!.toISOString(), name: 'Nobody', email: 'nobody@bp.test', submissionId: sid() });
    const clash = await send({ service: SVC, staff: free, start: a.startsAt!.toISOString(), name: 'Mallory', email: 'ada@bp.test', submissionId: sid() });
    expect(clash).toEqual(taken); expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: a.contactId } })).name).toBe('Ada');
  });
  it('typing somebody\'s phone or email never joins two people up', async () => {
    const known = await prisma.crmContact.create({ data: { orgId: ORG, name: 'Phone Only', phone: '08035550001', phoneNorm: '2348035550001' } });
    const r = await send(await form('Stranger', { phone: '08035550001' })); expect(r.status).toBe(200);
    expect(await prisma.crmContact.findUniqueOrThrow({ where: { id: known.id } })).toMatchObject({ emailNorm: null }); expect(await prisma.crmAppointment.count({ where: { contactId: known.id } })).toBe(0);
    const s = await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: 'stranger@bp.test' } }); expect(s.phoneNorm).toBeNull(); expect(await prisma.crmDuplicate.count({ where: { orgId: ORG, OR: [{ aId: s.id }, { bId: s.id }] } })).toBe(1);
    expect((await send(await form('Stranger', { phone: '08035550002' }))).status).toBe(200); expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: s.id } })).phoneNorm).toBeNull();
  });
  it('one person cannot fill the diary, and neither can a crowd', async () => {
    let ok = 0; for (let i = 0; i < OPEN_PER_PERSON + 1; i++) { const s = (await times()).j.days[6 + i].times[0]; const r = await send(await form('Greedy', { start: s.start, staff: s.staffId })); if (r.status === 200) ok++; else expect(r.j.error).toMatch(/contact us/); }
    expect(ok).toBe(OPEN_PER_PERSON);
    const c = await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG } });
    await prisma.crmAppointment.createMany({ data: Array.from({ length: HOURLY_CAP }, () => ({ orgId: ORG, contactId: c.id, status: 'cancelled', source: 'website', serviceName: 'filler' })) });
    expect((await send(await form('Late'))).status).toBe(429); await prisma.crmAppointment.deleteMany({ where: { serviceName: 'filler' } });
  });
});
async function findFree(start: Date) { const j = (await times(`service=${SVC}&staff=${B}`)).j; return j.days.some((d: { times: { start: string }[] }) => d.times.some((t) => t.start === start.toISOString())) ? B : A; }

describe('the customer\'s own link', () => {
  it('shows the appointment and nothing private', async () => {
    const a = await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, notes: 'Sore tooth' } }), m = await loadManaged(manageToken(a.id));
    expect(m).toMatchObject({ business: 'Bright Smiles', canChange: true, bookAgain: '/book/bp-clinic' }); expect(JSON.stringify(m)).not.toMatch(/Ada|bp\.test|Sore|0803/);
  });
  it('moves it, asks the team to confirm again, and tells them', async () => {
    const a = await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, notes: 'Sore tooth' } }), t = manageToken(a.id);
    await prisma.crmAppointment.update({ where: { id: a.id }, data: { status: 'confirmed' } });
    const r = await mGET(req(`/api/book/manage/${t}`), { params: { token: t } }), to = (await r.json()).days[6].times[2]; expect(to.staffId).toBe(a.staffId);
    mails.length = 0; expect(await manage(t, { action: 'move', start: to.start })).toMatchObject({ status: 200, j: { appointment: { start: to.start, status: 'pending_confirmation' } } });
    expect(await prisma.crmNotification.count({ where: { orgId: ORG, dedupeKey: `appointment:${a.id}:moved:1` } })).toBe(1); await settle(); expect(mails.find((m) => m.to === 'ada@bp.test')!.subject).toMatch(/received your new time/);
    expect((await manage(t, { action: 'move', start: a.startsAt!.toISOString().replace('T', 'T0') })).status).toBe(409);
  });
  it('cancels once, frees the time, and tells the team', async () => {
    const a = await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, notes: 'Sore tooth' } }), t = manageToken(a.id), r = await Promise.all([manage(t, { action: 'cancel' }), manage(t, { action: 'cancel' })]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]); expect(await prisma.crmAppointment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: 'cancelled', slotKey: null });
    expect(await prisma.crmNotification.count({ where: { dedupeKey: `appointment:${a.id}:cancelled` } })).toBe(1); expect((await loadManaged(t))!.canChange).toBe(false);
  });
  it('respects the notice period, and a link that was not made here opens nothing', async () => {
    const r = await send(await form('Near')), t = r.j.manage.split('/').pop() as string, id = t.split('.')[0], soon = new Date(Date.now() + 3 * 3_600_000);
    await prisma.crmAppointment.update({ where: { id }, data: { startsAt: soon, endsAt: new Date(+soon + 3_600_000) } });
    expect((await loadManaged(t))).toMatchObject({ canChange: false, tooLate: true }); expect(await manage(t, { action: 'cancel' })).toMatchObject({ status: 403 });
    const other = await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, id: { not: id }, status: 'pending_confirmation' } }), forged = `${other.id}.${t.split('.')[1]}`;
    expect((await manage(forged, { action: 'cancel' })).status).toBe(404); expect((await mGET(req('/x'), { params: { token: forged } })).status).toBe(404); expect(await manage(t, { action: 'confirm' })).toMatchObject({ status: 400 });
    expect((await prisma.crmAppointment.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('pending_confirmation');
  });
});
