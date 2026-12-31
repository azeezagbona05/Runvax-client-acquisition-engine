import { z } from 'zod';
import { listServices, listStaff } from '@/lib/crm/scheduling/config';
import { canSend, when } from '@/lib/crm/scheduling/notify';
import { assertMayChange, book, type BookCtx, campaignMeetings, cancel, changeable, confirm, findSlots, getAppointment, getSettings, listAppointments, markOutcome, reschedule, setNotes, STATUSES } from '@/lib/crm/scheduling/service';
import { addDays, parseDateKey, wallToInstant } from '@/lib/crm/scheduling/time';
import { getAppUrl } from '@/lib/url';
import { ToolError } from '../errors';
import { defineTool, type ToolContext, type ToolDef } from '../registry';
import { NOTICE } from './crm';

/**
 * Appointments through the diary's own booking rules: free times, clashes, time off and who may change whose. Booking, confirming, moving
 * and cancelling make RUNVAX email the customer, through the same recipient checks as the screens, so each tool says so.
 */
const nul = <T extends z.ZodType>(t: T) => t.nullable();
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const id = z.string().min(1).max(40);
const appointmentId = id.describe('appointment_id from list_appointments.');
const start = z.iso.datetime({ offset: true }).describe('Exactly a start value from find_appointment_times.');
const day = z.iso.date();
/** Midnight at the start of a day, in the organization's time zone. */
function dayStart(v: string, tz: string, plus = 0): Date {
  const k = parseDateKey(v); if (!k) throw new ToolError('invalid_input', `${v} is not a date.`);
  const d = addDays(k.y, k.m, k.d, plus); return wallToInstant(d.y, d.m, d.d, 0, tz);
}
const shape = { appointment_id: z.string(), status: z.enum(STATUSES).describe('requested: the customer asked but no time is set.'), service: nul(z.string()), service_id: nul(z.string()), staff_id: nul(z.string()), staff: nul(z.string()), customer_id: z.string(), customer: nul(z.string()), starts_at: nul(z.string()), ends_at: nul(z.string()), local_time: nul(z.string()).describe('In the organization’s time zone. Use this when talking to the person.'), notes: nul(z.string()), can_change: z.boolean(), open_in_runvax: z.string() };
const appointment = z.object(shape);
type Row = { id: string; status: string; serviceName: string | null; serviceId: string | null; staffId: string | null; staffName: string | null; contactId: string; contact: { name: string | null; email: string | null; phone: string | null } | null; startsAt: Date | null; endsAt: Date | null; notes: string | null };
const show = (r: Row, tz: string, canChange: boolean) => ({ appointment_id: r.id, status: r.status, service: r.serviceName, service_id: r.serviceId, staff_id: r.staffId, staff: r.staffName, customer_id: r.contactId, customer: r.contact && (r.contact.name || r.contact.email || r.contact.phone), starts_at: iso(r.startsAt), ends_at: iso(r.endsAt), local_time: r.startsAt && when(r.startsAt, tz), notes: r.notes, can_change: canChange, open_in_runvax: `${getAppUrl()}/crm/appointments/${r.id}` });

const bookAs = ({ actor }: ToolContext): BookCtx => ({ orgId: actor.orgId, userId: actor.userId, role: actor.role, source: 'manual', byStaff: true });
/** The appointment as it is now. `tells`: this step has RUNVAX email the customer. */
async function result(ctx: ToolContext, appointment_id: string, tells: boolean) {
  const [{ appointment: r, canChange }, { timezone }] = await Promise.all([getAppointment(ctx.actor, appointment_id), getSettings(ctx.actor.orgId)]);
  ctx.ref('appointment', r.id); ctx.ref('customer', r.contactId);
  const customer_told = !tells || !r.startsAt ? 'RUNVAX did not email the customer about this.' : !canSend() ? 'RUNVAX email is not set up, so the customer was not told. Contact them another way.' : !r.contact?.email ? 'The customer has no email address on file, so they were not told. Contact them another way.' : 'RUNVAX is emailing the customer, unless they opted out of email. Delivery is not confirmed here.';
  return { appointment: show(r, timezone, canChange), customer_told };
}
const changed = (ctx: ToolContext, targetId: string, what: string, after: { status: string; startsAt: Date | null }) => ctx.audit({ action: 'crm.appointment.updated', targetType: 'appointment', targetId, description: `Appointment ${what}`, after: { status: after.status, startsAt: after.startsAt } });
const out = { appointment, customer_told: z.string().describe('Whether the customer hears about it. Pass this on.') };

