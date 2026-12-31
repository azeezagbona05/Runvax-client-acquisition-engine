import { prisma } from '@/lib/prisma';
import { acquisitionStage } from '@/lib/replyIntel';
import type { QueueContact } from './queue';
import type { CrmContext } from './access';
import { crmActor, lastNotes, linkContacts, sharedTasks } from './core/campaignRecords';

const MAX = 2000;

/** Every contact in the workspace with what the team needs to see. One query, reused by the queue and the contact list. */
export async function loadWorkspaceContacts(ctx: Pick<CrmContext, 'leadWhere' | 'mode' | 'ownerId' | 'userId' | 'orgId'>) {
  const leads = await prisma.outreachLead.findMany({
    where: ctx.leadWhere,
    select: {
      id: true, orgId: true, email: true, name: true, business: true, website: true, status: true, stage: true, outcome: true, replyClass: true, sentAt: true, lastSentAt: true,
      openedAt: true, openCount: true, clickedAt: true, clickCount: true, repliedAt: true, unsubscribedAt: true, demoAt: true, dealValue: true,
      campaign: { select: { id: true, name: true } },
      appointment: { select: { outcome: true } },
      assignment: { select: { assigneeId: true } },
      crmTasks: { where: { doneAt: null }, select: { id: true, title: true, dueAt: true, doneAt: true, assigneeId: true, movedAt: true }, orderBy: { dueAt: 'asc' } },
      crmNotes: { select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
    },
    orderBy: { createdAt: 'desc' }, take: MAX,
  });
  const replies = await prisma.campaignReply.findMany({ where: { ...(ctx.mode === 'legacy' ? { userId: ctx.ownerId } : {}), respondedAt: null, leadId: { in: leads.map((l) => l.id) } }, select: { leadId: true, receivedAt: true }, orderBy: { receivedAt: 'desc' } });
  const waiting = new Map<string, Date>(); for (const r of replies) if (!waiting.has(r.leadId)) waiting.set(r.leadId, r.receivedAt);
  // Notes and tasks are kept with the CRM customer. When one person is in several campaigns, their tasks count once, on the latest.
  const a = await crmActor(ctx), links = await linkContacts(a, leads);
  const open = new Map<string, string>(); for (const l of leads) { const k = links.get(l.id); if (k?.visible && !open.has(k.contactId)) open.set(k.contactId, l.id); }
  const movedTo = new Map(leads.flatMap((l) => l.crmTasks.filter((t) => t.movedAt).map((t) => [t.id, l.id] as const)));
  const [shared, noted] = await Promise.all([sharedTasks(a, Array.from(open.keys()), Array.from(movedTo.keys()), { done: false }), lastNotes(a, Array.from(open.keys()))]);
  const extra = new Map<string, typeof shared>(); for (const t of shared) { const on = movedTo.get(t.id) ?? open.get(t.contactId); if (on) extra.set(on, [...(extra.get(on) ?? []), t]); }
  return leads.map((row) => {
    const l = { ...row, crmTasks: [...row.crmTasks.filter((t) => !t.movedAt), ...(extra.get(row.id) ?? [])].sort((x, y) => (x.dueAt?.getTime() ?? 0) - (y.dueAt?.getTime() ?? 0)) };
    const link = links.get(l.id), wrote = link?.visible ? noted.get(link.contactId) : undefined;
    const touches = [l.lastSentAt, l.openedAt, l.clickedAt, l.repliedAt, l.crmNotes[0]?.createdAt, wrote].filter((x): x is Date => !!x);
    const lastTouchAt = touches.length ? new Date(Math.max(...touches.map((t) => t.getTime()))) : null;
    const { stage, lost } = acquisitionStage({ replyClass: l.replyClass, sentAt: l.sentAt, openedAt: l.openedAt, clickedAt: l.clickedAt, repliedAt: l.repliedAt, outcome: l.outcome, stage: l.stage });
    const q: QueueContact = {
      leadId: l.id, business: l.business, name: l.name, email: l.email, stage: l.stage, replyClass: l.replyClass, outcome: l.outcome, repliedAt: l.repliedAt,
      unansweredReplyAt: waiting.get(l.id) ?? null, openCount: l.openCount, clickCount: l.clickCount, lastTouchAt, unsubscribed: !!l.unsubscribedAt || l.status === 'unsubscribed',
      demoAt: l.demoAt, appointmentOutcome: l.appointment?.outcome ?? null, tasks: l.crmTasks.map((t) => ({ title: t.title, dueAt: t.dueAt, doneAt: t.doneAt })), assigneeId: l.assignment?.assigneeId ?? null,
    };
    return { lead: l, queue: q, stage: lost ? 'lost' : stage, lastTouchAt };
  });
}
