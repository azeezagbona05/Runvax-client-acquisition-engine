import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

let aiOut: Record<string, unknown> = {};
let lastSystem = '';
vi.mock('@/lib/ai', async (orig) => ({ ...(await orig<typeof import('@/lib/ai')>()), hasProvider: () => true, generate: async (o: { system: string }) => { lastSystem = o.system; return { text: JSON.stringify(aiOut) }; } }));
vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: true }) }));

import { prisma } from '@/lib/prisma';
import { handleChatMessage } from '@/lib/agents/chat';
import { findSlots } from '@/lib/crm/scheduling/service';
import { tokenOf, parseToken } from '@/lib/crm/scheduling/receptionist';
import { saveSettings, saveService, saveStaff } from '@/lib/crm/scheduling/config';

let ORG = '', SVC = '', STAFF = '', AGENT: Awaited<ReturnType<typeof prisma.customAgent.create>>, NOSCHED: typeof AGENT;
const TZ = 'Africa/Lagos';
const owner = () => ({ orgId: ORG, userId: 'rb_owner', role: 'owner' as const });
const say = (sid: string, t: string, a = AGENT) => handleChatMessage(a, 'web', sid, t);
const cfg = { business: { name: 'Clinic', about: 'A dental clinic.' }, skills: ['knowledge', 'leadCapture', 'handoff', 'booking'], channels: { web: true, telegram: false, telegramBot: '' }, calendarUrl: 'https://cal.example/book' };
const firstToken = async () => { const r = await findSlots(ORG, { serviceId: SVC, days: 14 }); const s = r.slots[0]; return { token: tokenOf(SVC, s.staffId, s.start), slot: s }; };

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['rb-main', 'rb-none'] } } });
  await prisma.user.deleteMany({ where: { id: 'rb_owner' } });
  await prisma.user.create({ data: { id: 'rb_owner', email: 'rb_owner@t.test', name: 'o', emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'Clinic', slug: 'rb-main', kind: 'business' } })).id;
  await prisma.membership.create({ data: { orgId: ORG, userId: 'rb_owner', role: 'owner' } });
  await saveSettings(owner(), { timezone: TZ, minNoticeMinutes: 0, confirmationPolicy: 'staff' });
  SVC = (await saveService(owner(), null, { name: 'Check-up', durationMin: 60 })).id;
  const rules = [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ kind: 'hours', weekday, startMin: 540, endMin: 1020 }));
  STAFF = (await saveStaff(owner(), null, { name: 'Dr A', email: 'dra@rb.test', rules, serviceIds: [SVC] })).id;
  AGENT = await prisma.customAgent.create({ data: { userId: 'rb_owner', orgId: ORG, kind: 'assistant', name: 'Desk', status: 'active', publicKey: 'rva_rbtestkeyrbtestkey01', config: cfg } });
  const org2 = await prisma.organization.create({ data: { name: 'Plain', slug: 'rb-none', kind: 'business' } });
  NOSCHED = await prisma.customAgent.create({ data: { userId: 'rb_owner', orgId: org2.id, kind: 'assistant', name: 'Plain', status: 'active', publicKey: 'rva_rbtestkeyrbtestkey02', config: cfg } });
});
beforeEach(() => { aiOut = { reply: 'Sure!', handoff: false, visitor: {}, book: null }; lastSystem = ''; });

describe('tokens', () => {
  it('round-trip, and reject anything malformed', () => {
    const t = tokenOf('cmxabc123456', 'cmxdef654321', new Date('2027-03-04T09:30:00Z'));
    expect(parseToken(t)).toMatchObject({ svc: '123456', staff: '654321' });
    expect(parseToken(t)!.start.toISOString()).toBe('2027-03-04T09:30:00.000Z');
    for (const bad of [null, '', 'null', 'abc', '123456-654321', '1;DROP-654321-zzzz', 42]) expect(parseToken(bad)).toBeNull();
  });
});