export const appointmentTools: ToolDef[] = [
  defineTool({
    name: 'list_appointments', title: 'List appointments', scope: 'appointments:read', level: 'read', minRole: 'viewer',
    description: 'The organization’s appointments. Leave the dates out for everything still to come, earliest first; cancelled, completed and no_show look back instead. Give from and to for a period, which also lists meetings booked from campaign replies. Use status requested for customers waiting to be given a time.',
    input: { from: day.optional().describe('First day, YYYY-MM-DD, in the organization’s time zone.'), to: day.optional().describe('Last day, included.'), past: z.boolean().default(false).describe('With no dates: past appointments, latest first.'), status: z.enum(STATUSES).optional(), staff_id: id.optional(), query: z.string().max(100).optional().describe('Customer name, email or phone.'), limit: z.number().int().min(1).max(100).default(30) },
    output: { time_zone: z.string(), appointments: z.array(appointment), more: z.boolean().describe('True when there are more than were returned. Narrow the dates.'), campaign_meetings: z.array(z.object({ with: z.string(), starts_at: z.string(), local_time: z.string() })).describe('Only when the person also allowed viewing campaigns.'), notice: z.string() },
    async run(a, { actor, session }) {
      const { timezone } = await getSettings(actor.orgId), dated = !!(a.from || a.to);
      if (a.from && a.to && a.from > a.to) throw new ToolError('invalid_input', 'from is after to.');
      const from = a.from && dayStart(a.from, timezone).toISOString(), to = a.to && dayStart(a.to, timezone, 1).toISOString();
      // "Upcoming" holds booked times only, so a status that is over looks back, and a request with no time has no period.
      const over = !!a.status && ['cancelled', 'completed', 'no_show'].includes(a.status), scope = dated || a.status === 'requested' ? undefined : a.past || over ? 'past' : 'upcoming';
      const rows = await listAppointments(actor.orgId, { from, to, status: a.status, staffId: a.staff_id, q: a.query, scope, limit: a.limit + 1 }), mine = await changeable(actor, rows);
      return { time_zone: timezone, appointments: rows.slice(0, a.limit).map((r) => show(r, timezone, mine.has(r.id))), more: rows.length > a.limit, campaign_meetings: (session.scopes.includes('campaigns:read') ? await campaignMeetings(actor, from, to) : []).map((m) => ({ with: m.who, starts_at: m.startsAt, local_time: when(new Date(m.startsAt), timezone) })), notice: NOTICE };
    },
  }),
  defineTool({
    name: 'find_appointment_times', title: 'Find free appointment times', scope: 'appointments:read', level: 'read', minRole: 'viewer',
    description: 'The services that can be booked and who offers them. With service_id, also the times that are really free. Offer only these times, and use the start value unchanged when booking.',
    input: { service_id: id.optional().describe('Leave out to see the services first.'), staff_id: id.optional(), from: day.optional().describe('First day, YYYY-MM-DD. Default today.'), days: z.number().int().min(1).max(31).default(7), limit: z.number().int().min(1).max(200).default(60) },
    output: { time_zone: z.string(), services: z.array(z.object({ service_id: z.string(), name: z.string(), minutes: z.number(), staff: z.array(z.object({ staff_id: z.string(), name: z.string() })) })), times: z.array(z.object({ start: z.string(), local_time: z.string(), staff_id: z.string(), staff: z.string() })), more: z.boolean(), note: nul(z.string()) },
    async run(a, { actor }) {
      const [services, staff, settings] = await Promise.all([listServices(actor.orgId), listStaff(actor.orgId), getSettings(actor.orgId)]), tz = settings.timezone;
      const active = new Map(staff.filter((s) => s.active).map((s) => [s.id, s.name]));
      const base = { time_zone: tz, services: services.filter((s) => s.active).map((s) => ({ service_id: s.id, name: s.name, minutes: s.durationMin, staff: s.staff.filter((x) => active.has(x.staffId)).map((x) => ({ staff_id: x.staffId, name: active.get(x.staffId)! })) })) };
      if (!a.service_id) return { ...base, times: [], more: false, note: base.services.length ? null : 'No services are set up. The person adds them in RUNVAX, in the CRM under Availability.' };
      const r = await findSlots(actor.orgId, { serviceId: a.service_id, staffId: a.staff_id, from: a.from, days: a.days, ignoreNotice: actor.role !== 'viewer' });
      if (!r.service) throw new ToolError('not_found', 'That service was not found. Call find_appointment_times without service_id to see the services.');
      return { ...base, times: r.slots.slice(0, a.limit).map((s) => ({ start: s.start.toISOString(), local_time: when(s.start, tz), staff_id: s.staffId, staff: s.staffName })), more: r.slots.length > a.limit, note: r.calendarWarning ?? (r.slots.length ? null : 'Nothing is free in this period. Try later days or another person.') };
    },
  }),
  defineTool({
    name: 'create_appointment', title: 'Book an appointment', scope: 'appointments:create', level: 'create', minRole: 'agent', creates: true, openWorld: true,
    description: 'Book a customer in. RUNVAX emails them a confirmation, and an automation the team switched on may start. First use find_appointment_times and search_customers, then read back the customer, service, person and local time and get a clear yes. If the time was just taken, offer another.',
    input: { customer_id: id, service_id: id, staff_id: id, start, notes: z.string().max(1000).optional().describe('For the team. The customer does not see it.'), still_to_confirm: z.boolean().default(false).describe('Hold the time but tell the customer it is waiting for confirmation.') },
    output: out,
    async run(a, ctx) {
      const r = await book(bookAs(ctx), { contactId: a.customer_id, serviceId: a.service_id, staffId: a.staff_id, start: a.start, notes: a.notes, status: a.still_to_confirm ? 'pending_confirmation' : undefined });
      await ctx.audit({ action: 'crm.appointment.created', targetType: 'appointment', targetId: r.id });
      return result(ctx, r.id, true);
    },
  }),
  defineTool({
    name: 'update_appointment', title: 'Change an appointment', scope: 'appointments:update', level: 'update', minRole: 'agent', destructive: true, openWorld: true,
    description: 'Make one change. confirm: accept a pending booking. move: a new time, or a first time for a requested appointment. Both email the customer, so get a clear yes first. notes: replace the team’s notes. completed and no_show: record what happened after the start time; an automation may follow up with the customer. Use cancel_appointment to cancel.',
    input: { appointment_id: appointmentId, change: z.enum(['confirm', 'move', 'notes', 'completed', 'no_show']), start: start.optional(), staff_id: id.optional().describe('move: only when another person takes it, or for a requested appointment.'), service_id: id.optional().describe('move: only for a requested appointment with no service.'), notes: z.string().max(1000).optional() },
    output: out,
    async run(a, ctx) {
      const { actor } = ctx, by = bookAs(ctx), aid = a.appointment_id; ctx.ref('appointment', aid);
      await assertMayChange(actor, aid);
      if (a.change === 'notes') {
        if (a.notes === undefined) throw new ToolError('invalid_input', 'Send the notes to save.');
        await changed(ctx, aid, 'notes', await setNotes(by, aid, a.notes)); return result(ctx, aid, false);
      }
      if (a.change === 'move') {
        if (!a.start) throw new ToolError('invalid_input', 'Send start, from find_appointment_times.');
        const { appointment: cur } = await getAppointment(actor, aid);
        if (cur.status === 'requested') {
          const serviceId = a.service_id ?? cur.serviceId; if (!serviceId || !a.staff_id) throw new ToolError('invalid_input', `This appointment has no time yet. Also send staff_id${serviceId ? '' : ' and service_id'}, from find_appointment_times.`);
          await changed(ctx, aid, 'schedule', await book(by, { contactId: cur.contactId, serviceId, staffId: a.staff_id, start: a.start, requestId: aid }));
        } else await changed(ctx, aid, 'reschedule', await reschedule(by, aid, { start: a.start, staffId: a.staff_id }));
        return result(ctx, aid, true);
      }
      await changed(ctx, aid, a.change.replace('_', ' '), a.change === 'confirm' ? await confirm(by, aid) : await markOutcome(by, aid, a.change));
      return result(ctx, aid, a.change === 'confirm');
    },
  }),
  defineTool({
    name: 'cancel_appointment', title: 'Cancel an appointment', scope: 'appointments:update', level: 'update', minRole: 'agent', destructive: true, openWorld: true,
    description: 'Cancel an appointment and free the time. RUNVAX emails the customer that it is cancelled, and it can’t be undone, only booked again. Read back the customer and local time and get a clear yes first. A colleague’s appointment needs them or a manager.',
    input: { appointment_id: appointmentId, reason: z.string().max(300).optional().describe('For the team’s records. Not sent to the customer.') },
    output: out,
    async run(a, ctx) {
      ctx.ref('appointment', a.appointment_id); await assertMayChange(ctx.actor, a.appointment_id);
      await changed(ctx, a.appointment_id, 'cancel', await cancel(bookAs(ctx), a.appointment_id, a.reason));
      return result(ctx, a.appointment_id, true);
    },
  }),
];
