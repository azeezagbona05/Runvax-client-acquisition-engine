import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, type Actor } from '@/lib/crm/core/service';
import { book, requestAppointment, getAppointment, setNotes, campaignMeetings, listAppointments, type BookCtx } from '@/lib/crm/scheduling/service';

let ORG = '', OTHER = '', ANN = '', BEN = '', SVC = '', STAFF = '';
const U = 'ad_owner';
const ctx: () => BookCtx = () => ({ orgId: ORG, userId: U, role: 'manager', source: 'manual', byStaff: true });
const actor = (role: Actor['role'] = 'manager', userId = U, orgId = ORG): Actor => ({ orgId, userId, role });
const at = (days: number, hour: number) => { const d = new Date(Date.now() + days * 86_400_000); d.setUTCHours(hour, 0, 0, 0); return d; };

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['ad-main', 'ad-other'] } } });
  await prisma.user.deleteMany({ where: { id: U } });
  await prisma.user.create({ data: { id: U, email: `${U}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: U } })).id;
  ORG = await mk('ad-main'); OTHER = await mk('ad-other');
  await recordEnquiry(ORG, { name: 'Ann', email: 'ann@ad.test' }); await recordEnquiry(ORG, { name: 'Ben', email: 'ben@ad.test' });
  const id = async (email: string) => (await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: email } })).id;
  ANN = await id('ann@ad.test'); BEN = await id('ben@ad.test');
  SVC = (await prisma.crmService.create({ data: { orgId: ORG, name: 'Check-up', durationMin: 30 } })).id;
  STAFF = (await prisma.crmStaff.create({ data: { orgId: ORG, name: 'Dr Obi', active: true, services: { create: { serviceId: SVC } }, rules: { create: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ orgId: ORG, kind: 'hours', weekday, startMin: 0, endMin: 1440 })) } } })).id;
});

describe('a requested appointment', () => {
  it('is given a time on the same record, keeping where it came from', async () => {
    const req = await requestAppointment({ ...ctx(), source: 'ai_receptionist' }, { contactId: ANN, serviceId: SVC, note: 'Mornings' });
    const booked = await book(ctx(), { contactId: ANN, serviceId: SVC, staffId: STAFF, start: at(3, 10), requestId: req.id });
    expect(booked).toMatchObject({ id: req.id, status: 'confirmed', source: 'ai_receptionist', notes: 'Mornings' });
    expect(await prisma.crmAppointment.count({ where: { orgId: ORG, contactId: ANN } })).toBe(1);
    await expect(book(ctx(), { contactId: ANN, serviceId: SVC, staffId: STAFF, start: at(4, 10), requestId: req.id })).rejects.toThrow(/already been dealt with/);
  });
  it('still cannot take a time someone else holds, or be used for another customer', async () => {
    const req = await requestAppointment(ctx(), { contactId: BEN, serviceId: SVC });
    await expect(book(ctx(), { contactId: BEN, serviceId: SVC, staffId: STAFF, start: at(3, 10), requestId: req.id })).rejects.toThrow(/no longer available/);
    await expect(book(ctx(), { contactId: ANN, serviceId: SVC, staffId: STAFF, start: at(5, 10), requestId: req.id })).rejects.toThrow(/already been dealt with/);
    expect((await prisma.crmAppointment.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('requested');
  });
});

describe('one appointment', () => {
  it('shows its details and notes inside its own organization only', async () => {
    const id = (await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, contactId: ANN } })).id;
    await setNotes(ctx(), id, 'Bring records');
    const d = await getAppointment(actor(), id);
    expect(d.appointment).toMatchObject({ notes: 'Bring records', staffName: 'Dr Obi', serviceName: 'Check-up' });
    expect(d.history.length).toBeGreaterThan(0);
    await expect(getAppointment(actor('manager', U, OTHER), id)).rejects.toThrow(/not found/);
    await expect(setNotes({ ...ctx(), role: 'viewer' }, id, 'x')).rejects.toThrow(/read-only/);
  });
  it('does not open another person\'s customer to an agent', async () => {
    await prisma.crmContact.update({ where: { id: ANN }, data: { assigneeId: U } });
    const id = (await prisma.crmAppointment.findFirstOrThrow({ where: { orgId: ORG, contactId: ANN } })).id;
    expect(await getAppointment(actor('agent', 'someone_else'), id)).toMatchObject({ canOpenContact: false, history: [] });
  });
  it('is found by the customer\'s name, not by digits inside it', async () => {
    await prisma.crmContact.update({ where: { id: BEN }, data: { phone: '0807', phoneNorm: '0807' } });
    expect(await listAppointments(ORG, { q: 'Room 7' })).toEqual([]);
  });
});

describe('campaign meetings on the calendar', () => {
  it('are shown for the organization, and to agents only their own', async () => {
    const c = await prisma.outreachCampaign.create({ data: { userId: U, orgId: ORG, name: 'Spring', subject: 's', body: 'b' } });
    await prisma.outreachLead.create({ data: { userId: U, orgId: ORG, campaignId: c.id, email: 'demo@ad.test', business: 'Acme', token: `ad-${Date.now()}`, demoAt: at(2, 9) } });
    const range = [at(0, 0).toISOString(), at(7, 0).toISOString()] as const;
    expect((await campaignMeetings(actor(), ...range)).map((m) => m.who)).toEqual(['Acme']);
    expect(await campaignMeetings(actor('agent', 'someone_else'), ...range)).toEqual([]);
    expect(await campaignMeetings(actor('manager', U, OTHER), ...range)).toEqual([]);
    expect(await campaignMeetings(actor())).toEqual([]);
  });
});
