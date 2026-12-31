/** Conversations and appointments through a connected AI app, on a real disposable MySQL. Mail is captured, never sent. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const { who, mails } = vi.hoisted(() => ({ who: { id: '' }, mails: [] as { to: string; subject: string }[] }));
const guard = vi.hoisted(() => async () => ({ ok: true, userId: who.id }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: guard, requireUser: guard }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<object>()), createTransporter: () => ({ sendMail: async (m: { to: string; subject: string }) => { mails.push({ to: m.to, subject: m.subject }); return {}; } }) }));
import { prisma } from '@/lib/prisma';
import { resolveContact, type Actor } from '@/lib/crm/core/service';
import { saveService, saveSettings, saveStaff } from '@/lib/crm/scheduling/config';
import { requestAppointment } from '@/lib/crm/scheduling/service';
import { addDays, dateKey, wallOf, wallToInstant } from '@/lib/crm/scheduling/time';
import { allScopes } from '@/lib/mcp/scopes';
import { APP, call, connect, person, run } from '../helpers/mcp';

type P = { id: string; org: string }; let a: P, b: P, mate: P, access: string, other: string, colleague: string, viewer: string, svc: string, dr: string, ada: string, monday: string;
const TZ = 'Africa/Lagos', row = (id: string) => prisma.crmAppointment.findUniqueOrThrow({ where: { id } });
const contact = async (tag: string, email = true) => (await resolveContact(a.org, { name: tag, ...(email ? { email: `${tag}-${run}@ap.test` } : { phone: `0803${Math.floor(1e6 + Math.random() * 8e6)}` }) })).contact.id;
const at = (h: number) => { const [y, m, d] = monday.split('-').map(Number); return wallToInstant(y, m, d, h * 60, TZ).toISOString(); };
const told = async (to: string, subject: RegExp) => vi.waitFor(() => expect(mails.some((m) => m.to.startsWith(to) && subject.test(m.subject))).toBe(true), { timeout: 5000 });
const bookAt = (h: number, customer_id = ada, o: object = {}, t = access) => call(t, 'create_appointment', { customer_id, service_id: svc, staff_id: dr, start: at(h), ...o });
beforeAll(async () => {
  Object.assign(process.env, { MCP_CONNECTIONS: '1', NEXTAUTH_URL: APP, ORG_SCOPED_READS: '1', SMTP_HOST: 'local.test' }); process.env.NEXTAUTH_SECRET ??= 'x'.repeat(40); for (const k of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY']) delete process.env[k];
  a = await person('pa'); b = await person('pb'); mate = await person('pm', a.org, 'agent'); const v = await person('pv', a.org, 'viewer'), own: Actor = { orgId: a.org, userId: a.id, role: 'owner' };
  await saveSettings(own, { timezone: TZ, minNoticeMinutes: 0, slotStepMinutes: 60, confirmationPolicy: 'staff', cancelNoticeHours: 24 }); svc = (await saveService(own, null, { name: 'Check-up', durationMin: 60 })).id;
  dr = (await saveStaff(own, null, { name: 'Dr A', userId: a.id, rules: [{ kind: 'hours', weekday: 1, startMin: 540, endMin: 1020 }], serviceIds: [svc] })).id; ada = await contact('ada');
  const w = wallOf(new Date(), TZ); let d = addDays(w.y, w.m, w.d, 8); while (wallOf(wallToInstant(d.y, d.m, d.d, 720, TZ), TZ).weekday !== 1) d = addDays(d.y, d.m, d.d, 1); monday = dateKey(d.y, d.m, d.d);
  const link = async (id: string, org: string) => { who.id = id; return (await connect([org])).access; }; other = await link(b.id, b.org); colleague = await link(mate.id, a.org); viewer = await link(v.id, a.org); access = await link(a.id, a.org);
});
beforeEach(() => { mails.length = 0; });

describe('appointments', () => {
  it('finds real free times, books one, tells the customer once, and a repeat books nothing more', async () => {
    const s = (await call(access, 'find_appointment_times')).data; expect(s).toMatchObject({ time_zone: TZ, times: [], services: [{ service_id: svc, minutes: 60, staff: [{ staff_id: dr, name: 'Dr A' }] }] });
    const f = (await call(access, 'find_appointment_times', { service_id: svc, from: monday, days: 1, limit: 3 })).data; expect(f.times).toHaveLength(3); expect(f.more).toBe(true); expect(f.times[0]).toMatchObject({ start: at(9) }); expect(f.times[0].local_time).toContain('09:00');
    const r = (await bookAt(9)).data; expect(r).toMatchObject({ appointment: { status: 'confirmed', customer: 'ada', staff: 'Dr A', starts_at: at(9) }, repeated: false }); expect(r.customer_told).toMatch(/is emailing the customer/); await told('ada', /is confirmed/);
    expect((await bookAt(9)).data).toMatchObject({ repeated: true, appointment: { appointment_id: r.appointment.appointment_id } }); expect((await bookAt(9, await contact('late'))).category).toBe('conflict'); expect(await prisma.crmAppointment.count({ where: { orgId: a.org } })).toBe(1);
    expect(await prisma.orgAuditLog.findFirst({ where: { orgId: a.org, action: 'crm.appointment.created' } })).toMatchObject({ actorId: a.id, actorLabel: 'via Claude' }); expect((await bookAt(20, ada)).category).toBe('conflict'); expect((await call(access, 'create_appointment', { customer_id: ada, service_id: svc, staff_id: dr, start: monday })).category).toBe('invalid_input');
  });
  it('confirms, moves and cancels, and is honest about a customer with no email', async () => {
    const quiet = await contact('noemail', false), r = (await bookAt(10, quiet, { still_to_confirm: true })).data, id = r.appointment.appointment_id, change = (c: string, o: object = {}) => call(access, 'update_appointment', { appointment_id: id, change: c, ...o });
    expect(r.appointment.status).toBe('pending_confirmation'); expect(r.customer_told).toMatch(/no email address/); expect((await change('confirm')).data.appointment.status).toBe('confirmed'); expect((await change('confirm')).category).toBe('conflict');
    expect((await change('move')).category).toBe('invalid_input'); expect((await change('move', { start: at(9) })).category).toBe('conflict'); expect((await change('move', { start: at(11) })).data.appointment.starts_at).toBe(at(11)); expect((await change('notes', { notes: 'Bring forms' })).data).toMatchObject({ appointment: { notes: 'Bring forms' }, customer_told: 'RUNVAX did not email the customer about this.' });
    expect((await change('completed')).category).toBe('conflict'); await prisma.crmAppointment.update({ where: { id }, data: { startsAt: new Date(Date.now() - 7_200_000), endsAt: new Date(Date.now() - 3_600_000) } }); expect((await change('no_show')).data.appointment.status).toBe('no_show');
    const x = (await bookAt(12)).data.appointment.appointment_id; expect((await call(access, 'cancel_appointment', { appointment_id: x, reason: 'Private reason' })).data.appointment.status).toBe('cancelled'); await told('ada', /was cancelled/); expect((await call(access, 'cancel_appointment', { appointment_id: x })).category).toBe('conflict'); expect((await bookAt(12, await contact('next'))).failed).toBe(false);
  });
  it('gives a request its first time instead of making a second appointment', async () => {
    const c = await contact('asks'), q = await requestAppointment({ orgId: a.org, userId: null, role: null, source: 'website', byStaff: false }, { contactId: c, serviceId: svc }); expect((await call(access, 'list_appointments', { status: 'requested' })).data.appointments).toMatchObject([{ appointment_id: q.id, starts_at: null, local_time: null }]);
    const move = (o: object) => call(access, 'update_appointment', { appointment_id: q.id, change: 'move', start: at(13), ...o }); expect((await move({})).text).toMatch(/staff_id/); expect((await move({ staff_id: dr })).data.appointment).toMatchObject({ appointment_id: q.id, status: 'confirmed' }); expect(await prisma.crmAppointment.count({ where: { contactId: c } })).toBe(1);
  });
  it('lists by local day, upcoming by default, and looks back for what is over', async () => {
    const day = (await call(viewer, 'list_appointments', { from: monday, to: monday })).data; expect(day.appointments.length).toBeGreaterThan(2); expect(day.appointments.every((x: { local_time: string; can_change: boolean }) => x.local_time.includes('Monday') && !x.can_change)).toBe(true); expect((await call(access, 'list_appointments', { from: '2027-02-02', to: '2027-02-01' })).category).toBe('invalid_input');
    expect((await call(access, 'list_appointments', { limit: 1 })).data).toMatchObject({ more: true, appointments: [{ starts_at: at(9) }] }); expect((await call(access, 'list_appointments', { status: 'no_show' })).data.appointments).toHaveLength(1);
  });
  it('a colleague’s, another organization’s, or a viewer’s change is refused and nobody is emailed', async () => {
    await prisma.crmContact.update({ where: { id: ada }, data: { assigneeId: a.id } }); const id = (await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: a.org, contactId: ada, status: 'confirmed' } })).id, before = await row(id); await new Promise((r) => setTimeout(r, 200)); mails.length = 0;
    for (const [t, want] of [[colleague, 'forbidden'], [viewer, 'forbidden'], [other, 'not_found']] as const) { expect((await call(t, 'cancel_appointment', { appointment_id: id })).category).toBe(want); expect((await call(t, 'update_appointment', { appointment_id: id, change: 'move', start: at(15) })).category).toBe(want); }
    expect((await bookAt(15, ada, {}, other)).failed).toBe(true); expect((await call(other, 'find_appointment_times', { service_id: svc })).category).toBe('not_found'); expect((await call(other, 'list_appointments', { from: monday, to: monday })).data.appointments).toEqual([]);
    who.id = a.id; const readOnly = (await connect([a.org], allScopes().filter((s) => s !== 'appointments:update'))).access; expect((await call(readOnly, 'cancel_appointment', { appointment_id: id })).http).toBe(403); expect(await row(id)).toEqual(before); expect(mails).toEqual([]);
  });
});

describe('conversations', () => {
  const talk = async (label: string, o: object = {}, texts = ['Hello, do you open on Saturday?', 'Yes, until noon.']) => {
    const agent = await prisma.customAgent.create({ data: { userId: a.id, orgId: a.org, publicKey: `ivy-${label}-${run}`, name: 'Ivy', kind: 'assistant', config: {} } as never });
    const chat = await prisma.customAgentChat.create({ data: { agentId: agent.id, userId: a.id, channel: 'web', externalId: `${label}-${run}`, messages: texts.map((t, i) => ({ r: i % 2 ? 'a' : 'v', t, at: Date.now() - 60_000 + i })) } as never });
    return prisma.crmConversation.create({ data: { orgId: a.org, chatId: chat.id, agentId: agent.id, agentName: 'Ivy', channel: 'web', visitorLabel: label, contactId: ada, ...o } });
  };
  it('searches, reads in order and pages back, without a way to reply', async () => {
    const c = await talk('ada', { handoffAt: new Date() }, Array.from({ length: 6 }, (_, i) => `m${i}`));
    expect((await call(access, 'search_conversations', { view: 'needs_person', query: 'ada' })).data).toMatchObject({ total: 1, conversations: [{ conversation_id: c.id, handled_by: 'waiting_for_a_person', waiting_for_reply: true, last_message: 'm5', messages: 6 }] });
    const d = (await call(access, 'get_conversation_details', { conversation_id: c.id, limit: 2 })).data; expect(d.messages.map((m: { text: string }) => m.text)).toEqual(['m4', 'm5']); expect(d).toMatchObject({ earlier_messages: 4, customer: { customer_id: ada, name: 'ada' }, messages: [{ from: 'customer' }, { from: 'ai_receptionist' }] }); expect(d.appointments.length).toBeGreaterThan(0);
    expect((await call(access, 'get_conversation_details', { conversation_id: c.id, limit: 2, skip_latest: 4 })).data).toMatchObject({ earlier_messages: 0, messages: [{ text: 'm0' }, { text: 'm1' }] });
  });
  it('saves a summary, and hides a colleague’s conversation and other organizations’', async () => {
    const c = await talk('zed', { assigneeId: a.id }); const s = (await call(access, 'summarise_conversation', { conversation_id: c.id })).data; expect(s).toMatchObject({ written_by: 'plain_description' }); expect((await prisma.crmConversation.findUniqueOrThrow({ where: { id: c.id } })).summary).toBe(s.summary); expect(await prisma.orgAuditLog.count({ where: { targetId: c.id, action: 'crm.conversation.summarised' } })).toBe(1);
    for (const t of [colleague, other]) { for (const n of ['get_conversation_details', 'summarise_conversation']) expect((await call(t, n, { conversation_id: c.id })).category, n).toBe('not_found'); expect((await call(t, 'search_conversations', { query: 'zed' })).data.total).toBe(0); } expect((await call(viewer, 'summarise_conversation', { conversation_id: c.id })).category).toBe('forbidden');
  });
});
