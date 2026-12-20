import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { type Actor, canSeeAll } from './service';
import { OPEN_LEAD_STATUSES } from './normalize';
import { viewWhere } from './tasks';
import { todayBounds } from './today';
import { openPipeline } from './pipeline';
import { bucketByDay, rate, resolveRange } from '../metrics/range';

/** The CRM front page: what is happening, and what to do next. Every number is a count of this organization's own rows, limited to what this person may see. */
export interface AttentionItem { id: string; title: string; detail: string; href: string }
export interface Attention { id: string; label: string; action: string; count: number; href: string; items: AttentionItem[] }

const contactVis = (a: Actor): Prisma.CrmContactWhereInput => (canSeeAll(a) ? {} : { OR: [{ assigneeId: null }, { assigneeId: a.userId }] });
const convVis = (a: Actor): Prisma.CrmConversationWhereInput => (canSeeAll(a) ? {} : { OR: [{ assigneeId: null }, { assigneeId: a.userId }, { takeoverBy: a.userId }] });
const who = (c: { name: string | null; email: string | null; phone: string | null }) => c.name || c.email || c.phone || 'Unnamed';
const person = { select: { id: true, name: true, email: true, phone: true } } as const;
const SHOW = 3;

export async function overview(a: Actor, q: { preset?: string; from?: string; to?: string }, now = new Date()) {
  const o = a.orgId, cv = contactVis(a);
  const { tz, start, end } = await todayBounds(o, now);
  const r = resolveRange(q, tz, now);
  const inRange = { gte: r.from, lt: r.to }, before = { gte: r.prevFrom, lt: r.prevTo };
  const lead = (x: Prisma.CrmLeadWhereInput): Prisma.CrmLeadWhereInput => ({ orgId: o, deletedAt: null, contact: { deletedAt: null, ...cv }, ...x });
  const contact = (x: Prisma.CrmContactWhereInput): Prisma.CrmContactWhereInput => ({ AND: [{ orgId: o, deletedAt: null }, cv, x] });
  // Appointments follow the same rule as the appointments screen: the whole organization's diary.
  const appt = (x: Prisma.CrmAppointmentWhereInput): Prisma.CrmAppointmentWhereInput => ({ orgId: o, ...x });
  const booked = (range: { gte: Date; lt: Date }) => appt({ createdAt: range, status: { notIn: ['cancelled'] } });

  const newWhere = lead({ status: 'new' });
  const followWhere = lead({ status: { in: [...OPEN_LEAD_STATUSES] }, nextActionAt: { lt: end } });
  const convWhere: Prisma.CrmConversationWhereInput = { AND: [{ orgId: o, status: 'open', handoffAt: { not: null }, takeoverBy: null }, convVis(a)] };
  const apptWhere = appt({ status: { in: ['requested', 'pending_confirmation'] }, OR: [{ startsAt: null }, { startsAt: { gte: start } }] });
  const taskWhere: Prisma.CrmContactTaskWhereInput = { AND: [{ orgId: o, contact: { deletedAt: null, ...cv } }, viewWhere('overdue', start, end)] };
  const replyWhere: Prisma.CrmInteractionWhereInput = { orgId: o, kind: 'reply', occurredAt: { gte: new Date(now.getTime() - 7 * 86_400_000) }, contact: { deletedAt: null, ...cv } };

  const [newEnq, newEnqPrev, active, appts, apptsPrev, conv, convPrev,
    contactsTotal, upcoming, tasksDue, tasksDone, leadTimes, newN, newRows, followN, followRows, waitN, waitRows, apptN, apptRows, taskN, taskRows, replyN, replyRows, activity, sources] = await Promise.all([
    prisma.crmLead.count({ where: lead({ createdAt: inRange }) }), prisma.crmLead.count({ where: lead({ createdAt: before }) }),
    prisma.crmLead.count({ where: lead({ status: { in: [...OPEN_LEAD_STATUSES] } }) }),
    prisma.crmAppointment.count({ where: booked(inRange) }), prisma.crmAppointment.count({ where: booked(before) }),
    prisma.crmContact.count({ where: contact({ convertedAt: inRange }) }), prisma.crmContact.count({ where: contact({ convertedAt: before }) }),
    prisma.crmContact.count({ where: contact({}) }),
    prisma.crmAppointment.count({ where: appt({ startsAt: { gte: now }, status: { in: ['confirmed', 'pending_confirmation'] } }) }),
    // Follow-through: of the tasks that fell due in the period (up to today), how many are done.
    prisma.crmContactTask.count({ where: { orgId: o, contact: { deletedAt: null, ...cv }, dueAt: { gte: r.from, lt: r.to < end ? r.to : end } } }),
    prisma.crmContactTask.count({ where: { orgId: o, contact: { deletedAt: null, ...cv }, dueAt: { gte: r.from, lt: r.to < end ? r.to : end }, doneAt: { not: null } } }),
    prisma.crmLead.findMany({ where: lead({ createdAt: inRange }), select: { createdAt: true, status: true }, take: 20000 }),
    prisma.crmLead.count({ where: newWhere }), prisma.crmLead.findMany({ where: newWhere, orderBy: { createdAt: 'desc' }, take: SHOW, include: { contact: person } }),
    prisma.crmLead.count({ where: followWhere }), prisma.crmLead.findMany({ where: followWhere, orderBy: { nextActionAt: 'asc' }, take: SHOW, include: { contact: person } }),
    prisma.crmConversation.count({ where: convWhere }), prisma.crmConversation.findMany({ where: convWhere, orderBy: { lastMessageAt: 'desc' }, take: SHOW }),
    prisma.crmAppointment.count({ where: apptWhere }), prisma.crmAppointment.findMany({ where: apptWhere, orderBy: { createdAt: 'asc' }, take: SHOW }),
    prisma.crmContactTask.count({ where: taskWhere }), prisma.crmContactTask.findMany({ where: taskWhere, orderBy: { dueAt: 'asc' }, take: SHOW, include: { contact: person } }),
    prisma.crmInteraction.count({ where: replyWhere }), prisma.crmInteraction.findMany({ where: replyWhere, orderBy: { occurredAt: 'desc' }, take: SHOW, include: { contact: person } }),
    prisma.crmInteraction.findMany({ where: { orgId: o, contact: { deletedAt: null, ...cv } }, orderBy: { occurredAt: 'desc' }, take: 10, include: { contact: person } }),
    prisma.crmLead.groupBy({ by: ['source'], where: lead({ createdAt: inRange }), _count: { _all: true } }),
  ]);
  const apptContacts = new Map((apptRows.length ? await prisma.crmContact.findMany({ where: { orgId: o, id: { in: apptRows.map((x) => x.contactId) } }, select: person.select }) : []).map((c) => [c.id, c]));
  const day = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(d);
  const when = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
  const profile = (id: string) => `/crm/contacts/${id}`;

  const attention: Attention[] = [
    { id: 'waiting', label: 'Visitors asking for a person', action: 'Reply', count: waitN, href: '/crm/conversations', items: waitRows.map((c) => ({ id: c.id, title: c.visitorLabel || 'Anonymous visitor', detail: `Since ${when(c.handoffAt!)}`, href: `/crm/conversations/${c.id}` })) },
    { id: 'new', label: 'New enquiries awaiting a response', action: 'Respond', count: newN, href: '/crm/leads?status=new', items: newRows.map((l) => ({ id: l.id, title: who(l.contact), detail: l.service || `Enquired ${day(l.createdAt)}`, href: profile(l.contactId) })) },
    { id: 'appointments', label: 'Appointment requests to confirm', action: 'Confirm', count: apptN, href: '/crm/appointments', items: apptRows.map((x) => ({ id: x.id, title: apptContacts.get(x.contactId) ? who(apptContacts.get(x.contactId)!) : 'Customer', detail: [x.serviceName, x.startsAt ? when(x.startsAt) : 'No time chosen yet'].filter(Boolean).join(' · '), href: '/crm/appointments' })) },
    { id: 'tasks', label: 'Overdue tasks', action: 'Do it', count: taskN, href: '/crm/tasks?view=overdue', items: taskRows.map((t) => ({ id: t.id, title: t.title, detail: `${who(t.contact)} · due ${day(t.dueAt!)}`, href: profile(t.contactId) })) },
    { id: 'follow', label: 'Leads needing follow-up', action: 'Follow up', count: followN, href: '/crm/leads?status=follow_up', items: followRows.map((l) => ({ id: l.id, title: who(l.contact), detail: l.nextAction || `Follow up due ${day(l.nextActionAt!)}`, href: profile(l.contactId) })) },
    { id: 'replies', label: 'Customers who replied this week', action: 'Read', count: replyN, href: '/crm/conversations', items: replyRows.map((i) => ({ id: i.id, title: who(i.contact), detail: i.summary.slice(0, 90), href: profile(i.contactId) })) },
  ];

  const pipeline = await openPipeline(a);

  return {
    pipeline,
    range: { preset: r.preset, from: r.fromKey, to: r.toKey }, scope: canSeeAll(a) ? 'all' as const : 'mine' as const,
    metrics: {
      enquiries: { value: newEnq, previous: newEnqPrev }, activeLeads: { value: active }, contacts: { value: contactsTotal }, upcoming: { value: upcoming },
      appointments: { value: appts, previous: apptsPrev }, converted: { value: conv, previous: convPrev },
    },
    // Null when there is nothing to divide by: "no data" is not 0%.
    performance: {
      leadsPerDay: bucketByDay(leadTimes.map((l) => l.createdAt), r),
      leadConversion: rate(leadTimes.filter((l) => l.status === 'converted').length, leadTimes.length),
      tasksDone: { done: tasksDone, due: tasksDue },
    },
    attention: attention.filter((x) => x.count > 0),
    activity: activity.map((i) => ({ id: i.id, kind: i.kind, summary: i.summary, at: i.occurredAt, contactId: i.contactId, contact: who(i.contact) })),
    sources: sources.map((s) => ({ key: s.source, count: s._count._all })).sort((x, y) => y.count - x.count),
  };
}
