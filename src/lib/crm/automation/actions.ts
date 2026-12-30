/**
 * Automation steps that do something inside the CRM instead of emailing the customer: add a task, give the customer an owner, tell a colleague.
 * They run in the same engine and are logged in the same place as messages. The log row is written first and is unique per run and step,
 * so a step can never happen twice.
 */
import { prisma } from '@/lib/prisma';
import { logInteraction } from '../core/service';
import { notify, notifyAssigned, whoFor } from '../core/notify';
import { ACTION_MODES, MESSAGE_MODES, type ActionConfig } from './constants';
import type { Prisma } from '@prisma/client';

export const isAction = (mode: string): boolean => (ACTION_MODES as readonly string[]).includes(mode);
/** Does this automation email anybody? If not, it needs no mailbox and no email address. */
export const sendsEmail = (steps: { mode: string }[]) => steps.some((s) => !isAction(s.mode) && !(MESSAGE_MODES as readonly string[]).includes(s.mode));

type Run = Prisma.CrmAutomationRunGetPayload<object>;
type Step = Prisma.CrmAutomationStepGetPayload<object>;
const DAY = 86_400_000;
export type ActionResult = { status: 'done' } | { status: 'skipped'; why: string };

/** Who the record belongs to: the opportunity's owner, else the enquiry's, else the customer's. */
async function owners(run: Run) {
  const [deal, lead, contact] = await Promise.all([
    run.opportunityId ? prisma.crmOpportunity.findFirst({ where: { id: run.opportunityId, orgId: run.orgId }, select: { assigneeId: true, title: true } }) : null,
    run.leadId ? prisma.crmLead.findFirst({ where: { id: run.leadId, orgId: run.orgId }, select: { assigneeId: true } }) : null,
    prisma.crmContact.findFirst({ where: { id: run.contactId, orgId: run.orgId }, select: { assigneeId: true, name: true, email: true, phone: true } }),
  ]);
  return { deal, lead, contact, label: contact?.name || contact?.email || contact?.phone || 'a customer' };
}
const onTeam = async (orgId: string, userId: string | null | undefined) => !!userId && !!(await prisma.membership.findFirst({ where: { orgId, userId, status: 'active', role: { not: 'viewer' } }, select: { id: true } }));

export async function performAction(run: Run, auto: { id: string; name: string }, step: Step): Promise<ActionResult> {
  const c = (step.config ?? {}) as ActionConfig, o = await owners(run);
  const href = run.opportunityId ? `/crm/pipeline/${run.opportunityId}` : `/crm/contacts/${run.contactId}`;
  const owned = [o.deal?.assigneeId, o.lead?.assigneeId, o.contact?.assigneeId];

  if (step.mode === 'task') {
    // A task may be left unassigned when nobody owns the customer: it still shows on the task list.
    let to: string | null = null;
    for (const id of c.to && c.to !== 'owner' ? [c.to] : owned) if (!to && await onTeam(run.orgId, id)) to = id!;
    const dueAt = c.dueDays === null || c.dueDays === undefined ? null : new Date(Date.now() + c.dueDays * DAY);
    const t = await prisma.crmContactTask.create({ data: { orgId: run.orgId, contactId: run.contactId, leadId: run.leadId, opportunityId: run.opportunityId, source: 'automation', title: step.subject, description: step.body || null, priority: c.priority ?? 'normal', dueAt, assigneeId: to } });
    await logInteraction(prisma, { orgId: run.orgId, contactId: run.contactId, leadId: run.leadId, kind: 'automation', summary: `Task added by "${auto.name}": ${step.subject}`, refType: 'task', refId: t.id });
    await notifyAssigned(run.orgId, to, null, { id: `task:${t.id}`, label: step.subject, href: `/crm/contacts/${run.contactId}`, at: t.createdAt });
    return { status: 'done' };
  }

  if (step.mode === 'assign') {
    const to = c.to === 'rule' ? await (await import('../core/setup')).nextAssignee(run.orgId) : c.to ?? null;
    if (!to || !(await onTeam(run.orgId, to))) return { status: 'skipped', why: 'nobody_to_assign' };
    // Only what nobody has: an automation never takes a customer away from a colleague.
    const [contact, lead, deal] = await prisma.$transaction([
      prisma.crmContact.updateMany({ where: { id: run.contactId, orgId: run.orgId, assigneeId: null }, data: { assigneeId: to } }),
      prisma.crmLead.updateMany({ where: { id: run.leadId ?? '-', orgId: run.orgId, assigneeId: null }, data: { assigneeId: to } }),
      prisma.crmOpportunity.updateMany({ where: { id: run.opportunityId ?? '-', orgId: run.orgId, assigneeId: null }, data: { assigneeId: to } }),
    ]);
    if (!contact.count && !lead.count && !deal.count) return { status: 'skipped', why: 'already_assigned' };
    const u = await prisma.user.findUnique({ where: { id: to }, select: { name: true, email: true } });
    await logInteraction(prisma, { orgId: run.orgId, contactId: run.contactId, leadId: run.leadId, kind: 'automation', summary: `Assigned to ${u?.name || u?.email || 'a team member'} by "${auto.name}"`, refType: 'automation', refId: auto.id });
    await notifyAssigned(run.orgId, to, null, { id: `contact:${run.contactId}`, label: o.label, href });
    return { status: 'done' };
  }

  const people = c.to && c.to !== 'owner' ? ((await onTeam(run.orgId, c.to)) ? [c.to] : []) : await whoFor(run.orgId, ...owned);
  if (!people.length) return { status: 'skipped', why: 'nobody_to_notify' };
  const told = await notify(run.orgId, people, { kind: 'automation', title: step.subject, body: [o.deal?.title, o.label].filter(Boolean).join(' · '), href, key: `auto:${run.id}:${step.position}` });
  return told ? { status: 'done' } : { status: 'skipped', why: 'notifications_off' };
}
