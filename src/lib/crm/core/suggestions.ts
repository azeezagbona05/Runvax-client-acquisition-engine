/**
 * What to do next for one customer, worked out by fixed rules from records that exist. Every suggestion says what it is based on.
 * Nothing happens until a person accepts one (it becomes a task) or dismisses it. No AI and no scoring is involved.
 */
import { prisma } from '@/lib/prisma';
import { type Actor, canSeeAll, canWrite, CrmError, maySeeContact } from './service';
import { opportunityScope } from './pipeline';
import { createTask } from './tasks';
import { OPEN_LEAD_STATUSES } from './normalize';
import { getSettings } from '../scheduling/service';

export interface Suggestion { key: string; title: string; /** The record it comes from, in words. */ reason: string; href: string; leadId?: string; opportunityId?: string }
const DAY = 86_400_000, SHOW = 3;

async function work(a: Actor, contactId: string, now: Date): Promise<Suggestion[]> {
  const where = { orgId: a.orgId, contactId };
  const conv = canSeeAll(a) ? {} : { OR: [{ assigneeId: null }, { assigneeId: a.userId }, { takeoverBy: a.userId }] };
  const [tz, chats, appts, leads, deals, reply] = await Promise.all([
    getSettings(a.orgId).then((s) => s.timezone),
    prisma.crmConversation.findMany({ where: { AND: [where, conv, { status: 'open' }] }, orderBy: { lastMessageAt: 'desc' }, take: 5 }),
    prisma.crmAppointment.findMany({ where, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.crmLead.findMany({ where: { ...where, deletedAt: null, status: { in: [...OPEN_LEAD_STATUSES] } }, orderBy: { createdAt: 'desc' }, take: 5 }),
    prisma.crmOpportunity.findMany({ where: { AND: [opportunityScope(a), { contactId }] }, orderBy: { createdAt: 'desc' }, take: 20, include: { stage: { select: { name: true } } } }),
    prisma.crmInteraction.findFirst({ where: { ...where, kind: 'reply', actorId: null }, orderBy: { occurredAt: 'desc' } }),
  ]);
  const on = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(d);
  const at = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
  const out: Suggestion[] = [];
  const profile = `/crm/contacts/${contactId}`;

  for (const c of chats) {
    if (c.handoffAt && !c.takeoverBy) out.push({ key: `handoff:${c.id}:${c.handoffAt.getTime()}`, title: 'Reply in the chat', reason: `They asked for a person on ${at(c.handoffAt)} and nobody has picked it up.`, href: `/crm/conversations/${c.id}` });
    else if (c.takeoverBy && c.lastVisitorAt && (!c.lastStaffAt || c.lastVisitorAt > c.lastStaffAt)) out.push({ key: `waiting:${c.id}:${c.lastVisitorAt.getTime()}`, title: 'Answer their last message', reason: `They wrote on ${at(c.lastVisitorAt)}, after your team's last reply.`, href: `/crm/conversations/${c.id}` });
  }
  if (reply && !(await prisma.crmInteraction.findFirst({ where: { ...where, actorId: { not: null }, kind: { in: ['email', 'call', 'note', 'chat'] }, occurredAt: { gt: reply.occurredAt } }, select: { id: true } }))) {
    out.push({ key: `reply:${reply.id}`, title: 'Answer their email', reason: `They replied by email on ${at(reply.occurredAt)}. No answer is recorded since.`, href: profile });
  }
  const request = appts.find((x) => ['requested', 'pending_confirmation'].includes(x.status) && (!x.startsAt || x.startsAt > now));
  if (request) out.push({ key: `confirm:${request.id}:${request.status}`, title: request.startsAt ? 'Confirm their appointment' : 'Offer them a time', reason: request.startsAt ? `${request.serviceName ?? 'An appointment'} on ${at(request.startsAt)} is waiting to be confirmed.` : `They asked for ${request.serviceName ?? 'an appointment'} on ${on(request.createdAt)} and no time is set.`, href: `/crm/appointments/${request.id}` });
  const coming = appts.some((x) => ['confirmed', 'pending_confirmation'].includes(x.status) && x.startsAt && x.startsAt > now);
  const past = appts.filter((x) => x.startsAt && x.startsAt < now).sort((x, y) => +y.startsAt! - +x.startsAt!)[0];
  if (past?.status === 'no_show' && !coming) out.push({ key: `noshow:${past.id}`, title: 'Offer a new time', reason: `They missed ${past.serviceName ?? 'their appointment'} on ${on(past.startsAt!)} and have nothing booked.`, href: `/crm/appointments?contact=${contactId}` });
  if (past?.status === 'completed' && +now - +past.startsAt! < 14 * DAY && leads.length && !coming) out.push({ key: `after:${past.id}`, title: 'Agree the next step after their visit', reason: `${past.serviceName ?? 'Their appointment'} was completed on ${on(past.startsAt!)} and the enquiry is still open.`, href: profile, leadId: leads[0].id });

  for (const d of deals.filter((x) => x.status === 'open')) {
    if (d.expectedCloseAt && d.expectedCloseAt < now) out.push({ key: `late:${d.id}:${d.expectedCloseAt.getTime()}`, title: `Update or close "${d.title}"`.slice(0, 200), reason: `It was expected to close on ${on(d.expectedCloseAt)} and is still at ${d.stage.name}.`, href: `/crm/pipeline/${d.id}`, opportunityId: d.id });
    else if (+now - +d.updatedAt > 14 * DAY) out.push({ key: `still:${d.id}:${d.updatedAt.getTime()}`, title: `Follow up on "${d.title}"`.slice(0, 200), reason: `Nothing on it has changed since ${on(d.updatedAt)}.`, href: `/crm/pipeline/${d.id}`, opportunityId: d.id });
  }
  for (const l of leads) {
    if (l.status === 'qualified' && !deals.some((d) => d.leadId === l.id || d.status === 'open')) out.push({ key: `deal:${l.id}`, title: 'Add an opportunity', reason: `The enquiry${l.service ? ` about ${l.service}` : ''} is qualified and has no opportunity yet.`, href: profile, leadId: l.id });
    if (l.status === 'new' && +now - +l.createdAt > DAY && !(await prisma.crmInteraction.findFirst({ where: { ...where, actorId: { not: null }, occurredAt: { gt: l.createdAt } }, select: { id: true } }))) out.push({ key: `first:${l.id}`, title: 'Make first contact', reason: `They enquired${l.service ? ` about ${l.service}` : ''} on ${on(l.createdAt)} and nobody on the team has been in touch.`, href: profile, leadId: l.id });
  }
  return out;
}

export async function suggestionsFor(a: Actor, contactId: string, now = new Date()): Promise<Suggestion[]> {
  const all = await work(a, contactId, now);
  if (!all.length) return [];
  const decided = new Set((await prisma.crmSuggestionDecision.findMany({ where: { orgId: a.orgId, suggestionKey: { in: all.map((s) => s.key) } }, select: { suggestionKey: true } })).map((d) => d.suggestionKey));
  return all.filter((s) => !decided.has(s.key)).slice(0, SHOW);
}

/** Accept: it becomes a task for whoever is chosen (yourself by default). Dismiss: it is not shown again unless something new happens. */
export async function decideSuggestion(a: Actor, contactId: string, p: { key?: unknown; decision?: unknown; assigneeId?: unknown; dueAt?: unknown }) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const contact = await prisma.crmContact.findFirst({ where: { id: contactId, orgId: a.orgId, deletedAt: null }, select: { id: true } });
  if (!contact || !(await maySeeContact(a, contactId))) throw new CrmError(404, 'Contact not found');
  if (p.decision !== 'accept' && p.decision !== 'dismiss') throw new CrmError(400, 'Accept or dismiss it.');
  // Worked out again here, so only something the records still support can be acted on.
  const s = (await suggestionsFor(a, contactId)).find((x) => x.key === p.key);
  if (!s) throw new CrmError(409, 'That suggestion no longer applies.');
  let row: { id: string };
  try { row = await prisma.crmSuggestionDecision.create({ data: { orgId: a.orgId, contactId, suggestionKey: s.key, decision: p.decision === 'accept' ? 'accepted' : 'dismissed', userId: a.userId } }); }
  catch (e) { if ((e as { code?: string }).code === 'P2002') throw new CrmError(409, 'Someone has already dealt with that suggestion.'); throw e; }
  if (p.decision === 'dismiss') return { taskId: null };
  try {
    const task = await createTask(a, { contactId, title: s.title, description: s.reason, source: 'suggestion', leadId: s.leadId, opportunityId: s.opportunityId, assigneeId: p.assigneeId || a.userId, dueAt: p.dueAt || new Date(Date.now() + DAY).toISOString() });
    await prisma.crmSuggestionDecision.update({ where: { id: row.id }, data: { taskId: task.id } });
    return { taskId: task.id };
  } catch (e) { await prisma.crmSuggestionDecision.delete({ where: { id: row.id } }); throw e; }
}
