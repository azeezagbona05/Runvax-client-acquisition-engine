/** The records behind a report figure. Each case repeats the figure's own filter, with the same visibility, so the list matches the number. */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { visibleContacts, type Actor, canSeeAll, CrmError } from '../core/service';
import { opportunityScope } from '../core/pipeline';
import { getSettings } from '../scheduling/service';
import { aiLead, aiWonWhere, bookedIn } from './defs';
import { resolveRange } from './range';

export interface Record_ { id: string; title: string; detail: string; at: Date | null; href: string }
const TAKE = 500;
const who = (c: { name: string | null; email: string | null; phone: string | null } | null | undefined) => c?.name || c?.email || c?.phone || 'Unnamed';
const contactSel = { select: { name: true, email: true, phone: true } } as const;

export async function drillDown(a: Actor, metric: string, q: { preset?: unknown; from?: unknown; to?: unknown }) {
  const range = resolveRange(q, (await getSettings(a.orgId)).timezone);
  const o = a.orgId, win = { gte: range.from, lt: range.to };
  const mine = visibleContacts(a);
  const [base, key] = metric.split(':');
  const out = (title: string, rows: Record_[], total: number) => ({ title, rows, total, range: { preset: range.preset, from: range.fromKey, to: range.toKey } });

  const leads = async (title: string, extra: Prisma.CrmLeadWhereInput) => {
    const where: Prisma.CrmLeadWhereInput = { orgId: o, deletedAt: null, contact: { deletedAt: null, ...mine }, createdAt: win, ...extra };
    const [rows, total] = await Promise.all([prisma.crmLead.findMany({ where, include: { contact: contactSel }, orderBy: { createdAt: 'desc' }, take: TAKE }), prisma.crmLead.count({ where })]);
    return out(title, rows.map((l) => ({ id: l.id, title: who(l.contact), detail: [l.service, l.status].filter(Boolean).join(' · '), at: l.createdAt, href: `/crm/contacts/${l.contactId}` })), total);
  };
  const contacts = async (title: string, where: Prisma.CrmContactWhereInput, at: 'createdAt' | 'convertedAt') => {
    const [rows, total] = await Promise.all([prisma.crmContact.findMany({ where, orderBy: { [at]: 'desc' }, take: TAKE }), prisma.crmContact.count({ where })]);
    return out(title, rows.map((c) => ({ id: c.id, title: who(c), detail: c.email ?? c.phone ?? '', at: c[at], href: `/crm/contacts/${c.id}` })), total);
  };
  const appointments = async (title: string, where: Prisma.CrmAppointmentWhereInput) => {
    const [rows, total] = await Promise.all([prisma.crmAppointment.findMany({ where, orderBy: { startsAt: 'desc' }, take: TAKE }), prisma.crmAppointment.count({ where })]);
    const cs = await prisma.crmContact.findMany({ where: { orgId: o, id: { in: Array.from(new Set(rows.map((r) => r.contactId))) } }, select: { id: true, name: true, email: true, phone: true } });
    const names = new Map(cs.map((c) => [c.id, c]));
    return out(title, rows.map((r) => ({ id: r.id, title: who(names.get(r.contactId)), detail: [r.serviceName, r.status.replace(/_/g, ' ')].filter(Boolean).join(' · '), at: r.startsAt, href: `/crm/appointments/${r.id}` })), total);
  };
  const deals = async (title: string, extra: Prisma.CrmOpportunityWhereInput) => {
    const where: Prisma.CrmOpportunityWhereInput = { AND: [opportunityScope(a), extra] };
    const [rows, total] = await Promise.all([prisma.crmOpportunity.findMany({ where, include: { contact: contactSel, pipeline: { select: { currency: true } } }, orderBy: { createdAt: 'desc' }, take: TAKE }), prisma.crmOpportunity.count({ where })]);
    return out(title, rows.map((d) => ({ id: d.id, title: d.title, detail: [who(d.contact), d.value === null ? null : `${d.pipeline.currency} ${Number(d.value).toLocaleString('en')}`].filter(Boolean).join(' · '), at: d.closedAt ?? d.createdAt, href: `/crm/pipeline/${d.id}` })), total);
  };
  const tasks = async (title: string, extra: Prisma.CrmContactTaskWhereInput) => {
    const where: Prisma.CrmContactTaskWhereInput = { orgId: o, contact: { deletedAt: null, ...mine }, ...extra };
    const [rows, total] = await Promise.all([prisma.crmContactTask.findMany({ where, include: { contact: contactSel }, orderBy: { createdAt: 'desc' }, take: TAKE }), prisma.crmContactTask.count({ where })]);
    return out(title, rows.map((t) => ({ id: t.id, title: t.title, detail: who(t.contact), at: t.doneAt ?? t.createdAt, href: `/crm/contacts/${t.contactId}` })), total);
  };
  const activity = async (title: string, extra: Prisma.CrmInteractionWhereInput) => {
    const where: Prisma.CrmInteractionWhereInput = { orgId: o, contact: { deletedAt: null, ...mine }, occurredAt: win, ...extra };
    const [rows, total] = await Promise.all([prisma.crmInteraction.findMany({ where, include: { contact: contactSel }, orderBy: { occurredAt: 'desc' }, take: TAKE }), prisma.crmInteraction.count({ where })]);
    return out(title, rows.map((i) => ({ id: i.id, title: who(i.contact), detail: i.summary, at: i.occurredAt, href: `/crm/contacts/${i.contactId}` })), total);
  };

  switch (base) {
    case 'leads': return leads('New leads', {});
    case 'converted': return leads('Leads converted', { status: 'converted' });
    case 'aiLeads': return leads('Leads captured by the AI Receptionist', { AND: [aiLead(a)] });
    case 'leadSource': return leads('Leads by source', { source: key ?? '' });
    case 'leadStatus': return leads('Leads by status', { status: key ?? '' });
    case 'qualification': return leads('Leads by qualification', { qualification: key ?? '' });
    case 'contacts': return contacts('New contacts', { orgId: o, deletedAt: null, mergedIntoId: null, createdAt: win, ...mine }, 'createdAt');
    case 'newCustomers': return contacts('New customers', { orgId: o, deletedAt: null, mergedIntoId: null, convertedAt: win, ...mine }, 'convertedAt');
    case 'apptBooked': return appointments('Appointments booked', bookedIn(o, win));
    case 'aiBooked': return appointments('Appointments booked by the AI Receptionist', { ...bookedIn(o, win), source: 'ai_receptionist' });
    case 'aiWon': return deals('Sales won from leads the AI Receptionist captured', await aiWonWhere(a, win));
    case 'apptHeld': return appointments('Appointments completed', { orgId: o, startsAt: win, status: 'completed' });
    case 'apptCancelled': return appointments('Cancelled appointments', { orgId: o, startsAt: win, status: 'cancelled' });
    case 'noShow': return appointments('No-shows', { orgId: o, startsAt: win, status: 'no_show' });
    case 'dealsCreated': return deals('Opportunities added', { createdAt: win });
    case 'dealsWon': return deals('Opportunities won', { status: 'won', closedAt: win });
    case 'dealsLost': return deals('Opportunities lost', { status: 'lost', closedAt: win });
    case 'lostReason': return deals('Opportunities lost, by reason', { status: 'lost', closedAt: win, ...(key === 'No reason recorded' ? { OR: [{ lostReason: null }, { lostReason: '' }] } : { lostReason: { equals: metric.slice(metric.indexOf(':') + 1) } }) });
    case 'dealsOpen': return deals('Open opportunities', { status: 'open' });
    case 'tasksDone': return tasks('Tasks completed', { doneAt: win });
    case 'tasksCreated': return tasks('Tasks added', { createdAt: win });
    case 'activities': return activity('Customer activity', {});
    case 'activityKind': return activity('Customer activity', { kind: key ?? '' });
    default: throw new CrmError(400, 'Unknown figure.');
  }
}