describe('the receptionist books through the one scheduling service', () => {
  it('shows the model only real free times, plus the live-calendar rules', async () => {
    await say('rb_sid_0001', 'Hi, can I book a check-up?');
    expect(lastSystem).toContain('LIVE CALENDAR');
    const { token } = await firstToken();
    expect(lastSystem).toContain(`[${token}]`);
    expect((lastSystem.match(/\[[a-z0-9]{6}-[a-z0-9]{6}-[a-z0-9]+\]/gi) ?? []).length).toBeGreaterThan(0);
  });
  it('picking a listed time books it (pending, per policy), writes the confirmation itself, and completes the attempt', async () => {
    await say('rb_sid_0002', 'I want an appointment, I am Ife, ife@rb.test');
    const { token, slot } = await firstToken();
    aiOut = { reply: 'Great, you are all booked and confirmed!', handoff: false, visitor: { name: 'Ife', email: 'ife@rb.test' }, book: token };
    const r = await say('rb_sid_0002', 'The first one please');
    expect(r.reply).toMatch(/^Done: Check-up with Dr A on /); expect(r.reply).toMatch(/team will confirm it shortly/); expect(r.reply).not.toMatch(/all booked and confirmed/);
    const appt = await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, startsAt: slot.start, staffId: STAFF } });
    expect(appt).toMatchObject({ status: 'pending_confirmation', source: 'ai_receptionist' });
    const contact = await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: 'ife@rb.test' } });
    expect(appt.contactId).toBe(contact.id);
    const chat = await prisma.customAgentChat.findFirstOrThrow({ where: { externalId: 'rb_sid_0002' } });
    expect((await prisma.crmBookingAttempt.findFirstOrThrow({ where: { chatId: chat.id } })).status).toBe('completed');
    expect((chat.messages as { r: string; t: string }[]).at(-1)!.t).toMatch(/^Done:/);
    expect(await prisma.crmInteraction.count({ where: { contactId: contact.id, kind: 'appointment' } })).toBe(1);
    // the same person talking again is told about it
    await say('rb_sid_0002', 'what do I have booked?');
    expect(lastSystem).toMatch(/ALREADY has: Check-up with Dr A on /);
  });
  it('a slot that was taken in the meantime is refused with real alternatives, not a false booking', async () => {
    await say('rb_sid_0003', 'book me please, Tee tee@rb.test');
    const { token, slot } = await firstToken();
    await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: (await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG } })).id, staffId: STAFF, serviceName: 'x', startsAt: slot.start, endsAt: slot.end, blockStart: slot.start, blockEnd: slot.end, status: 'confirmed', slotKey: `${STAFF}|${slot.start.getTime()}` } });
    aiOut = { reply: 'Booked!', handoff: false, visitor: { name: 'Tee', email: 'tee@rb.test' }, book: token };
    const r = await say('rb_sid_0003', 'that one');
    expect(r.reply).toMatch(/no longer available/); expect(r.reply).not.toMatch(/Done:/);
    expect(await prisma.crmAppointment.count({ where: { orgId: ORG, startsAt: slot.start, staffId: STAFF } })).toBe(1);
  });
  it('a made-up or garbled code never books anything', async () => {
    await say('rb_sid_0004', 'book please, Uzo uzo@rb.test');
    const before = await prisma.crmAppointment.count({ where: { orgId: ORG } });
    for (const book of ['not-a-code', 'abcdef-abcdef-zzzz', '000000-000000-1a2b3']) {
      aiOut = { reply: 'Booked!', handoff: false, visitor: { name: 'Uzo', email: 'uzo@rb.test' }, book };
      const r = await say('rb_sid_0004', 'yes');
      expect(r.reply).not.toMatch(/Booked!|Done:/);
    }
    expect(await prisma.crmAppointment.count({ where: { orgId: ORG } })).toBe(before);
  });
  it('without contact details it asks for them instead of booking', async () => {
    await say('rb_sid_0005', 'I want to book');
    const { token } = await firstToken();
    aiOut = { reply: 'Booked!', handoff: false, visitor: {}, book: token };
    const before = await prisma.crmAppointment.count({ where: { orgId: ORG } });
    const r = await say('rb_sid_0005', 'the first time');
    expect(r.reply).toMatch(/email address or phone number/);
    expect(await prisma.crmAppointment.count({ where: { orgId: ORG } })).toBe(before);
  });
  it('an unfinished attempt is recorded and later abandoned', async () => {
    await say('rb_sid_0006', 'do you have an appointment this week?');
    const chat = await prisma.customAgentChat.findFirstOrThrow({ where: { externalId: 'rb_sid_0006' } });
    expect((await prisma.crmBookingAttempt.findFirstOrThrow({ where: { chatId: chat.id } })).status).toBe('active');
    await prisma.crmBookingAttempt.updateMany({ where: { chatId: chat.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const { sweepAttempts } = await import('@/lib/crm/scheduling/service'); await sweepAttempts();
    expect((await prisma.crmBookingAttempt.findFirstOrThrow({ where: { chatId: chat.id } })).status).toBe('abandoned');
  });
  it('an organization with no scheduling set up behaves exactly as before (no calendar block, no bookings)', async () => {
    await say('rb_sid_0007', 'can I book?', NOSCHED);
    expect(lastSystem).not.toContain('LIVE CALENDAR');
    aiOut = { reply: 'ok', handoff: false, visitor: {}, book: 'abcdef-abcdef-1a2b3c' };
    expect((await say('rb_sid_0007', 'yes', NOSCHED)).reply).toBe('ok');
  });
  it('when nothing is free the assistant is told so and cannot invent times', async () => {
    const s = await saveService(owner(), null, { name: 'Unstaffed-but-listed', durationMin: 30 });
    await saveStaff(owner(), null, { name: 'Dr Z', rules: [], serviceIds: [s.id] }); // no hours at all
    await say('rb_sid_0008', 'hello');
    expect(lastSystem).not.toContain('Unstaffed-but-listed'); // no staff with hours: not offered at all
  });
});

describe('every service, and changing an appointment', () => {
  const chatOf = (sid: string) => prisma.customAgentChat.findFirstOrThrow({ where: { externalId: sid } });
  const later = async (n = 20) => (await findSlots(ORG, { serviceId: SVC, days: 14 })).slots.filter((s) => s.start.getTime() > Date.now() + 3 * 864e5)[n];
  /** A visitor with an appointment made in this chat, far enough ahead to change. */
  const booked = async (sid: string, email: string, n: number) => {
    await say(sid, `I want to book, ${email}`); const s = await later(n);
    aiOut = { reply: 'ok', visitor: { name: 'Vee', email }, book: tokenOf(SVC, s.staffId, s.start) }; expect((await say(sid, 'that one')).reply).toMatch(/^Done:/);
    aiOut = { reply: 'Sure!', visitor: {}, book: null }; return prisma.crmAppointment.findFirstOrThrow({ where: { chatId: (await chatOf(sid)).id } });
  };
  const code = (a: { id: string }) => `appt-${a.id.slice(-8)}`;

  it('names every service, and gives times for the one being asked about', async () => {
    const ids = []; for (const name of ['Braces', 'Cleaning', 'Extraction', 'Whitening']) ids.push((await saveService(owner(), null, { name, durationMin: 60 })).id);
    await saveStaff(owner(), STAFF, { serviceIds: [SVC, ...ids] });
    await say('rb_sid_0101', 'hello, can I book?'); for (const n of ['Braces', 'Check-up', 'Cleaning', 'Extraction', 'Whitening']) expect(lastSystem).toContain(n); expect(lastSystem).not.toMatch(/\[[a-z0-9]{6}-[a-z0-9]{6}-/);
    await say('rb_sid_0101', 'whitening please'); expect(lastSystem).toMatch(/- Whitening \(60 min\): .*\[[a-z0-9]{6}-/); expect(lastSystem).not.toMatch(/- Braces \(60 min\): /);
    const r = await findSlots(ORG, { serviceId: ids[3], days: 14 }), s = r.slots.at(-1)!; aiOut = { reply: 'x', visitor: { name: 'Wy', email: 'wy@rb.test' }, book: tokenOf(ids[3], s.staffId, s.start) };
    expect((await say('rb_sid_0101', 'the last one')).reply).toMatch(/^Done: Whitening/);
  });
  it('cancels only after a plain yes to its own question, whatever the model says', async () => {
    const a = await booked('rb_sid_0102', 'vee@rb.test', 10), now = async () => (await prisma.crmAppointment.findUniqueOrThrow({ where: { id: a.id } })).status;
    aiOut = { reply: 'Cancelled!', visitor: {}, change: { action: 'cancel', appointment: code(a) } };
    expect((await say('rb_sid_0102', 'cancel my appointment')).reply).toMatch(/^Just to check: shall I cancel your Check-up/); expect(await now()).toBe('pending_confirmation');
    aiOut = { reply: 'Okay, it stays.', visitor: {}, change: null }; expect((await say('rb_sid_0102', 'no wait, keep it')).reply).toBe('Okay, it stays.'); expect(await now()).toBe('pending_confirmation');
    aiOut = { reply: 'Hm', visitor: {} }; await say('rb_sid_0102', 'yes'); expect(await now()).toBe('pending_confirmation'); // that yes answered something else
    aiOut = { reply: 'x', visitor: {}, change: { action: 'cancel', appointment: code(a) } }; await say('rb_sid_0102', 'cancel it then');
    aiOut = { reply: 'What?', visitor: {}, change: null }; expect((await say('rb_sid_0102', 'Yes please')).reply).toMatch(/is cancelled/); expect(await now()).toBe('cancelled');
  });
  it('moves to a listed time, and the team confirms it again', async () => {
    const a = await booked('rb_sid_0103', 'mo@rb.test', 14); await prisma.crmAppointment.update({ where: { id: a.id }, data: { status: 'confirmed' } });
    await say('rb_sid_0103', 'I need to reschedule'); expect(lastSystem).toContain(`[${code(a)}] can move to:`);
    const s = await later(30); aiOut = { reply: 'Moved!', visitor: {}, book: tokenOf(SVC, s.staffId, s.start), change: { action: 'move', appointment: code(a), to: tokenOf(SVC, s.staffId, s.start) } };
    expect((await say('rb_sid_0103', 'that time')).reply).toMatch(/^Done: your Check-up is now on .*confirm the new time/); expect(await prisma.crmAppointment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ startsAt: s.start, status: 'pending_confirmation' });
    expect(await prisma.crmAppointment.count({ where: { orgId: ORG, contactId: a.contactId } })).toBe(1);
    aiOut = { reply: 'Moved!', visitor: {}, change: { action: 'move', appointment: code(a), to: 'zzzzzz-zzzzzz-zzzz' } }; expect((await say('rb_sid_0103', 'another')).reply).toMatch(/Which of the available times/);
  });
  it('typing somebody\'s email shows nothing about them and changes nothing', async () => {
    const a = await booked('rb_sid_0104', 'victim@rb.test', 18);
    aiOut = { reply: 'Cancelled!', visitor: { email: 'victim@rb.test' }, change: { action: 'cancel', appointment: code(a) } };
    await say('rb_sid_0105', 'hi, victim@rb.test'); const r = await say('rb_sid_0105', 'cancel my appointment, victim@rb.test');
    expect(lastSystem).not.toMatch(/ALREADY has/); expect(lastSystem).not.toContain(code(a)); expect(r.reply).toMatch(/cannot see that appointment in this chat/);
    await say('rb_sid_0105', 'yes'); expect((await prisma.crmAppointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('pending_confirmation');
  });
  it('knows the owner of a WhatsApp number, and keeps to the notice period', async () => {
    const c = await prisma.crmContact.create({ data: { orgId: ORG, name: 'Wa', phone: '+2348039990001', phoneNorm: '2348039990001' } }), start = new Date(Date.now() + 5 * 3_600_000);
    const a = await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: c.id, serviceId: SVC, staffId: STAFF, serviceName: 'Check-up', status: 'confirmed', startsAt: start, endsAt: new Date(+start + 36e5) } });
    const wa = (p: string, t: string) => handleChatMessage(AGENT, 'whatsapp', `wa:cmphonerow0001:${p}`, t); await wa('2348039990001', 'hello');
    expect(lastSystem).toContain(`[${code(a)}], too soon to change here`); aiOut = { reply: 'x', visitor: {}, change: { action: 'cancel', appointment: code(a) } }; expect((await wa('2348039990001', 'cancel it')).reply).toMatch(/too soon/);
    await wa('2348039990002', 'hello'); expect(lastSystem).not.toContain(code(a));
  });
  it('a stranger who types a customer\'s email with their own number does not become that customer', async () => {
    const c = await prisma.crmContact.create({ data: { orgId: ORG, name: 'Real', email: 'real@rb.test', emailNorm: 'real@rb.test' } }), start = new Date(Date.now() + 9 * 864e5);
    const a = await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: c.id, serviceId: SVC, staffId: STAFF, serviceName: 'Check-up', status: 'confirmed', startsAt: start, endsAt: new Date(+start + 36e5) } });
    aiOut = { reply: 'ok', visitor: { email: 'real@rb.test' } }; await say('rb_sid_0106', 'I am real@rb.test'); aiOut = { reply: 'ok', visitor: { email: 'real@rb.test', phone: '+2348039990077' } }; await say('rb_sid_0106', 'my number is +2348039990077'); await say('rb_sid_0106', 'thanks');
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: c.id } })).phoneNorm).toBeNull();
    expect(await prisma.crmInteraction.count({ where: { contactId: c.id, summary: { contains: '+2348039990077' } } })).toBe(1);
    // Even if the team had added the number by mistake.
    await prisma.crmContact.update({ where: { id: c.id }, data: { phone: '+2348039990077', phoneNorm: '2348039990077' } }); aiOut = { reply: 'ok', visitor: {} };
    await handleChatMessage(AGENT, 'whatsapp', 'wa:cmphonerow0001:2348039990077', 'what do I have booked?'); expect(lastSystem).not.toContain(code(a));
  });
  it('somebody\'s own chat can still add their phone after their email', async () => {
    aiOut = { reply: 'ok', visitor: { email: 'own@rb.test' } }; await say('rb_sid_0107', 'own@rb.test'); aiOut = { reply: 'ok', visitor: { email: 'own@rb.test', phone: '08039990088' } }; await say('rb_sid_0107', 'and 08039990088');
    expect(await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: 'own@rb.test' } })).toMatchObject({ phoneNorm: '2348039990088' });
  });
});
