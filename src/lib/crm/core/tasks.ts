import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { mayAssignTo, visibleContacts, type Actor, canSeeAll, canWrite, CrmError, logInteraction } from './service';
import { cleanText, isPriority } from './normalize';
import { todayBounds } from './today';
import { notifyAssigned } from './notify';
import { asRule, nextDue, type RepeatRule } from './repeat';
import { wallOf } from '../scheduling/time';
import { listRuns } from '../automation/service';
import { OPEN_LEAD_STATUSES } from './normalize';
export { todayBounds };

export const TASK_SOURCES = ['manual', 'profile', 'conversation', 'suggestion', 'campaign'] as const;
export type TaskView = 'due' | 'upcoming' | 'overdue' | 'done';
const contactVis = visibleContacts;
const scope = (a: Actor): Prisma.CrmContactTaskWhereInput => ({ orgId: a.orgId, contact: { deletedAt: null, ...contactVis(a) } });

export function viewWhere(view: TaskView, start: Date, end: Date): Prisma.CrmContactTaskWhereInput {
  if (view === 'done') return { doneAt: { not: null } };
  if (view === 'overdue') return { doneAt: null, dueAt: { lt: start } };
  if (view === 'due') return { doneAt: null, dueAt: { gte: start, lt: end } };
  return { doneAt: null, OR: [{ dueAt: { gte: end } }, { dueAt: null }] };
}

const withContact = { contact: { select: { id: true, name: true, email: true, phone: true } } } as const;

export async function listTasks(a: Actor, f: { view?: string; assignee?: string; contactId?: string; priority?: string; q?: string }) {
  const view: TaskView = (['due', 'upcoming', 'overdue', 'done'] as const).find((v) => v === f.view) ?? 'due';
  const { start, end } = await todayBounds(a.orgId);
  const who: Prisma.CrmContactTaskWhereInput = f.assignee === 'me' ? { assigneeId: a.userId } : f.assignee === 'none' ? { assigneeId: null } : f.assignee ? { assigneeId: f.assignee } : {};
  const q = f.q?.trim();
  const base: Prisma.CrmContactTaskWhereInput = { AND: [scope(a), who, ...(f.contactId ? [{ contactId: f.contactId }] : []), ...(isPriority(f.priority) ? [{ priority: f.priority as string }] : []),
    ...(q ? [{ OR: [{ title: { contains: q } }, { description: { contains: q } }, { contact: { OR: [{ name: { contains: q } }, { email: { contains: q } }] } }] }] : [])] };
  const at = (v: TaskView): Prisma.CrmContactTaskWhereInput => ({ AND: [base, viewWhere(v, start, end)] });
  const [tasks, due, upcoming, overdue, done] = await Promise.all([
    prisma.crmContactTask.findMany({ where: at(view), include: withContact, orderBy: view === 'done' ? { doneAt: 'desc' } : [{ dueAt: 'asc' }, { createdAt: 'asc' }], take: 200 }),
    ...(['due', 'upcoming', 'overdue', 'done'] as const).map((v) => prisma.crmContactTask.count({ where: at(v) })),
  ] as const);
  return { view, tasks, counts: { due, upcoming, overdue, done } };
}

async function member(orgId: string, userId: string) {
  return prisma.membership.findFirst({ where: { orgId, userId, status: 'active' }, select: { id: true } });
}
async function assignee(a: Actor, value: unknown): Promise<string | null> {
  if (!value) return null;
  const id = String(value);
  if (!mayAssignTo(a, id)) throw new CrmError(403, 'You can only assign to yourself.');
  if (!(await member(a.orgId, id))) throw new CrmError(400, 'That person is not in this organization.');
  return id;
}
function due(value: unknown): Date | null {
  if (!value) return null;
  const d = new Date(String(value));
  if (isNaN(d.getTime())) throw new CrmError(400, 'That date does not look right.');
  return d;
}

