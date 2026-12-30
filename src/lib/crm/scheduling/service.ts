import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { Role } from '@/lib/org/roles';
import { maySeeContact, CrmError, canSeeAll, logInteraction, phoneMatches, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { computeSlots, type Slot } from './slots';
import { wallOf, dateKey, parseDateKey } from './time';
import { externalBusyForStaff, externalConflict } from './gcal';

/** Statuses that hold a time on a calendar. A `requested` appointment is a wish with no time, and incomplete attempts never hold one. */
export const OCCUPYING = ['pending_confirmation', 'confirmed'] as const;
export const STATUSES = ['requested', 'pending_confirmation', 'confirmed', 'cancelled', 'completed', 'no_show'] as const;
type Db = Prisma.TransactionClient | typeof prisma;

/** Who is booking. `byStaff` = a signed-in team member (may book inside the notice window, and the booking is confirmed at once); otherwise a customer-facing channel, which follows the organization's confirmation policy. */
export interface BookCtx { orgId: string; userId: string | null; role: Role | null; source: 'manual' | 'ai_receptionist' | 'website' | 'api'; byStaff: boolean }

export const DEFAULT_SETTINGS = { timezone: 'Africa/Lagos', minNoticeMinutes: 120, maxAdvanceDays: 60, slotStepMinutes: 30, confirmationPolicy: 'staff', cancelNoticeHours: 24, reminderHoursBefore: 24, gcalSync: false, gcalInvite: false } as const;
export type Settings = { timezone: string; minNoticeMinutes: number; maxAdvanceDays: number; slotStepMinutes: number; confirmationPolicy: string; cancelNoticeHours: number; reminderHoursBefore: number; gcalSync: boolean; gcalInvite: boolean };

export async function getSettings(orgId: string, db: Db = prisma): Promise<Settings> {
  const s = await db.crmSchedulingSettings.findUnique({ where: { orgId } });
  return s ? { timezone: s.timezone, minNoticeMinutes: s.minNoticeMinutes, maxAdvanceDays: s.maxAdvanceDays, slotStepMinutes: s.slotStepMinutes, confirmationPolicy: s.confirmationPolicy, cancelNoticeHours: s.cancelNoticeHours, reminderHoursBefore: s.reminderHoursBefore, gcalSync: s.gcalSync, gcalInvite: s.gcalInvite } : { ...DEFAULT_SETTINGS };
}

export interface SlotQuery { serviceId: string; staffId?: string; locationId?: string; from?: string; days?: number; ignoreAppointmentId?: string; ignoreNotice?: boolean; now?: Date; skipExternal?: boolean }

/** The free slots for a service, computed from rules, time off and the appointments already held. Everything the AI offers comes from here. */
export async function findSlots(orgId: string, q: SlotQuery, db: Db = prisma): Promise<{ slots: Slot[]; settings: Settings; service: { id: string; name: string; durationMin: number } | null; calendarWarning?: string }> {
  const settings = await getSettings(orgId, db);
  const service = await db.crmService.findFirst({ where: { id: q.serviceId, orgId, active: true } });
  if (!service) return { slots: [], settings, service: null };
  const now = q.now ?? new Date();
  const staff = await db.crmStaff.findMany({ where: { orgId, active: true, services: { some: { serviceId: service.id } }, ...(q.staffId ? { id: q.staffId } : {}), ...(q.locationId ? { locationId: q.locationId } : {}) }, include: { rules: true } });
  const w = wallOf(now, settings.timezone);
  const start = parseDateKey(q.from) ?? { y: w.y, m: w.m, d: w.d };
  const days = Math.min(31, Math.max(1, Math.floor(q.days ?? 7)));
  if (!staff.length) return { slots: [], settings, service: { id: service.id, name: service.name, durationMin: service.durationMin } };
  const rangeStart = new Date(Date.UTC(start.y, start.m - 1, start.d) - 86_400_000), rangeEnd = new Date(Date.UTC(start.y, start.m - 1, start.d + days + 1));
  const [blocked, busy] = await Promise.all([
    db.crmBlockedTime.findMany({ where: { orgId, endsAt: { gt: rangeStart }, startsAt: { lt: rangeEnd } } }),
    db.crmAppointment.findMany({ where: { orgId, status: { in: [...OCCUPYING] }, staffId: { in: staff.map((s) => s.id) }, blockEnd: { gt: rangeStart }, blockStart: { lt: rangeEnd }, ...(q.ignoreAppointmentId ? { id: { not: q.ignoreAppointmentId } } : {}) }, select: { staffId: true, blockStart: true, blockEnd: true } }),
  ]);
  // Events on the organization's Google calendars count as busy time (never inside the booking transaction: that re-check is done before it, see assertGoogleFree).
  const ext = q.skipExternal || !settings.gcalSync ? { busy: [], warning: undefined } : await externalBusyForStaff(orgId, staff, rangeStart, rangeEnd, settings.timezone);
  const slots = computeSlots({
    now, tz: settings.timezone, minNoticeMinutes: q.ignoreNotice ? 0 : settings.minNoticeMinutes, maxAdvanceDays: settings.maxAdvanceDays, stepMinutes: settings.slotStepMinutes,
    service: { durationMin: service.durationMin, bufferBeforeMin: service.bufferBeforeMin, bufferAfterMin: service.bufferAfterMin },
    staff: staff.map((s) => ({ id: s.id, name: s.name, rules: s.rules })),
    blocked: blocked.map((b) => ({ staffId: b.staffId, start: b.startsAt, end: b.endsAt })),
    busy: [...busy.filter((b) => b.blockStart && b.blockEnd).map((b) => ({ staffId: b.staffId, start: b.blockStart!, end: b.blockEnd! })), ...ext.busy],
    fromY: start.y, fromM: start.m, fromD: start.d, days,
  });
  return { slots, settings, service: { id: service.id, name: service.name, durationMin: service.durationMin }, calendarWarning: ext.warning };
}

const slotKey = (staffId: string, start: Date) => `${staffId}|${start.getTime()}`;
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
const lockStaff = (tx: Prisma.TransactionClient, orgId: string, staffId: string) => tx.$queryRaw<{ id: string }[]>`SELECT id FROM CrmStaff WHERE id = ${staffId} AND orgId = ${orgId} FOR UPDATE`;

/** Is `start` (to the minute) a genuinely free slot for this staff member and service right now? Runs inside the booking transaction, after the staff row is locked. */
async function revalidate(tx: Prisma.TransactionClient, orgId: string, serviceId: string, staffId: string, start: Date, o: { ignoreNotice: boolean; ignoreAppointmentId?: string }) {
  const settings = await getSettings(orgId, tx);
  const w = wallOf(start, settings.timezone);
  const { slots } = await findSlots(orgId, { serviceId, staffId, from: dateKey(w.y, w.m, w.d), days: 1, ignoreNotice: o.ignoreNotice, ignoreAppointmentId: o.ignoreAppointmentId, skipExternal: true }, tx);
  return slots.some((s) => s.staffId === staffId && s.start.getTime() === start.getTime());
}

/** Google check, done before the transaction opens (a network call must not hold the staff lock). Fresh read; if Google cannot be read the booking proceeds. */
async function assertGoogleFree(orgId: string, staffId: string, serviceId: string, start: Date) {
  const settings = await getSettings(orgId); if (!settings.gcalSync) return;
  const svc = await prisma.crmService.findFirst({ where: { id: serviceId, orgId }, select: { durationMin: true, bufferBeforeMin: true, bufferAfterMin: true } }); if (!svc) return;
  const from = new Date(start.getTime() - svc.bufferBeforeMin * 60_000), to = new Date(start.getTime() + (svc.durationMin + svc.bufferAfterMin) * 60_000);
  if (await externalConflict(orgId, staffId, from, to, settings.timezone)) throw new CrmError(409, 'That time is no longer available.');
}
const automate = (orgId: string, trigger: string, appt: { id: string; contactId: string; leadId?: string | null }) => void import('../automation/engine').then((m) => m.fireTrigger(orgId, trigger, { contactId: appt.contactId, leadId: appt.leadId ?? null, appointmentId: appt.id })).catch(() => null);
const pushToGoogle = (id: string) => void import('./gcal').then((m) => m.pushAppointment(id)).catch(() => null);

export interface BookInput { contactId: string; serviceId: string; staffId: string; start: string | Date; notes?: unknown; leadId?: string | null; chatId?: string | null; status?: 'pending_confirmation' | 'confirmed';
  /** A request with no time that this booking fulfils: that record gets the time, rather than a second one being made. */
  requestId?: string }

/**
 * The only way a timed appointment is created. In one transaction: lock the staff member, re-check the slot is free (rules, time off, other appointments, buffers),
 * refuse if the customer already has something at that time, then insert. A unique key on staff+start is a second line of defence. Conflicts are 409s with a clear reason.
 */
export async function book(ctx: BookCtx, input: BookInput) {
  const start = new Date(input.start);
  if (isNaN(start.getTime())) throw new CrmError(400, 'Choose a valid time.');
  if (start.getTime() <= Date.now()) throw new CrmError(409, 'That time has already passed.');
  await assertGoogleFree(ctx.orgId, input.staffId, input.serviceId, start);
  const result = await prisma.$transaction(async (tx) => {
    // The lock MUST be the first statement: InnoDB takes its read snapshot at the first plain read, and a snapshot taken before the lock would not see a booking committed by the transaction we waited for.
    if (!(await lockStaff(tx, ctx.orgId, input.staffId)).length) throw new CrmError(409, 'That person does not offer this service.');
    const contact = await tx.crmContact.findFirst({ where: { id: input.contactId, orgId: ctx.orgId, deletedAt: null }, select: { id: true, name: true } });
    if (!contact) throw new CrmError(404, 'Contact not found');
    const service = await tx.crmService.findFirst({ where: { id: input.serviceId, orgId: ctx.orgId, active: true } });
    if (!service) throw new CrmError(404, 'Service not found');
    const staff = await tx.crmStaff.findFirst({ where: { id: input.staffId, orgId: ctx.orgId, active: true, services: { some: { serviceId: service.id } } } });
    if (!staff) throw new CrmError(409, 'That person does not offer this service.');
    if (!(await revalidate(tx, ctx.orgId, service.id, staff.id, start, { ignoreNotice: ctx.byStaff }))) throw new CrmError(409, 'That time is no longer available.');
    const end = new Date(start.getTime() + service.durationMin * 60_000);
    const mine = await tx.crmAppointment.findFirst({ where: { orgId: ctx.orgId, contactId: contact.id, status: { in: [...OCCUPYING] }, startsAt: { lt: end }, endsAt: { gt: start } }, select: { id: true } });
    if (mine) throw new CrmError(409, 'This customer already has an appointment that overlaps that time.');
    const settings = await getSettings(ctx.orgId, tx);
    const status = input.status ?? (ctx.byStaff || settings.confirmationPolicy === 'auto' ? 'confirmed' : 'pending_confirmation');
    const request = input.requestId ? await tx.crmAppointment.findFirst({ where: { id: input.requestId, orgId: ctx.orgId, contactId: contact.id, status: 'requested' } }) : null;
    if (input.requestId && !request) throw new CrmError(409, 'That request has already been dealt with.');
    let appt;
    try {
      const fields = {
          orgId: ctx.orgId, contactId: contact.id, leadId: input.leadId ?? request?.leadId ?? null, serviceId: service.id, staffId: staff.id, locationId: staff.locationId, serviceName: service.name,
          startsAt: start, endsAt: end, blockStart: new Date(start.getTime() - service.bufferBeforeMin * 60_000), blockEnd: new Date(end.getTime() + service.bufferAfterMin * 60_000),
          status, source: request?.source ?? ctx.source, chatId: input.chatId ?? request?.chatId ?? null, notes: cleanText(input.notes, 1000) ?? request?.notes ?? null, slotKey: slotKey(staff.id, start), createdById: request?.createdById ?? ctx.userId,
      };
      appt = request ? await tx.crmAppointment.update({ where: { id: request.id }, data: fields }) : await tx.crmAppointment.create({ data: fields });
    } catch (e) { if (isUnique(e)) throw new CrmError(409, 'That time was just taken.'); throw e; }
    if (input.chatId) await tx.crmBookingAttempt.updateMany({ where: { orgId: ctx.orgId, chatId: input.chatId, status: 'active' }, data: { status: 'completed', appointmentId: appt.id, contactId: contact.id } });
    await logInteraction(tx, { orgId: ctx.orgId, contactId: contact.id, leadId: input.leadId, kind: 'appointment', summary: `${status === 'confirmed' ? 'Appointment booked' : 'Appointment requested, awaiting confirmation'}: ${service.name} with ${staff.name}`, actorId: ctx.userId, refType: 'appointment', refId: appt.id, at: new Date() });
    return { appt, staff, service, contact };
  }, { timeout: 15_000 });
  void import('./notify').then((m) => m.notifyBooked(result.appt.id)).catch(() => null);
  pushToGoogle(result.appt.id);
  automate(ctx.orgId, 'appointment_booked', result.appt);
  await tellTeam(ctx, result.appt, result.staff.userId, `${result.service.name} ${result.appt.status === 'confirmed' ? 'booked' : 'to confirm'}: ${result.contact.name ?? 'a customer'}`);
  return result.appt;
}

/** A booking wish that holds no time: the customer asked for an appointment but no slot has been chosen (for example no staff are set up yet). */
export async function requestAppointment(ctx: BookCtx, input: { contactId: string; serviceId?: string | null; note?: unknown; leadId?: string | null; chatId?: string | null }) {
  const contact = await prisma.crmContact.findFirst({ where: { id: input.contactId, orgId: ctx.orgId, deletedAt: null }, select: { id: true, name: true } });
  if (!contact) throw new CrmError(404, 'Contact not found');
  const service = input.serviceId ? await prisma.crmService.findFirst({ where: { id: input.serviceId, orgId: ctx.orgId } }) : null;
  const a = await prisma.crmAppointment.create({ data: { orgId: ctx.orgId, contactId: contact.id, leadId: input.leadId ?? null, serviceId: service?.id ?? null, serviceName: service?.name ?? null, status: 'requested', source: ctx.source, chatId: input.chatId ?? null, notes: cleanText(input.note, 1000), createdById: ctx.userId } });
  await logInteraction(prisma, { orgId: ctx.orgId, contactId: contact.id, leadId: input.leadId, kind: 'appointment', summary: `Appointment requested${service ? `: ${service.name}` : ''}. No time chosen yet.`, actorId: ctx.userId, refType: 'appointment', refId: a.id });
  if (!ctx.byStaff) await tellTeam(ctx, a, null, `Appointment requested: ${contact.name ?? 'a customer'}${service ? `, ${service.name}` : ''}`);
  return a;
}

/** Whoever runs that calendar is told. When the customer did it themselves and nobody runs the calendar, whoever looks after the customer, else the managers. */
async function tellTeam(ctx: BookCtx, appt: { id: string; contactId: string; leadId: string | null }, staffUserId: string | null, title: string, what = '') {
  const { notify, whoFor } = await import('../core/notify');
  let to: (string | null)[] = [staffUserId];
  if (!ctx.byStaff) {
    const [lead, contact] = await Promise.all([appt.leadId ? prisma.crmLead.findUnique({ where: { id: appt.leadId }, select: { assigneeId: true } }) : null, prisma.crmContact.findUnique({ where: { id: appt.contactId }, select: { assigneeId: true } })]);
    to = await whoFor(ctx.orgId, staffUserId, lead?.assigneeId, contact?.assigneeId);
  }
  await notify(ctx.orgId, to, { kind: 'appointment', title, href: `/crm/appointments/${appt.id}`, key: `appointment:${appt.id}${what}`, actorId: ctx.userId });
}

async function load(orgId: string, id: string, db: Db = prisma) {
  const a = await db.crmAppointment.findFirst({ where: { id, orgId } });
  if (!a) throw new CrmError(404, 'Appointment not found');
  return a;
}
/** A customer changed or cancelled it themselves: the team hears about it, once for each change. */
async function tellChange(ctx: BookCtx, a: { id: string; contactId: string; leadId: string | null; staffId: string | null; serviceName: string | null }, verb: string, what: string) {
  if (ctx.byStaff) return;
  const [staff, contact] = await Promise.all([a.staffId ? prisma.crmStaff.findUnique({ where: { id: a.staffId }, select: { userId: true } }) : null, prisma.crmContact.findUnique({ where: { id: a.contactId }, select: { name: true } })]);
  await tellTeam(ctx, a, staff?.userId ?? null, `${a.serviceName ?? 'Appointment'} ${verb} by ${contact?.name ?? 'the customer'}`, what);
}
const needWrite = (role: Role | null, byStaff: boolean) => { if (byStaff && (!role || role === 'viewer')) throw new CrmError(403, 'Your role is read-only.'); };
const note = (a: { orgId: string; contactId: string; leadId: string | null; id: string }, summary: string, actorId: string | null) => logInteraction(prisma, { orgId: a.orgId, contactId: a.contactId, leadId: a.leadId, kind: 'appointment', summary, actorId, refType: 'appointment', refId: a.id });

export async function confirm(ctx: BookCtx, id: string) {
  needWrite(ctx.role, true);
  const a = await load(ctx.orgId, id);
  if (a.status !== 'pending_confirmation') throw new CrmError(409, 'Only a pending appointment can be confirmed.');
  const u = await prisma.crmAppointment.update({ where: { id }, data: { status: 'confirmed' } });
  automate(ctx.orgId, 'appointment_confirmed', u);
  await note(a, `Appointment confirmed: ${a.serviceName ?? ''}`.trim(), ctx.userId);
  void import('./notify').then((m) => m.notifyConfirmed(id)).catch(() => null);
  pushToGoogle(id);
  return u;
}

/** Staff may always cancel. A customer-facing channel must respect the cancellation notice. */
export async function cancel(ctx: BookCtx, id: string, reason?: unknown) {
  needWrite(ctx.role, ctx.byStaff);
  const a = await load(ctx.orgId, id);
  if (!['requested', 'pending_confirmation', 'confirmed'].includes(a.status)) throw new CrmError(409, 'That appointment can no longer be cancelled.');
  if (!ctx.byStaff && a.startsAt) {
    const s = await getSettings(ctx.orgId);
    if (a.startsAt.getTime() - Date.now() < s.cancelNoticeHours * 3_600_000) throw new CrmError(403, `Appointments can only be cancelled online up to ${s.cancelNoticeHours} hours before. Please contact the team.`);
  }
  // Only if nobody dealt with it in the meantime.
  if (!(await prisma.crmAppointment.updateMany({ where: { id, orgId: ctx.orgId, status: a.status }, data: { status: 'cancelled', slotKey: null, cancelReason: cleanText(reason, 300) } })).count) throw new CrmError(409, 'That appointment has just been changed. Please look again.');
  const u = await load(ctx.orgId, id);
  await note(a, `Appointment cancelled${cleanText(reason, 120) ? `: ${cleanText(reason, 120)}` : ''}`, ctx.userId);
  void import('./notify').then((m) => m.notifyCancelled(id)).catch(() => null);
  pushToGoogle(id);
  automate(ctx.orgId, 'appointment_cancelled', u);
  await tellChange(ctx, u, 'cancelled', ':cancelled');
  return u;
}

export async function reschedule(ctx: BookCtx, id: string, input: { start: string | Date; staffId?: string }) {
  needWrite(ctx.role, ctx.byStaff);
  const start = new Date(input.start);
  if (isNaN(start.getTime()) || start.getTime() <= Date.now()) throw new CrmError(409, 'Choose a time in the future.');
  const pre = await load(ctx.orgId, id);
  if (pre.serviceId && (input.staffId ?? pre.staffId)) await assertGoogleFree(ctx.orgId, (input.staffId ?? pre.staffId)!, pre.serviceId, start);
  const out = await prisma.$transaction(async (tx) => {
    // Lock first (see book): the staff member the appointment will end up with.
    const target = input.staffId ?? pre.staffId;
    if (target && !(await lockStaff(tx, ctx.orgId, target)).length) throw new CrmError(409, 'That person does not offer this service.');
    const a = await load(ctx.orgId, id, tx);
    if (!['pending_confirmation', 'confirmed'].includes(a.status) || !a.serviceId || !a.staffId) throw new CrmError(409, 'Only a booked appointment can be rescheduled.');
    if (!ctx.byStaff && a.startsAt) { const s = await getSettings(ctx.orgId, tx); if (a.startsAt.getTime() - Date.now() < s.cancelNoticeHours * 3_600_000) throw new CrmError(403, `Appointments can only be changed online up to ${s.cancelNoticeHours} hours before. Please contact the team.`); }
    const service = await tx.crmService.findFirst({ where: { id: a.serviceId, orgId: ctx.orgId } });
    if (!service) throw new CrmError(409, 'This service no longer exists.');
    const staffId = input.staffId ?? a.staffId;
    const staff = await tx.crmStaff.findFirst({ where: { id: staffId, orgId: ctx.orgId, active: true, services: { some: { serviceId: service.id } } } });
    if (!staff) throw new CrmError(409, 'That person does not offer this service.');
    if (!(await revalidate(tx, ctx.orgId, service.id, staff.id, start, { ignoreNotice: ctx.byStaff, ignoreAppointmentId: a.id }))) throw new CrmError(409, 'That time is no longer available.');
    const end = new Date(start.getTime() + service.durationMin * 60_000);
    const clash = await tx.crmAppointment.findFirst({ where: { orgId: ctx.orgId, contactId: a.contactId, id: { not: a.id }, status: { in: [...OCCUPYING] }, startsAt: { lt: end }, endsAt: { gt: start } }, select: { id: true } });
    if (clash) throw new CrmError(409, 'This customer already has an appointment that overlaps that time.');
    // Where staff confirm bookings, a time the customer chose themselves is theirs to confirm again.
    const again = !ctx.byStaff && a.status === 'confirmed' && (await getSettings(ctx.orgId, tx)).confirmationPolicy !== 'auto';
    try {
      const u = await tx.crmAppointment.update({ where: { id: a.id }, data: { ...(again ? { status: 'pending_confirmation' } : {}), staffId: staff.id, locationId: staff.locationId, startsAt: start, endsAt: end, blockStart: new Date(start.getTime() - service.bufferBeforeMin * 60_000), blockEnd: new Date(end.getTime() + service.bufferAfterMin * 60_000), slotKey: slotKey(staff.id, start), rescheduledCount: { increment: 1 }, reminderSentAt: null } });
      return { u, from: a.startsAt };
    } catch (e) { if (isUnique(e)) throw new CrmError(409, 'That time was just taken.'); throw e; }
  }, { timeout: 15_000 });
  const zone = (await getSettings(ctx.orgId)).timezone;
  await note(out.u, `Appointment rescheduled${out.from ? ` from ${new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(out.from)}` : ''}`, ctx.userId);
  void import('./notify').then((m) => m.notifyRescheduled(id)).catch(() => null);
  pushToGoogle(id);
  await tellChange(ctx, out.u, out.u.status === 'confirmed' ? 'moved' : 'moved, to confirm,', `:moved:${out.u.rescheduledCount}`);
  return out.u;
}

export async function markOutcome(ctx: BookCtx, id: string, outcome: 'completed' | 'no_show') {
  needWrite(ctx.role, true);
  const a = await load(ctx.orgId, id);
  if (a.status !== 'confirmed') throw new CrmError(409, 'Only a confirmed appointment can be marked completed or no-show.');
  if (!a.startsAt || a.startsAt.getTime() > Date.now()) throw new CrmError(409, 'That appointment has not started yet.');
  const u = await prisma.crmAppointment.update({ where: { id }, data: { status: outcome, slotKey: null } });
  automate(ctx.orgId, outcome === 'completed' ? 'appointment_completed' : 'appointment_no_show', u);
  await note(a, outcome === 'completed' ? 'Appointment completed' : 'Customer did not attend (no-show)', ctx.userId);
  return u;
}

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ApptFilter { from?: string; to?: string; status?: string; staffId?: string; serviceId?: string; locationId?: string; q?: string; scope?: 'upcoming' | 'past'; limit?: number }

/** Appointments for the calendar and list. The calendar is shared: everyone who can use the CRM sees the organization's appointments. */
export async function listAppointments(orgId: string, f: ApptFilter) {
  const and: Prisma.CrmAppointmentWhereInput[] = [{ orgId }];
  const from = f.from ? new Date(f.from) : null, to = f.to ? new Date(f.to) : null;
  if (from && !isNaN(from.getTime())) and.push({ startsAt: { gte: from } });
  if (to && !isNaN(to.getTime())) and.push({ startsAt: { lt: to } });
  if (f.scope === 'upcoming') and.push({ startsAt: { gte: new Date() }, status: { in: [...OCCUPYING] } });
  if (f.scope === 'past') and.push({ startsAt: { lt: new Date() } });
  if (f.status && (STATUSES as readonly string[]).includes(f.status)) and.push({ status: f.status });
  if (f.staffId) and.push({ staffId: f.staffId }); if (f.serviceId) and.push({ serviceId: f.serviceId }); if (f.locationId) and.push({ locationId: f.locationId });
  if (f.q?.trim()) {
    const ids = (await prisma.crmContact.findMany({ where: { orgId, OR: [{ name: { contains: f.q.trim() } }, { email: { contains: f.q.trim() } }, ...phoneMatches(f.q.trim())] }, select: { id: true }, take: 200 })).map((c) => c.id);
    and.push({ contactId: { in: ids } });
  }
  const rows = await prisma.crmAppointment.findMany({ where: { AND: and }, orderBy: [{ startsAt: f.scope === 'past' ? 'desc' : 'asc' }, { createdAt: 'desc' }], take: Math.min(500, f.limit ?? 200) });
  const [contacts, staff] = await Promise.all([
    prisma.crmContact.findMany({ where: { orgId, id: { in: Array.from(new Set(rows.map((r) => r.contactId))) } }, select: { id: true, name: true, email: true, phone: true } }),
    prisma.crmStaff.findMany({ where: { orgId, id: { in: Array.from(new Set(rows.map((r) => r.staffId).filter((x): x is string => !!x))) } }, select: { id: true, name: true } }),
  ]);
  const cm = new Map(contacts.map((c) => [c.id, c])), sm = new Map(staff.map((s) => [s.id, s.name]));
  return rows.map((r) => ({ ...r, contact: cm.get(r.contactId) ?? null, staffName: r.staffId ? sm.get(r.staffId) ?? null : null }));
}

type Owned = { id: string; contactId: string; staffId: string | null };
/**
 * Which of these appointments this person may change. Everyone sees the shared diary. Managers and above change anything; an agent changes what is in
 * their own diary, what belongs to a customer or enquiry of theirs, and what belongs to nobody (a diary not linked to a current member, for an unassigned customer).
 */
export async function changeable(a: Actor, rows: Owned[]): Promise<Set<string>> {
  if (canSeeAll(a)) return new Set(rows.map((r) => r.id));
  if (a.role !== 'agent' || !rows.length) return new Set();
  const [staff, contacts] = await Promise.all([
    prisma.crmStaff.findMany({ where: { orgId: a.orgId, userId: { not: null }, id: { in: Array.from(new Set(rows.map((r) => r.staffId).filter((x): x is string => !!x))) } }, select: { id: true, userId: true } }),
    prisma.crmContact.findMany({ where: { orgId: a.orgId, id: { in: Array.from(new Set(rows.map((r) => r.contactId))) } }, select: { id: true, assigneeId: true, leads: { where: { assigneeId: a.userId, deletedAt: null }, select: { id: true }, take: 1 } } }),
  ]);
  const here = new Set((await prisma.membership.findMany({ where: { orgId: a.orgId, status: 'active', userId: { in: staff.map((s) => s.userId!) } }, select: { userId: true } })).map((m) => m.userId));
  const diary = new Map(staff.filter((s) => here.has(s.userId!)).map((s) => [s.id, s.userId])), customer = new Map(contacts.map((c) => [c.id, c]));
  return new Set(rows.filter((r) => {
    const by = r.staffId ? diary.get(r.staffId) : undefined, c = customer.get(r.contactId);
    return by === a.userId || c?.assigneeId === a.userId || !!c?.leads.length || (!by && !!c && !c.assigneeId);
  }).map((r) => r.id));
}
/** Stops a change to a colleague's appointment. Call it before any staff change. */
export async function assertMayChange(a: Actor, id: string) {
  const appt = await load(a.orgId, id);
  if (!(await changeable(a, [appt])).has(id)) throw new CrmError(403, "This is a colleague's appointment. Ask them or a manager to change it.");
}

/** One appointment with what surrounds it. The diary is shared; the conversation and enquiry are only linked for people who may open them. */
export async function getAppointment(a: Actor, id: string) {
  const appt = await load(a.orgId, id);
  const all = canSeeAll(a);
  const [contact, staff, location, history, conversation] = await Promise.all([
    prisma.crmContact.findFirst({ where: { id: appt.contactId, orgId: a.orgId }, select: { id: true, name: true, email: true, phone: true, assigneeId: true } }),
    appt.staffId ? prisma.crmStaff.findFirst({ where: { id: appt.staffId, orgId: a.orgId }, select: { name: true } }) : null,
    appt.locationId ? prisma.crmLocation.findFirst({ where: { id: appt.locationId, orgId: a.orgId }, select: { name: true } }) : null,
    prisma.crmInteraction.findMany({ where: { orgId: a.orgId, refType: 'appointment', refId: appt.id }, orderBy: { occurredAt: 'desc' }, take: 30, select: { id: true, kind: true, summary: true, occurredAt: true, actorId: true } }),
    appt.chatId ? prisma.crmConversation.findFirst({ where: { orgId: a.orgId, chatId: appt.chatId, ...(all ? {} : { OR: [{ assigneeId: null }, { assigneeId: a.userId }, { takeoverBy: a.userId }] }) }, select: { id: true } }) : null,
  ]);
  const mayOpen = !!contact && (await maySeeContact(a, contact.id));
  return { appointment: { ...appt, contact, staffName: staff?.name ?? null, locationName: location?.name ?? null }, history: mayOpen ? history : [], conversationId: conversation?.id ?? null, canOpenContact: mayOpen, canChange: (await changeable(a, [appt])).has(appt.id) };
}

export async function setNotes(ctx: BookCtx, id: string, notes: unknown) {
  needWrite(ctx.role, true);
  await load(ctx.orgId, id);
  return prisma.crmAppointment.update({ where: { id }, data: { notes: cleanText(notes, 1000) } });
}

/** Meetings booked from campaign replies live with the campaign, not in the diary. Shown alongside it so a day is not read as free; they do not block slots. */
export async function campaignMeetings(a: Actor, from?: string, to?: string) {
  const f = from ? new Date(from) : null, t = to ? new Date(to) : null;
  if (!f || !t || isNaN(f.getTime()) || isNaN(t.getTime())) return [];
  const org = await prisma.organization.findUnique({ where: { id: a.orgId }, select: { legacyOwnerUserId: true } });
  const owner = org?.legacyOwnerUserId;
  const rows = await prisma.outreachLead.findMany({
    where: { demoAt: { gte: f, lt: t }, campaign: { OR: [{ orgId: a.orgId }, ...(owner ? [{ orgId: null, userId: owner }] : [])] }, ...(canSeeAll(a) ? {} : { userId: a.userId }) },
    orderBy: { demoAt: 'asc' }, take: 200, select: { id: true, campaignId: true, email: true, name: true, business: true, demoAt: true },
  });
  return rows.map((r) => ({ id: r.id, campaignId: r.campaignId, who: r.business || r.name || r.email, startsAt: r.demoAt!.toISOString() }));
}

/** What the receptionist needs before it offers anything: this customer's upcoming appointments and recent history. */
export async function contactAppointments(orgId: string, contactId: string) {
  const rows = await prisma.crmAppointment.findMany({ where: { orgId, contactId, status: { not: 'cancelled' } }, orderBy: { startsAt: 'desc' }, take: 20 });
  const now = Date.now();
  return { upcoming: rows.filter((r) => r.startsAt && r.startsAt.getTime() >= now && (OCCUPYING as readonly string[]).includes(r.status)).reverse(), past: rows.filter((r) => !r.startsAt || r.startsAt.getTime() < now) };
}

export async function appointmentCounts(orgId: string) {
  const g = await prisma.crmAppointment.groupBy({ by: ['status'], where: { orgId }, _count: { _all: true } });
  const by = Object.fromEntries(g.map((x) => [x.status, x._count._all]));
  const upcomingConfirmed = await prisma.crmAppointment.count({ where: { orgId, status: 'confirmed', startsAt: { gte: new Date() } } });
  return { byStatus: by, upcomingConfirmed, awaitingConfirmation: by.pending_confirmation ?? 0, requested: by.requested ?? 0 };
}

// ── Incomplete booking attempts ──────────────────────────────────────────────────────────────────────────────────────

/** Note that someone started booking (for example the receptionist offered times). It holds nothing, and is marked abandoned if no appointment follows. */
export async function noteAttempt(orgId: string, chatId: string, d: { contactId?: string | null; serviceId?: string | null; detail?: string | null }, ttlMinutes = 60) {
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
  const cur = await prisma.crmBookingAttempt.findUnique({ where: { orgId_chatId: { orgId, chatId } }, select: { status: true } });
  if (cur?.status === 'completed') return; // they booked; later chatter is not a new unfinished attempt
  await prisma.crmBookingAttempt.upsert({ where: { orgId_chatId: { orgId, chatId } }, create: { orgId, chatId, contactId: d.contactId ?? null, serviceId: d.serviceId ?? null, detail: cleanText(d.detail, 300), expiresAt }, update: { ...(d.contactId ? { contactId: d.contactId } : {}), ...(d.serviceId ? { serviceId: d.serviceId } : {}), ...(d.detail ? { detail: cleanText(d.detail, 300) } : {}), expiresAt, status: 'active' } }).catch(() => null);
}
export const sweepAttempts = async (now = new Date()) => (await prisma.crmBookingAttempt.updateMany({ where: { status: 'active', expiresAt: { lt: now } }, data: { status: 'abandoned' } })).count;
