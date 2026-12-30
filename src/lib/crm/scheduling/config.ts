import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { type Actor, CrmError } from '../core/service';
import { cleanText, normEmail } from '../core/normalize';
import { getSettings } from './service';
import { validTz } from './time';

const mgr = (a: Actor) => { if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can change scheduling setup.'); };
const int = (v: unknown, min: number, max: number, what: string) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new CrmError(400, `${what} must be a whole number from ${min} to ${max}.`); return n; };

export async function saveSettings(a: Actor, p: Record<string, unknown>) {
  mgr(a);
  const data: Prisma.CrmSchedulingSettingsUpdateInput = {};
  if (p.timezone !== undefined) { if (!validTz(p.timezone)) throw new CrmError(400, 'Unknown time zone.'); data.timezone = p.timezone as string; }
  if (p.minNoticeMinutes !== undefined) data.minNoticeMinutes = int(p.minNoticeMinutes, 0, 20_160, 'Minimum notice');
  if (p.maxAdvanceDays !== undefined) data.maxAdvanceDays = int(p.maxAdvanceDays, 1, 365, 'Booking horizon');
  if (p.slotStepMinutes !== undefined) data.slotStepMinutes = int(p.slotStepMinutes, 5, 240, 'Slot spacing');
  if (p.cancelNoticeHours !== undefined) data.cancelNoticeHours = int(p.cancelNoticeHours, 0, 720, 'Cancellation notice');
  if (p.reminderHoursBefore !== undefined) data.reminderHoursBefore = int(p.reminderHoursBefore, 1, 72, 'Reminder time');
  if (p.confirmationPolicy !== undefined) { if (p.confirmationPolicy !== 'auto' && p.confirmationPolicy !== 'staff') throw new CrmError(400, 'Policy must be auto or staff.'); data.confirmationPolicy = p.confirmationPolicy; }
  for (const k of ['gcalSync', 'gcalInvite'] as const) if (p[k] !== undefined) {
    if (typeof p[k] !== 'boolean') throw new CrmError(400, 'Choose on or off.');
    data[k] = p[k] as boolean;
  }
  if (data.gcalSync === true) {
    const connected = await prisma.orgIntegration.findFirst({ where: { orgId: a.orgId, provider: 'gcal', status: 'connected' }, select: { id: true } });
    if (!connected) throw new CrmError(409, 'Connect Google Calendar first: an owner or admin can do this in Integrations.');
  }
  if (data.gcalSync === false) data.gcalInvite = false;
  await prisma.crmSchedulingSettings.upsert({ where: { orgId: a.orgId }, create: { orgId: a.orgId, ...(data as object) }, update: data });
  return getSettings(a.orgId);
}

export async function saveService(a: Actor, id: string | null, p: Record<string, unknown>) {
  mgr(a);
  const name = cleanText(p.name, 120);
  if (!id && !name) throw new CrmError(400, 'A service name is needed.');
  const data = {
    ...(name ? { name } : {}), ...(p.description !== undefined ? { description: cleanText(p.description, 400) } : {}),
    ...(p.durationMin !== undefined || !id ? { durationMin: int(p.durationMin, 5, 720, 'Duration') } : {}),
    ...(p.bufferBeforeMin !== undefined ? { bufferBeforeMin: int(p.bufferBeforeMin, 0, 240, 'Buffer before') } : {}),
    ...(p.bufferAfterMin !== undefined ? { bufferAfterMin: int(p.bufferAfterMin, 0, 240, 'Buffer after') } : {}),
    ...(typeof p.active === 'boolean' ? { active: p.active } : {}), ...(typeof p.online === 'boolean' ? { online: p.online } : {}),
  };
  if (id) {
    if (!(await prisma.crmService.findFirst({ where: { id, orgId: a.orgId }, select: { id: true } }))) throw new CrmError(404, 'Service not found');
    return prisma.crmService.update({ where: { id }, data });
  }
  return prisma.crmService.create({ data: { orgId: a.orgId, name: name!, ...(data as { durationMin: number }) } });
}

export const listServices = (orgId: string) => prisma.crmService.findMany({ where: { orgId }, orderBy: { name: 'asc' }, include: { staff: { select: { staffId: true } } } });
export const listLocations = (orgId: string) => prisma.crmLocation.findMany({ where: { orgId, active: true }, orderBy: { name: 'asc' } });
export async function saveLocation(a: Actor, p: Record<string, unknown>) {
  mgr(a); const name = cleanText(p.name, 120); if (!name) throw new CrmError(400, 'A location name is needed.');
  if (p.timezone && !validTz(p.timezone)) throw new CrmError(400, 'Unknown time zone.');
  return prisma.crmLocation.create({ data: { orgId: a.orgId, name, address: cleanText(p.address, 300), timezone: (p.timezone as string) || null } });
}

export async function listStaff(orgId: string) {
  return prisma.crmStaff.findMany({ where: { orgId }, orderBy: { name: 'asc' }, include: { rules: { orderBy: [{ weekday: 'asc' }, { startMin: 'asc' }] }, services: { select: { serviceId: true } } } });
}

