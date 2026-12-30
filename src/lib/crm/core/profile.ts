import { relatedOpportunities } from './pipeline';
import { contactChoices } from '../automation/service';
import { prisma } from '@/lib/prisma';
import { answersIn, suggestFit } from './qualification';
import { suggestionsFor } from './suggestions';
import { type Actor, canSeeAll, contactTimeline } from './service';

/** Everything about one customer on one screen. contactTimeline does the access check; what follows is only read once it has passed. */
export async function contactProfile(a: Actor, contactId: string) {
  const base = await contactTimeline(a, contactId);
  const where = { orgId: a.orgId, contactId };
  const conv = canSeeAll(a) ? {} : { OR: [{ assigneeId: null }, { assigneeId: a.userId }, { takeoverBy: a.userId }] };
  const [appointments, conversations, tasks, emails, followUps, opportunities, suggestions, fit, choices] = await Promise.all([
    prisma.crmAppointment.findMany({ where, orderBy: [{ startsAt: 'desc' }], take: 50, select: { id: true, serviceName: true, startsAt: true, status: true } }),
    prisma.crmConversation.findMany({ where: { AND: [where, conv] }, orderBy: { lastMessageAt: 'desc' }, take: 50, select: { id: true, channel: true, agentName: true, status: true, lastMessageAt: true, handoffAt: true } }),
    prisma.crmContactTask.findMany({ where, orderBy: [{ doneAt: 'asc' }, { dueAt: 'asc' }], take: 100 }),
    prisma.crmAutomationSend.findMany({ where: { ...where, toEmail: { not: '' } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, subject: true, status: true, sentAt: true, createdAt: true } }),
    prisma.crmAutomationRun.findMany({ where, orderBy: { enrolledAt: 'desc' }, take: 50, select: { id: true, status: true, stopReason: true, enrolledAt: true, nextAt: true, automation: { select: { name: true, kind: true } } } }),
    relatedOpportunities(a, { contactId }),
    suggestionsFor(a, contactId),
    suggestFit(a.orgId, base.contact.leads),
    contactChoices(a.orgId, contactId),
  ]);
  const contact = { ...base.contact, leads: base.contact.leads.map((l) => ({ ...l, answers: answersIn(l.answers), fit: fit[l.id] ?? null })) };
  return { ...base, contact, choices, suggestions, appointments, conversations, tasks, emails, followUps, opportunities };
}