/** A repeating task needs a date to count from. For "every month" the day it was first due is kept with the rule. */
async function repeat(orgId: string, value: unknown, dueAt: Date | null): Promise<RepeatRule | null> {
  if (!value) return null;
  const r = asRule(value);
  if (!r) throw new CrmError(400, 'Choose how often it repeats.');
  if (!dueAt) throw new CrmError(400, 'Choose a due date first, so it is clear when it repeats from.');
  return r.unit === 'month' ? { ...r, day: wallOf(dueAt, (await todayBounds(orgId)).tz).d } : r;
}
const jsonRule = (r: RepeatRule | null) => (r ? (r as unknown as Prisma.InputJsonObject) : Prisma.DbNull);

/** Finishing a repeating task adds the next one. The unique link to this one means it appears once, however often the box is ticked. */
async function addNext(a: Actor, t: Prisma.CrmContactTaskGetPayload<object>) {
  const rule = asRule(t.repeatRule);
  if (!rule || !t.dueAt) return;
  const dueAt = nextDue(rule, t.dueAt, new Date(), (await todayBounds(a.orgId)).tz);
  const assigneeId = t.assigneeId && (await member(a.orgId, t.assigneeId)) ? t.assigneeId : null;
  try {
    const next = await prisma.crmContactTask.create({ data: { orgId: t.orgId, contactId: t.contactId, title: t.title, description: t.description, priority: t.priority, leadId: t.leadId, opportunityId: t.opportunityId, source: t.source, dueAt, assigneeId, createdById: t.createdById, repeatRule: jsonRule(rule), previousId: t.id } });
    await notifyAssigned(a.orgId, next.assigneeId, a.userId, { id: `task:${next.id}`, label: next.title, href: `/crm/contacts/${next.contactId}`, at: next.createdAt });
  } catch (e) { if ((e as { code?: string }).code !== 'P2002') throw e; }
}

const longText = (v: unknown) => (typeof v === 'string' ? v.replace(/\0/g, '').replace(/\r\n/g, '\n').trim().slice(0, 4000) || null : null);
function priority(v: unknown): string {
  if (!isPriority(v)) throw new CrmError(400, 'Unknown priority');
  return v as string;
}

export async function createTask(a: Actor, p: { contactId?: unknown; title?: unknown; dueAt?: unknown; assigneeId?: unknown; description?: unknown; priority?: unknown; leadId?: unknown; source?: unknown; opportunityId?: unknown; repeat?: unknown }) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const title = cleanText(p.title, 300);
  if (!title) throw new CrmError(400, 'Say what needs doing.');
  const contact = await prisma.crmContact.findFirst({ where: { id: String(p.contactId ?? ''), orgId: a.orgId, deletedAt: null, ...contactVis(a) }, select: { id: true } });
  if (!contact) throw new CrmError(404, 'Contact not found');
  let leadId: string | null = null;
  if (p.leadId) {
    const lead = await prisma.crmLead.findFirst({ where: { id: String(p.leadId), orgId: a.orgId, contactId: contact.id, deletedAt: null }, select: { id: true } });
    if (!lead) throw new CrmError(400, 'That enquiry does not belong to this customer.');
    leadId = lead.id;
  }
  let opportunityId: string | null = null;
  if (p.opportunityId) {
    const opp = await prisma.crmOpportunity.findFirst({ where: { id: String(p.opportunityId), orgId: a.orgId, contactId: contact.id, deletedAt: null }, select: { id: true } });
    if (!opp) throw new CrmError(400, 'That opportunity does not belong to this customer.');
    opportunityId = opp.id;
  }
  const source = TASK_SOURCES.find((x) => x === p.source) ?? 'manual';
  const dueAt = due(p.dueAt);
  const task = await prisma.crmContactTask.create({ data: { orgId: a.orgId, contactId: contact.id, leadId, opportunityId, source, title, description: longText(p.description), priority: p.priority ? priority(p.priority) : 'normal', dueAt, assigneeId: await assignee(a, p.assigneeId), createdById: a.userId, repeatRule: jsonRule(await repeat(a.orgId, p.repeat, dueAt)) } });
  await logInteraction(prisma, { orgId: a.orgId, contactId: contact.id, leadId, kind: 'task', summary: `Task added: ${title}`, actorId: a.userId, refType: 'task', refId: task.id });
  await notifyAssigned(a.orgId, task.assigneeId, a.userId, { id: `task:${task.id}`, label: title, href: `/crm/contacts/${contact.id}`, at: task.createdAt });
  return task;
}