const parseRules = (raw: unknown) => {
  if (!Array.isArray(raw)) throw new CrmError(400, 'Hours must be a list.');
  if (raw.length > 60) throw new CrmError(400, 'Too many hour blocks.');
  return raw.map((r) => {
    const x = r as { kind?: unknown; weekday?: unknown; startMin?: unknown; endMin?: unknown };
    const kind = x.kind === 'break' ? 'break' : 'hours', weekday = int(x.weekday, 0, 6, 'Weekday'), startMin = int(x.startMin, 0, 1439, 'Start'), endMin = int(x.endMin, 1, 1440, 'End');
    if (endMin <= startMin) throw new CrmError(400, 'Each block must end after it starts.');
    return { kind, weekday, startMin, endMin };
  });
};

/** Create or update a staff member, replacing their weekly hours and the services they offer in one step. */
export async function saveStaff(a: Actor, id: string | null, p: Record<string, unknown>) {
  mgr(a);
  const name = cleanText(p.name, 120);
  if (!id && !name) throw new CrmError(400, 'A name is needed.');
  if (p.email && !normEmail(p.email)) throw new CrmError(400, 'That email does not look right.');
  if (p.userId && !(await prisma.membership.findFirst({ where: { orgId: a.orgId, userId: String(p.userId), status: 'active' }, select: { id: true } }))) throw new CrmError(400, 'That person is not in this organization.');
  if (p.locationId && !(await prisma.crmLocation.findFirst({ where: { id: String(p.locationId), orgId: a.orgId }, select: { id: true } }))) throw new CrmError(400, 'Unknown location.');
  const calId = p.gcalCalendarId ? String(p.gcalCalendarId).trim() : null;
  if (calId && (calId.length > 190 || /\s/.test(calId) || !/^(primary|[^@\s]+@[^@\s]+\.[^@\s]+)$/.test(calId))) throw new CrmError(400, 'A Google calendar is identified by an email-style address, for example name@gmail.com or abc@group.calendar.google.com.');
  const rules = p.rules !== undefined ? parseRules(p.rules) : null;
  let serviceIds: string[] | null = null;
  if (p.serviceIds !== undefined) {
    serviceIds = Array.isArray(p.serviceIds) ? p.serviceIds.map(String) : [];
    const ok = await prisma.crmService.count({ where: { orgId: a.orgId, id: { in: serviceIds } } });
    if (ok !== serviceIds.length) throw new CrmError(400, 'Unknown service.');
  }
  return prisma.$transaction(async (tx) => {
    const base = { ...(name ? { name } : {}), ...(p.email !== undefined ? { email: p.email ? normEmail(p.email) : null } : {}), ...(p.userId !== undefined ? { userId: p.userId ? String(p.userId) : null } : {}), ...(p.locationId !== undefined ? { locationId: p.locationId ? String(p.locationId) : null } : {}), ...(p.gcalCalendarId !== undefined ? { gcalCalendarId: calId } : {}), ...(typeof p.active === 'boolean' ? { active: p.active } : {}) };
    let sid = id;
    if (id) { if (!(await tx.crmStaff.findFirst({ where: { id, orgId: a.orgId }, select: { id: true } }))) throw new CrmError(404, 'Staff member not found'); await tx.crmStaff.update({ where: { id }, data: base }); }
    else sid = (await tx.crmStaff.create({ data: { orgId: a.orgId, name: name!, ...base } })).id;
    if (rules) { await tx.crmAvailabilityRule.deleteMany({ where: { staffId: sid! } }); if (rules.length) await tx.crmAvailabilityRule.createMany({ data: rules.map((r) => ({ ...r, orgId: a.orgId, staffId: sid! })) }); }
    if (serviceIds) { await tx.crmStaffService.deleteMany({ where: { staffId: sid! } }); if (serviceIds.length) await tx.crmStaffService.createMany({ data: serviceIds.map((serviceId) => ({ staffId: sid!, serviceId })) }); }
    return tx.crmStaff.findUniqueOrThrow({ where: { id: sid! }, include: { rules: true, services: { select: { serviceId: true } } } });
  });
}

export const listBlocked = (orgId: string) => prisma.crmBlockedTime.findMany({ where: { orgId, endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' }, take: 200 });
export async function addBlocked(a: Actor, p: Record<string, unknown>) {
  mgr(a);
  const s = new Date(String(p.startsAt)), e = new Date(String(p.endsAt));
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e <= s) throw new CrmError(400, 'Choose a start and an end, with the end after the start.');
  if (e.getTime() - s.getTime() > 400 * 86_400_000) throw new CrmError(400, 'That is longer than a year.');
  if (p.staffId && !(await prisma.crmStaff.findFirst({ where: { id: String(p.staffId), orgId: a.orgId }, select: { id: true } }))) throw new CrmError(400, 'Unknown staff member.');
  return prisma.crmBlockedTime.create({ data: { orgId: a.orgId, staffId: p.staffId ? String(p.staffId) : null, startsAt: s, endsAt: e, reason: cleanText(p.reason, 200) } });
}
export async function removeBlocked(a: Actor, id: string) { mgr(a); const r = await prisma.crmBlockedTime.deleteMany({ where: { id, orgId: a.orgId } }); if (!r.count) throw new CrmError(404, 'Not found'); }
