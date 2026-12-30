import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { visibleContacts, type Actor, canSeeAll, canWrite, CrmError, logInteraction } from './service';
import { cleanText, isPriority } from './normalize';
import { todayBounds } from './today';
import { notifyAssigned } from './notify';
import { listRuns } from '../automation/service';
import { OPEN_LEAD_STATUSES } from './normalize';
export { todayBounds };

export const TASK_SOURCES = ['manual', 'profile', 'conversation', 'suggestion'] as const;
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
  if (!canSeeAll(a) && id !== a.userId) throw new CrmError(403, 'You can only assign to yourself.');
  if (!(await member(a.orgId, id))) throw new CrmError(400, 'That person is not in this organization.');
  return id;
}
function due(value: unknown): Date | null {
  if (!value) return null;
  const d = new Date(String(value));
  if (isNaN(d.getTime())) throw new CrmError(400, 'That date does not look right.');
  return d;
}

const longText = (v: unknown) => (typeof v === 'string' ? v.replace(/\0/g, '').replace(/\r\n/g, '\n').trim().slice(0, 4000) || null : null);
function priority(v: unknown): string {
  if (!isPriority(v)) throw new CrmError(400, 'Unknown priority');
  return v as string;
}

export async function createTask(a: Actor, p: { contactId?: unknown; title?: unknown; dueAt?: unknown; assigneeId?: unknown; description?: unknown; priority?: unknown; leadId?: unknown; source?: unknown; opportunityId?: unknown }) {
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
  const task = await prisma.crmContactTask.create({ data: { orgId: a.orgId, contactId: contact.id, leadId, opportunityId, source, title, description: longText(p.description), priority: p.priority ? priority(p.priority) : 'normal', dueAt: due(p.dueAt), assigneeId: await assignee(a, p.assigneeId), createdById: a.userId } });
  await logInteraction(prisma, { orgId: a.orgId, contactId: contact.id, leadId, kind: 'task', summary: `Task added: ${title}`, actorId: a.userId, refType: 'task', refId: task.id });
  await notifyAssigned(a.orgId, task.assigneeId, a.userId, { id: `task:${task.id}`, label: title, href: `/crm/contacts/${contact.id}`, at: task.createdAt });
  return task;
}

export async function updateTask(a: Actor, id: string, p: { done?: unknown; title?: unknown; dueAt?: unknown; assigneeId?: unknown; description?: unknown; notes?: unknown; priority?: unknown }) {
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
  if (p.done !== undefined) { data.doneAt = p.done ? (task.doneAt ?? new Date()) : null; data.doneById = p.done ? a.userId : null; }
  const updated = await prisma.crmContactTask.update({ where: { id }, data });
  if (p.done && !task.doneAt) await logInteraction(prisma, { orgId: a.orgId, contactId: task.contactId, kind: 'task', summary: `Task completed: ${task.title}`, actorId: a.userId, refType: 'task', refId: id });
  if (updated.assigneeId !== task.assigneeId && !updated.doneAt) await notifyAssigned(a.orgId, updated.assigneeId, a.userId, { id: `task:${id}`, label: updated.title, href: `/crm/contacts/${task.contactId}`, at: updated.updatedAt });
  return updated;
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