export async function updateTask(a: Actor, id: string, p: { done?: unknown; title?: unknown; dueAt?: unknown; assigneeId?: unknown; description?: unknown; notes?: unknown; priority?: unknown; repeat?: unknown }) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const task = await prisma.crmContactTask.findFirst({ where: { AND: [{ id }, scope(a)] } });
  if (!task) throw new CrmError(404, 'Task not found');
  const data: Prisma.CrmContactTaskUpdateInput = {};
  if (p.title !== undefined) { const t = cleanText(p.title, 300); if (!t) throw new CrmError(400, 'Say what needs doing.'); data.title = t; }
  if (p.dueAt !== undefined) data.dueAt = due(p.dueAt);
  if (p.description !== undefined) data.description = longText(p.description);
  if (p.notes !== undefined) data.notes = longText(p.notes);
  if (p.priority !== undefined) data.priority = priority(p.priority);
  if (p.assigneeId !== undefined) data.assigneeId = await assignee(a, p.assigneeId);
  const dueAt = p.dueAt !== undefined ? (data.dueAt as Date | null) : task.dueAt;
  if (p.repeat !== undefined) data.repeatRule = jsonRule(await repeat(a.orgId, p.repeat, dueAt));
  // Moving the date moves the day a monthly task falls on; without a date there is nothing to repeat from.
  else if (p.dueAt !== undefined && task.repeatRule) data.repeatRule = jsonRule(dueAt ? await repeat(a.orgId, task.repeatRule, dueAt) : null);
  if (p.done !== undefined) { data.doneAt = p.done ? (task.doneAt ?? new Date()) : null; data.doneById = p.done ? a.userId : null; }
  const updated = await prisma.crmContactTask.update({ where: { id }, data });
  if (p.done && !task.doneAt) await logInteraction(prisma, { orgId: a.orgId, contactId: task.contactId, kind: 'task', summary: `Task completed: ${task.title}`, actorId: a.userId, refType: 'task', refId: id });
  if (p.done && !task.doneAt) await addNext(a, updated);
  if (updated.assigneeId !== task.assigneeId && !updated.doneAt) await notifyAssigned(a.orgId, updated.assigneeId, a.userId, { id: `task:${id}`, label: updated.title, href: `/crm/contacts/${task.contactId}`, at: updated.updatedAt });
  return updated;
}

/** Whoever added a task may delete it, and so may managers. The customer's history keeps the line saying it was added. */
export async function deleteTask(a: Actor, id: string) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const task = await prisma.crmContactTask.findFirst({ where: { AND: [{ id }, scope(a)] }, select: { id: true, createdById: true } });
  if (!task) throw new CrmError(404, 'Task not found');
  if (!canSeeAll(a) && task.createdById !== a.userId) throw new CrmError(403, 'Only the person who made this task, or a manager, can delete it.');
  await prisma.crmContactTask.delete({ where: { id: task.id } });
}

/**
 * Everything that is due to happen without being a task: automated follow-up sequences still running or paused, and the
 * next step staff noted on an open enquiry.
 */
export async function scheduledFollowUps(a: Actor) {
  const [runs, leads] = await Promise.all([
    listRuns(a, { status: 'open', limit: 200 }),
    prisma.crmLead.findMany({
      where: { orgId: a.orgId, deletedAt: null, nextActionAt: { not: null }, status: { in: [...OPEN_LEAD_STATUSES] }, contact: { deletedAt: null, ...contactVis(a) } },
      orderBy: { nextActionAt: 'asc' }, take: 200, select: { id: true, nextAction: true, nextActionAt: true, assigneeId: true, contact: { select: { id: true, name: true, email: true, phone: true } } },
    }),
  ]);
  return { runs, leads };
}
