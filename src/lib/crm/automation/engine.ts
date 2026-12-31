import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { inSendWindow } from '@/lib/automation';
import { loadOrgMailbox } from '@/lib/org/integrations';
import { isOptedOut } from '@/lib/optOut';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { logInteraction } from '../core/service';
import { getSettings } from '../scheduling/service';
import { when } from '../scheduling/notify';
import { TRIGGERS, LIMITS, type MessageConfig } from './constants';
import { renderTemplate, buildEmail, draftWithAi, type Vars } from './compose';
import { unsubUrl } from './optout';
import { recordAuditSafe } from '@/lib/audit/service';
import { isAction, performAction, sendsEmail } from './actions';
import { channelsOf, chatChoice, CHANNEL_NAME, fillTemplate, findRoute, isMessage, sendMessage, usableTemplate, type Channel } from './messages';
import { appendMessages } from '../core/conversations';

/** An automation did something. The workflow is the actor (not the person who built it); one event per fact, safe to repeat. Never throws. */
async function autoEvent(orgId: string, automationId: string, label: string | null, e: { action: string; runId: string; sendId?: string; outcome?: 'success' | 'failure'; description?: string; meta?: Record<string, unknown>; key: string }) {
  const name = label ?? (await prisma.crmAutomation.findUnique({ where: { id: automationId }, select: { name: true } }).catch(() => null))?.name ?? null;
  await recordAuditSafe(prisma, { orgId, actorType: 'automation', actorId: automationId, actorLabel: name, action: e.action, outcome: e.outcome, description: e.description, targetType: 'automation_run', targetId: e.runId, meta: e.meta, run: { id: e.runId, initiated: 'automated', approval: 'not_required' }, dedupeKey: e.key.slice(0, 120) });
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
const OCC = ['pending_confirmation', 'confirmed'];

async function ownerOf(orgId: string): Promise<string | null> {
  const o = await prisma.organization.findUnique({ where: { id: orgId }, select: { createdById: true } });
  return o?.createdById ?? (await prisma.membership.findFirst({ where: { orgId, role: 'owner', status: 'active' }, select: { userId: true } }))?.userId ?? null;
}

type Auto = Prisma.CrmAutomationGetPayload<{ include: { steps: true } }>;
type Run = Prisma.CrmAutomationRunGetPayload<object>;

// ── enrolment ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Ref { contactId: string; leadId?: string | null; appointmentId?: string | null; opportunityId?: string | null; /** What makes this event different from the last one, when the record alone does not. */ refKey?: string }

/** An address that bounced is dead, whichever automation found out. Correcting the address on the contact clears it. */
const bounced = async (orgId: string, email: string) => !!(await prisma.crmAutomationSend.findFirst({ where: { orgId, toEmail: email, status: 'failed', error: { startsWith: 'Bounced' } }, select: { id: true } }));

/** Can this address be emailed now? */
async function emailable(orgId: string, c: { email: string | null; emailOptOutAt: Date | null }) {
  return !!c.email && !c.emailOptOutAt && !(await isOptedOut({ orgId }, c.email)) && !(await bounced(orgId, c.email));
}
/** The customer turned off every channel this automation would use. Each step still checks its own. */
async function allOff(orgId: string, contactId: string, steps: { mode: string }[], c: { email: string | null; emailOptOutAt: Date | null }) {
  if (sendsEmail(steps) && !(c.emailOptOutAt || (c.email && (await isOptedOut({ orgId }, c.email))))) return false;
  for (const ch of channelsOf(steps)) if (!(await chatChoice(orgId, contactId, ch)).off) return false;
  return true;
}

/**
 * Can this automation run for this person? One that only emails needs somebody who can be emailed. With WhatsApp or Telegram steps each step checks for itself,
 * and one that cannot reach them is passed over: at this moment a chat may not have been linked to them yet.
 */
async function eligible(orgId: string, contactId: string, steps: { mode: string }[]) {
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId, deletedAt: null, mergedIntoId: null }, select: { id: true, email: true, emailOptOutAt: true } });
  if (!c) return false;
  if (channelsOf(steps).length) return !(await allOff(orgId, c.id, steps, c));
  return !sendsEmail(steps) || emailable(orgId, c);
}

export async function enrol(auto: Auto, ref: Ref, o: { refKey?: string; enrolledById?: string | null } = {}): Promise<Run | null> {
  if (!auto.steps.length || !(await eligible(auto.orgId, ref.contactId, auto.steps))) return null;
  const open = await prisma.crmAutomationRun.findFirst({ where: { automationId: auto.id, contactId: ref.contactId, status: { in: ['active', 'paused'] } }, select: { id: true } });
  if (open) return null; // one live run per person per automation
  const refKey = (o.refKey ?? ref.refKey ?? ref.appointmentId ?? ref.leadId ?? ref.contactId).slice(0, 60);
  const first = [...auto.steps].sort((a, b) => a.position - b.position)[0];
  try {
    const made = await prisma.crmAutomationRun.create({ data: { orgId: auto.orgId, automationId: auto.id, contactId: ref.contactId, leadId: ref.leadId ?? null, appointmentId: ref.appointmentId ?? null, opportunityId: ref.opportunityId ?? null, refKey, currentStep: first.position, nextAt: new Date(Date.now() + first.delayMinutes * 60_000), enrolledById: o.enrolledById ?? null } });
    await autoEvent(auto.orgId, auto.id, auto.name, { action: 'automation.followup_triggered', runId: made.id, description: 'Automation started for a contact', key: `autorun:${made.id}:start` });
    return made;
  } catch (e) { if (isUnique(e)) return null; throw e; }
}

/** An event happened in the CRM: start every active automation listening for it. Best effort, never throws. */
export async function fireTrigger(orgId: string, trigger: string, ref: Ref): Promise<number> {
  try {
    if (!(trigger in TRIGGERS) || trigger === 'manual') return 0;
    const autos = await prisma.crmAutomation.findMany({ where: { orgId, trigger, status: 'active' }, include: { steps: { orderBy: { position: 'asc' } } } });
    if (!autos.length) return 0;
    const [lead, appt, deal] = await Promise.all([
      ref.leadId ? prisma.crmLead.findFirst({ where: { id: ref.leadId, orgId }, select: { source: true } }) : null,
      ref.appointmentId ? prisma.crmAppointment.findFirst({ where: { id: ref.appointmentId, orgId }, select: { serviceId: true } }) : null,
      ref.opportunityId ? prisma.crmOpportunity.findFirst({ where: { id: ref.opportunityId, orgId }, select: { stageId: true } }) : null,
    ]);
    let n = 0;
    for (const a of autos) {
      const cond = (a.conditions ?? {}) as { sources?: string[]; serviceIds?: string[]; stageIds?: string[] };
      if (cond.stageIds?.length && (!deal || !cond.stageIds.includes(deal.stageId))) continue;
      if (cond.sources?.length && (!lead || !cond.sources.includes(lead.source))) continue;
      if (cond.serviceIds?.length && (!appt?.serviceId || !cond.serviceIds.includes(appt.serviceId))) continue;
      const run = await enrol(a, ref);
      if (run) { n++; await actNow(run, a); }
    }
    return n;
  } catch (e) { console.error('[crm-automation] trigger failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return 0; }
}

// ── stop conditions ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Why this run must end now, or null to carry on. Checked before every message is drafted AND again before it is sent. */
export async function stopReason(run: Run, auto: Pick<Auto, 'stopOn' | 'trigger'> & { steps?: { mode: string }[] }): Promise<string | null> {
  const c = await prisma.crmContact.findFirst({ where: { id: run.contactId, orgId: run.orgId }, select: { email: true, emailOptOutAt: true, deletedAt: true, mergedIntoId: true, status: true, convertedAt: true } });
  if (!c || c.deletedAt || c.mergedIntoId) return 'contact_gone';
  // Work inside the CRM goes ahead whether or not the customer can be emailed.
  if (auto.steps && channelsOf(auto.steps).length) { if (await allOff(run.orgId, run.contactId, auto.steps, c)) return 'opted_out'; }
  else if (!auto.steps || sendsEmail(auto.steps)) {
    if (c.emailOptOutAt) return 'opted_out';
    if (!c.email) return 'no_email';
    if (await isOptedOut({ orgId: run.orgId }, c.email)) return 'opted_out';
    if (await bounced(run.orgId, c.email)) return 'bounced';
  }
  const stop = (Array.isArray(auto.stopOn) ? auto.stopOn : []) as string[];
  const isAppt = !!TRIGGERS[auto.trigger]?.appointment;
  if (stop.includes('replied')) {
    if (await prisma.crmConversation.findFirst({ where: { orgId: run.orgId, contactId: run.contactId, lastVisitorAt: { gt: run.enrolledAt } }, select: { id: true } })) return 'replied';
    if (await prisma.crmInteraction.findFirst({ where: { orgId: run.orgId, contactId: run.contactId, kind: 'reply', occurredAt: { gt: run.enrolledAt } }, select: { id: true } })) return 'replied';
  }
  if (stop.includes('booked') && !isAppt && await prisma.crmAppointment.findFirst({ where: { orgId: run.orgId, contactId: run.contactId, status: { in: [...OCC, 'completed'] }, createdAt: { gt: run.enrolledAt } }, select: { id: true } })) return 'booked';
  const lead = run.leadId ? await prisma.crmLead.findFirst({ where: { id: run.leadId, orgId: run.orgId }, select: { status: true } }) : null;
  // A sale is what started a "won" automation, so it does not also end it.
  if (stop.includes('converted') && auto.trigger !== 'deal_won' && (lead?.status === 'converted' || (c.status === 'customer' && c.convertedAt && c.convertedAt > run.enrolledAt))) return 'converted';
  if (stop.includes('lost') && lead && (lead.status === 'lost' || lead.status === 'unqualified')) return 'lost';
  if (run.appointmentId && ['appointment_booked', 'appointment_confirmed'].includes(auto.trigger)) {
    const a = await prisma.crmAppointment.findFirst({ where: { id: run.appointmentId, orgId: run.orgId }, select: { status: true } });
    if (!a || !OCC.includes(a.status)) return 'appointment_changed';
  }
  return null;
}

export async function endRun(run: Run, status: 'stopped' | 'completed', reason: string | null) {
  const ended = await prisma.crmAutomationRun.updateMany({ where: { id: run.id, status: { in: ['active', 'paused'] } }, data: { status, stopReason: reason, endedAt: new Date(), nextAt: null } });
  if (ended.count && reason !== 'send_failed') await autoEvent(run.orgId, run.automationId, null, { action: 'automation.completed', description: status === 'completed' ? 'Automation completed' : `Automation stopped: ${(reason ?? 'ended').replace(/_/g, ' ')}`, runId: run.id, meta: { reason }, key: `autorun:${run.id}:end` });
  if (status === 'stopped') await prisma.crmAutomationSend.updateMany({ where: { runId: run.id, status: { in: ['pending_approval', 'scheduled'] } }, data: { status: 'skipped', skipReason: reason ?? 'stopped' } });
}

/** A message was sent or skipped: move the run to its next step, or finish it. */
async function advance(run: Run, steps: { position: number; delayMinutes: number }[]) {
  const next = [...steps].sort((a, b) => a.position - b.position).find((s) => s.position > run.currentStep);
  if (!next) { await endRun(run, 'completed', null); return; }
  await prisma.crmAutomationRun.updateMany({ where: { id: run.id, currentStep: run.currentStep, status: { in: ['active', 'paused'] } }, data: { currentStep: next.position, nextAt: new Date(Date.now() + next.delayMinutes * 60_000) } });
}

/** A step inside the CRM. The log row is made first: whoever makes it does the step, so it happens once even if two passes overlap. */
async function doAction(run: Run, auto: Auto, step: Auto['steps'][number]): Promise<'drafted' | 'waiting'> {
  const where = { runId_stepPosition: { runId: run.id, stepPosition: step.position } };
  const had = await prisma.crmAutomationSend.findUnique({ where });
  if (had) {
    if (had.status === 'working' && Date.now() - had.updatedAt.getTime() < 10 * 60_000) return 'waiting';
    // Cut off part way: it may have been done, so it is reported rather than repeated.
    if (had.status === 'working') await prisma.crmAutomationSend.update({ where, data: { status: 'failed', error: 'This step was interrupted. Check whether it was done.' } });
    await advance(run, auto.steps); return 'drafted';
  }
  try { await prisma.crmAutomationSend.create({ data: { orgId: run.orgId, runId: run.id, contactId: run.contactId, stepPosition: step.position, status: 'working', toEmail: '', subject: step.subject.slice(0, LIMITS.subject), body: '' } }); }
  catch (e) { if (isUnique(e)) return 'waiting'; throw e; }
  const done = await performAction(run, auto, step).catch((e) => ({ status: 'failed' as const, why: e instanceof Error ? e.message.slice(0, 280) : 'Failed' }));
  await prisma.crmAutomationSend.update({ where, data: { status: done.status, ...(done.status === 'skipped' ? { skipReason: done.why } : done.status === 'failed' ? { error: done.why } : {}) } });
  await autoEvent(run.orgId, auto.id, auto.name, { action: done.status === 'failed' ? 'automation.failed' : 'automation.action', outcome: done.status === 'failed' ? 'failure' : 'success', description: `${{ task: 'Add a task', assign: 'Assign', notify: 'Notify the team' }[step.mode] ?? step.mode}: ${done.status}`, runId: run.id, meta: { step: step.position + 1, mode: step.mode }, key: `autostep:${run.id}:${step.position}` });
  await advance(run, auto.steps);
  return 'drafted';
}

/** Steps inside the CRM that are due at once are done at once, not on the next pass. Emails always wait for the pass, with its limits and hours. */
async function actNow(run: Run, auto: Auto) {
  for (let i = 0, r: Run | null = run; i < auto.steps.length && r?.status === 'active' && r.nextAt && r.nextAt <= new Date(); i++) {
    const at: number = r.currentStep;
    if (!isAction(auto.steps.find((s) => s.position === at)?.mode ?? '')) return;
    if ((await prepareStep(r, auto)) !== 'drafted') return;
    r = await prisma.crmAutomationRun.findUnique({ where: { id: run.id } });
  }
}

/** A step that will not happen: logged with its reason, and the run goes on to the next one. */
async function passOver(run: Run, auto: Auto, position: number, d: { subject: string; channel?: Channel; toEmail?: string; reason: string }): Promise<'drafted' | 'waiting'> {
  try { await prisma.crmAutomationSend.create({ data: { orgId: run.orgId, runId: run.id, contactId: run.contactId, stepPosition: position, status: 'skipped', toEmail: d.toEmail ?? '', channel: d.channel ?? null, subject: d.subject.slice(0, LIMITS.subject), body: '', skipReason: d.reason.slice(0, 60) } }); }
  catch (e) { if (isUnique(e)) return 'waiting'; throw e; }
  await advance(run, auto.steps);
  return 'drafted';
}

// ── drafting ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function prepareStep(run: Run, auto: Auto): Promise<'drafted' | 'ended' | 'waiting'> {
  const step = auto.steps.find((s) => s.position === run.currentStep);
  if (!step) { await endRun(run, 'completed', null); return 'ended'; }
  const why = await stopReason(run, auto);
  if (why) { await endRun(run, 'stopped', why); return 'ended'; }
  if (isAction(step.mode)) return doAction(run, auto, step);
  if (await prisma.crmAutomationSend.findUnique({ where: { runId_stepPosition: { runId: run.id, stepPosition: step.position } }, select: { id: true } })) return 'waiting';

  const [contact, org, lead, appt, settings] = await Promise.all([
    prisma.crmContact.findFirst({ where: { id: run.contactId, orgId: run.orgId }, select: { name: true, email: true, emailOptOutAt: true } }),
    prisma.organization.findUnique({ where: { id: run.orgId }, select: { name: true } }),
    run.leadId ? prisma.crmLead.findFirst({ where: { id: run.leadId, orgId: run.orgId }, select: { service: true, summary: true } }) : null,
    run.appointmentId ? prisma.crmAppointment.findFirst({ where: { id: run.appointmentId, orgId: run.orgId } }) : null,
    getSettings(run.orgId),
  ]);
  const channel = isMessage(step.mode) ? step.mode : null, mixed = channelsOf(auto.steps).length > 0;
  if (!contact) { await endRun(run, 'stopped', 'contact_gone'); return 'ended'; }
  if (!channel && !contact.email) { if (mixed) return passOver(run, auto, step.position, { subject: step.subject, reason: 'no_email' }); await endRun(run, 'stopped', 'no_email'); return 'ended'; }
  if (!channel && mixed && (contact.emailOptOutAt || (await isOptedOut({ orgId: run.orgId }, contact.email!)))) return passOver(run, auto, step.position, { subject: step.subject, reason: 'opted_out' });
  if (!channel && mixed && (await bounced(run.orgId, contact.email!))) return passOver(run, auto, step.position, { subject: step.subject, reason: 'bounced' });
  const staff = appt?.staffId ? await prisma.crmStaff.findFirst({ where: { id: appt.staffId, orgId: run.orgId }, select: { name: true } }) : null;
  const business = org?.name ?? 'our team';
  const vars: Vars = { firstName: contact.name?.trim().split(/\s+/)[0], name: contact.name ?? undefined, business, service: lead?.service ?? appt?.serviceName ?? undefined, staffName: staff?.name, appointmentTime: appt?.startsAt ? when(appt.startsAt, settings.timezone) : undefined };

  if (channel) return draftMessage(run, auto, step, channel, vars);
  const toEmail = contact.email!;
  let subject = step.subject, body = step.body, ai = false;
  if (step.mode === 'ai') {
    const owner = await ownerOf(run.orgId);
    const conv = await prisma.crmConversation.findFirst({ where: { orgId: run.orgId, contactId: run.contactId }, orderBy: { lastMessageAt: 'desc' }, select: { summary: true } });
    const prior = await prisma.crmAutomationSend.findMany({ where: { runId: run.id, status: 'sent' }, select: { subject: true }, orderBy: { stepPosition: 'asc' } });
    const d = owner ? await draftWithAi({ business, contactName: contact.name, service: vars.service ?? null, leadSummary: lead?.summary ?? null, conversationSummary: conv?.summary ?? null, appointmentTime: vars.appointmentTime ?? null, staffName: vars.staffName ?? null, position: auto.steps.findIndex((s) => s.position === step.position) + 1, total: auto.steps.length, instructions: step.instructions || 'Follow up politely and invite a reply.', priorSubjects: prior.map((p) => p.subject) }, owner) : null;
    if (d) { subject = d.subject; body = d.body; ai = true; }
    // AI unavailable: fall back to the written template when there is one, otherwise skip this message.
    else if (!step.body.trim()) { await prisma.crmAutomationSend.create({ data: { orgId: run.orgId, runId: run.id, contactId: run.contactId, stepPosition: step.position, status: 'skipped', toEmail, subject: '(not drafted)', body: '', skipReason: 'ai_unavailable' } }).catch(() => null); await advance(run, auto.steps); return 'drafted'; }
  }
  const s = renderTemplate(subject, vars), b = renderTemplate(body, vars);
  const missing = Array.from(new Set([...s.missing, ...b.missing]));
  const needsApproval = auto.requireApproval || ai; // AI-written text always gets a human look first
  try {
    await prisma.crmAutomationSend.create({ data: { orgId: run.orgId, runId: run.id, contactId: run.contactId, stepPosition: step.position, status: missing.length ? 'skipped' : needsApproval ? 'pending_approval' : 'scheduled', toEmail, subject: s.text.slice(0, LIMITS.subject), body: b.text.slice(0, LIMITS.body), aiDrafted: ai, skipReason: missing.length ? `missing:${missing.join(',')}`.slice(0, 60) : null } });
  } catch (e) { if (isUnique(e)) return 'waiting'; throw e; }
  if (missing.length) { await advance(run, auto.steps); return 'drafted'; }
  await prisma.crmAutomationRun.updateMany({ where: { id: run.id }, data: { nextAt: null } }); // waiting for approval or delivery
  return 'drafted';
}

/** The text of a WhatsApp or Telegram step, if it could be sent. The template is filled in now, so the person approving sees exactly what will arrive. */
async function draftMessage(run: Run, auto: Auto, step: Auto['steps'][number], channel: Channel, vars: Vars): Promise<'drafted' | 'waiting'> {
  const cfg = (step.config ?? {}) as MessageConfig, subject = step.subject, skip = (reason: string) => passOver(run, auto, step.position, { subject, channel, reason });
  const to = await findRoute(run.orgId, run.contactId, channel, { template: !!cfg.templateId });
  if (to.why && to.why !== 'not_connected') return skip(to.why); // a broken connection may be mended before the message is due
  let body: string, payload: MessageConfig | null = null, missing: string[];
  if (cfg.templateId) {
    const t = await usableTemplate(run.orgId, cfg);
    if (!t || (to.route && to.route.connectionId !== t.connectionId)) return skip('template_unavailable');
    const parts = (cfg.params ?? []).map((p) => renderTemplate(p, vars));
    missing = parts.flatMap((p) => p.missing);
    payload = { templateId: t.id, params: parts.map((p) => p.text.replace(/\s+/g, ' ').trim()) };
    if (missing.length) body = '';
    else try { body = fillTemplate(t.body, t.variableCount, payload.params!); } catch { return skip('template_unavailable'); }
  } else ({ text: body, missing } = renderTemplate(step.body, vars));
  if (missing.length) return skip(`missing:${Array.from(new Set(missing)).join(',')}`);
  try {
    await prisma.crmAutomationSend.create({ data: { orgId: run.orgId, runId: run.id, contactId: run.contactId, stepPosition: step.position, status: auto.requireApproval ? 'pending_approval' : 'scheduled', toEmail: '', channel, subject, body: body.slice(0, payload ? LIMITS.body : LIMITS.message), ...(payload ? { payload: payload as Prisma.InputJsonObject } : {}) } });
  } catch (e) { if (isUnique(e)) return 'waiting'; throw e; }
  await prisma.crmAutomationRun.updateMany({ where: { id: run.id }, data: { nextAt: null } });
  return 'drafted';
}

/** Shown to the person deciding what to do with a message whose delivery was cut off. */
export const UNSURE = 'This may already have been sent. Check your Sent folder before approving it.';
export const UNSURE_CHAT = 'This may already have been sent. Check the chat on your phone or in WhatsApp or Telegram before approving it.';

// ── delivery ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type Delivery = 'sent' | 'held' | 'skipped' | 'failed';
export interface DeliverDeps { now?: () => Date }

/** Send one scheduled message if, and only if, everything is still true. Anything that is not yet true holds it for the next pass. */
export async function deliverSend(sendId: string, deps: DeliverDeps = {}): Promise<Delivery> {
  const now = (deps.now ?? (() => new Date()))();
  const claim = await prisma.crmAutomationSend.updateMany({ where: { id: sendId, status: 'scheduled' }, data: { status: 'sending' } });
  if (!claim.count) return 'held';
  const release = (status: string, extra: Partial<Prisma.CrmAutomationSendUncheckedUpdateInput> = {}) => prisma.crmAutomationSend.update({ where: { id: sendId }, data: { status, ...extra } });
  const send = await prisma.crmAutomationSend.findUniqueOrThrow({ where: { id: sendId } });
  const run = await prisma.crmAutomationRun.findUnique({ where: { id: send.runId } });
  const auto = run ? await prisma.crmAutomation.findUnique({ where: { id: run.automationId }, include: { steps: true } }) : null;
  if (!run || !auto) { await release('skipped', { skipReason: 'automation_removed' }); return 'skipped'; }
  const skipAndStop = async (reason: string) => { await release('skipped', { skipReason: reason }); await endRun(run, 'stopped', reason); return 'skipped' as const; };

  if (run.status !== 'active' || auto.status !== 'active') { await release('scheduled'); return 'held'; }   // paused: keep it, send nothing
  const why = await stopReason(run, auto); if (why) return skipAndStop(why);
  if (now.getTime() - send.createdAt.getTime() > LIMITS.deliverExpiryDays * 86_400_000) { await release('skipped', { skipReason: 'could_not_deliver_in_time' }); await advance(run, auto.steps); return 'skipped'; }

  const settings = await getSettings(run.orgId);
  if (!inSendWindow({ windowStart: auto.windowStart, windowEnd: auto.windowEnd, weekdaysOnly: auto.weekdaysOnly, timezone: settings.timezone }, now.getTime())) { await release('scheduled'); return 'held'; }
  const day = new Date(now.getTime() - 86_400_000);
  if ((await prisma.crmAutomationSend.count({ where: { orgId: run.orgId, status: 'sent', sentAt: { gt: day } } })) >= LIMITS.dailyCap) { await release('scheduled'); return 'held'; }
  if (await prisma.crmAutomationSend.findFirst({ where: { orgId: run.orgId, contactId: run.contactId, status: 'sent', sentAt: { gt: new Date(now.getTime() - LIMITS.contactGapHours * 3_600_000) } }, select: { id: true } })) { await release('scheduled'); return 'held'; }

  const owner = await ownerOf(run.orgId);
  if (!owner) { await release('scheduled', { error: 'The organization has no owner to check recipients against.' }); return 'held'; }
  if (send.channel && isMessage(send.channel)) return deliverMessage(send, send.channel, run, auto, owner, now);
  // In an automation that also uses chat, an unsubscribe since this was written ends the emails, not the rest.
  if (channelsOf(auto.steps).length && (await isOptedOut({ orgId: run.orgId }, send.toEmail))) { await release('skipped', { skipReason: 'opted_out' }); await advance(run, auto.steps); return 'skipped'; }
  const verdict = await checkRecipient(owner, { email: send.toEmail, orgId: run.orgId });
  if (!verdict.allowed) return skipAndStop('recipient_blocked');
  const mb = await loadOrgMailbox(run.orgId);
  if (!mb) { await release('scheduled', { error: "The organization's shared mailbox is not connected. An owner or admin can connect it in Integrations." }); return 'held'; }

  const org = await prisma.organization.findUnique({ where: { id: run.orgId }, select: { name: true } });
  const url = unsubUrl(run.orgId, run.contactId);
  const built = buildEmail(send.body, { business: org?.name ?? 'the business', unsubscribeUrl: url });
  try {
    await mb.transport.sendMail({
      from: mb.fromName ? `"${mb.fromName}" <${mb.fromAddress}>` : mb.fromAddress, to: send.toEmail, replyTo: mb.replyTo, subject: send.subject, text: built.text, html: built.html,
      headers: { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
  } catch (e) {
    const attempts = send.attempts + 1; const msg = (e instanceof Error ? e.message : 'Send failed').slice(0, 280);
    if (attempts >= LIMITS.maxAttempts) { await release('failed', { attempts, error: msg }); await autoEvent(run.orgId, auto.id, auto.name, { action: 'automation.failed', outcome: 'failure', description: 'Scheduled email could not be sent', runId: run.id, meta: { attempts }, key: `autosend:${sendId}:failed` }); await endRun(run, 'stopped', 'send_failed'); return 'failed'; }
    await release('scheduled', { attempts, error: msg });
    await autoEvent(run.orgId, auto.id, auto.name, { action: 'automation.retry', outcome: 'failure', description: 'Send failed; retry scheduled', runId: run.id, meta: { attempt: attempts }, key: `autosend:${sendId}:retry${attempts}` });
    return 'held';
  }
  await release('sent', { sentAt: now, error: null, attempts: send.attempts + 1 });
  await autoEvent(run.orgId, auto.id, auto.name, { action: 'automation.email_sent', description: 'Scheduled email sent', runId: run.id, key: `autosend:${sendId}:sent` });
  await logInteraction(prisma, { orgId: run.orgId, contactId: run.contactId, leadId: run.leadId, kind: 'automation', summary: `Automated email sent: ${send.subject}`.slice(0, 600), body: send.body, refType: 'automation', refId: auto.id, at: now });
  await advance(run, auto.steps);
  return 'sent';
}

/** The WhatsApp or Telegram half of deliverSend: hours, limits and stop rules have been checked, and the row is claimed. */
async function deliverMessage(send: Prisma.CrmAutomationSendGetPayload<object>, channel: Channel, run: Run, auto: Auto, owner: string, now: Date): Promise<Delivery> {
  const set = (status: string, extra: Partial<Prisma.CrmAutomationSendUncheckedUpdateInput> = {}) => prisma.crmAutomationSend.update({ where: { id: send.id }, data: { status, ...extra } });
  const cfg = (send.payload as MessageConfig | null) ?? null, name = CHANNEL_NAME[channel];
  const pass = async (reason: string) => { await set('skipped', { skipReason: reason }); await advance(run, auto.steps); return 'skipped' as const; };
  const to = await findRoute(run.orgId, run.contactId, channel, { template: !!cfg?.templateId, now });
  if (to.why === 'not_connected') { await set('scheduled', { error: `${name} is not connected. An owner or admin can connect it again.` }); return 'held'; }
  if (to.why) return pass(to.why);
  if (cfg?.templateId && (await usableTemplate(run.orgId, cfg))?.connectionId !== to.route.connectionId) return pass('template_unavailable');
  // Both the number they wrote from and the details on their record, so a protected or suppressed customer is refused by any of them.
  const c = await prisma.crmContact.findFirst({ where: { id: run.contactId, orgId: run.orgId }, select: { email: true, phone: true } });
  for (const who of [{ phone: to.route.phone }, { phone: c?.phone, email: c?.email }]) {
    const v = await checkRecipient(owner, { ...who, orgId: run.orgId });
    if (v.allowed) continue;
    if (v.status === 503) { await set('scheduled', { error: v.message }); return 'held'; }
    await set('skipped', { skipReason: 'recipient_blocked' }); await endRun(run, 'stopped', 'recipient_blocked'); return 'skipped';
  }
  const r = await sendMessage(run.orgId, channel, to.route, send.body, cfg?.templateId ? cfg : null), attempts = send.attempts + 1;
  if (!r.ok) {
    if (r.unsure) { await set('pending_approval', { attempts, error: UNSURE_CHAT }); return 'held'; }
    if (r.retry && attempts < LIMITS.maxAttempts) { await set('scheduled', { attempts, error: r.message }); return 'held'; }
    await set('failed', { attempts, error: r.message });
    await autoEvent(run.orgId, auto.id, auto.name, { action: 'automation.failed', outcome: 'failure', description: `${name} message could not be sent`, runId: run.id, meta: { attempts, channel }, key: `autosend:${send.id}:failed` });
    await advance(run, auto.steps); return 'failed';
  }
  await set('sent', { sentAt: now, error: null, attempts });
  // It is sent. Nothing after this may make it look unsent.
  try {
    await appendMessages(to.route.chatId, [{ r: 'a', t: r.text, at: now.getTime() }]);
    await prisma.crmConversation.updateMany({ where: { orgId: run.orgId, chatId: to.route.chatId }, data: { lastMessageAt: now } });
    await logInteraction(prisma, { orgId: run.orgId, contactId: run.contactId, leadId: run.leadId, kind: 'automation', summary: `Automatic ${name} message sent: ${r.text}`.slice(0, 600), body: r.text, refType: 'automation', refId: auto.id, at: now });
  } catch (e) { console.error('[crm-automation] sent, but not written to the chat:', e instanceof Error ? e.message.slice(0, 160) : 'error'); }
  await autoEvent(run.orgId, auto.id, auto.name, { action: 'automation.message_sent', description: `Automatic ${name} message sent`, runId: run.id, meta: { channel }, key: `autosend:${send.id}:sent` });
  await advance(run, auto.steps);
  return 'sent';
}

// ── the periodic pass ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Leads that count as quiet for this automation, whether or not it has taken them before. The engine and the count shown before switching on both use it. */
export async function quietLeads(a: Pick<Auto, 'orgId' | 'inactiveDays' | 'conditions'> & { steps: { mode: string }[] }, now: Date): Promise<Prisma.CrmLeadWhereInput> {
  const cutoff = new Date(now.getTime() - Math.max(1, a.inactiveDays ?? 3) * 86_400_000);
  const quiet = { OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: cutoff } }] };
  const sources = ((a.conditions ?? {}) as { sources?: string[] }).sources;
  const channels = channelsOf(a.steps), emailOnly = !channels.length && sendsEmail(a.steps);
  // Somebody who has never written there cannot be messaged, so only people with a chat (or, when it also emails, an address) are taken in.
  const chatted = channels.length ? (await prisma.crmConversation.findMany({ where: { orgId: a.orgId, channel: { in: channels }, contactId: { not: null } }, distinct: ['contactId'], orderBy: { lastVisitorAt: 'desc' }, take: 5000, select: { contactId: true } })).map((c) => c.contactId!) : [];
  const reachable = !channels.length ? {} : { AND: [{ OR: [...channels.map((ch) => ({ id: { in: chatted }, [`${ch}OptOutAt`]: null })), ...(sendsEmail(a.steps) ? [{ emailNorm: { not: null }, emailOptOutAt: null }] : [])] }] };
  return { orgId: a.orgId, deletedAt: null, status: { in: ['new', 'contacted', 'qualified'] }, createdAt: { lt: cutoff }, ...quiet, ...(sources?.length ? { source: { in: sources } } : {}), contact: { deletedAt: null, mergedIntoId: null, ...(emailOnly ? { emailNorm: { not: null }, emailOptOutAt: null } : {}), ...reachable, ...quiet } };
}

/** Leads that have gone quiet start the "lead_inactive" automations. Quiet means the customer, not just the enquiry: someone the team spoke to yesterday is not chased. */
async function scanInactive(now: Date, cap = 100): Promise<number> {
  const autos = await prisma.crmAutomation.findMany({ where: { trigger: 'lead_inactive', status: 'active' }, include: { steps: { orderBy: { position: 'asc' } } } });
  // Every automation gets a share of the pass, so one with a long backlog cannot starve the rest.
  const share = Math.max(5, Math.floor(cap / Math.max(1, autos.length)));
  let total = 0;
  for (const a of autos) {
    const where = await quietLeads(a, now);
    let n = 0, after: string | undefined;
    for (let page = 0; page < 10 && n < share; page++) {
      const leads: { id: string; contactId: string }[] = await prisma.crmLead.findMany({
        where,
        select: { id: true, contactId: true }, orderBy: { id: 'asc' }, take: 200, ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      if (!leads.length) break;
      after = leads[leads.length - 1].id;
      // Leads already taken through this automation are passed over, or the same ones would fill every page for good.
      const done = new Set((await prisma.crmAutomationRun.findMany({ where: { automationId: a.id, refKey: { in: leads.map((l) => l.id) } }, select: { refKey: true } })).map((r) => r.refKey));
      for (const l of leads) {
        if (n >= share) break;
        if (!done.has(l.id) && await enrol(a, { contactId: l.contactId, leadId: l.id }, { refKey: l.id })) n++;
      }
      if (leads.length < 200) break;
    }
    total += n;
  }
  return total;
}

/** Take turns between organizations, so a busy one cannot use up the whole pass. */
function takeTurns<T>(lists: T[][], cap: number): T[] {
  const out: T[] = [];
  for (let i = 0; out.length < cap && lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && out.length < cap) out.push(l[i]);
  return out;
}

export async function tick(now = new Date(), o: { /** Stop starting new work at this time (ms); what is left waits for the next pass. */ until?: number } = {}): Promise<{ enrolled: number; drafted: number; sent: number; held: number; ended: number; expired: number }> {
  const out = { enrolled: 0, drafted: 0, sent: 0, held: 0, ended: 0, expired: 0 };
  const late = () => !!o.until && Date.now() > o.until;
  // A send that was cut off may or may not have reached the customer. Sending it again could email them twice, so a person decides.
  await prisma.crmAutomationSend.updateMany({ where: { status: 'sending', channel: { not: null }, updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } }, data: { status: 'pending_approval', error: UNSURE_CHAT } });
  await prisma.crmAutomationSend.updateMany({ where: { status: 'sending', updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } }, data: { status: 'pending_approval', error: UNSURE } });
  out.enrolled = await scanInactive(now);
  // Paused and archived automations keep their runs waiting, outside the queue, so they never hold up anybody else.
  const dueRuns = { status: 'active', nextAt: { lte: now }, automation: { status: 'active' } };
  const runOrgs = await prisma.crmAutomationRun.groupBy({ by: ['orgId'], where: dueRuns, _min: { nextAt: true }, orderBy: { _min: { nextAt: 'asc' } }, take: LIMITS.perTickRuns });
  const runs = takeTurns(await Promise.all(runOrgs.map((g) => prisma.crmAutomationRun.findMany({ where: { ...dueRuns, orgId: g.orgId }, orderBy: { nextAt: 'asc' }, take: LIMITS.perTickRuns }))), LIMITS.perTickRuns);
  const autos = new Map<string, Auto | null>();
  for (const r of runs) {
    if (late()) break;
    if (!autos.has(r.automationId)) autos.set(r.automationId, await prisma.crmAutomation.findUnique({ where: { id: r.automationId }, include: { steps: { orderBy: { position: 'asc' } } } }));
    const a = autos.get(r.automationId);
    if (!a || a.status !== 'active') continue; // paused or archived automations leave their runs waiting
    const res = await prepareStep(r, a).catch((e) => { console.error('[crm-automation] draft failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return 'waiting' as const; });
    if (res === 'drafted') out.drafted++; else if (res === 'ended') out.ended++;
  }
  // approvals nobody acted on go stale
  const stale = await prisma.crmAutomationSend.findMany({ where: { status: 'pending_approval', createdAt: { lt: new Date(now.getTime() - LIMITS.approvalExpiryDays * 86_400_000) } }, take: 50, select: { id: true, runId: true } });
  for (const s of stale) {
    await prisma.crmAutomationSend.updateMany({ where: { id: s.id, status: 'pending_approval' }, data: { status: 'skipped', skipReason: 'approval_expired' } });
    const run = await prisma.crmAutomationRun.findUnique({ where: { id: s.runId } });
    const a = run ? await prisma.crmAutomation.findUnique({ where: { id: run.automationId }, include: { steps: true } }) : null;
    if (run && a && run.status === 'active') await advance(run, a.steps);
    out.expired++;
  }
  // Least recently tried first: a message that is held (outside its hours, daily limit reached) goes to the back, so the ones behind it get their turn.
  const dueSends = { status: 'scheduled', run: { status: 'active', automation: { status: 'active' } } };
  const sendOrgs = await prisma.crmAutomationSend.groupBy({ by: ['orgId'], where: dueSends, _min: { updatedAt: true }, orderBy: { _min: { updatedAt: 'asc' } }, take: LIMITS.perTickSends });
  const due = takeTurns(await Promise.all(sendOrgs.map((g) => prisma.crmAutomationSend.findMany({ where: { ...dueSends, orgId: g.orgId }, orderBy: { updatedAt: 'asc' }, take: LIMITS.perTickSends, select: { id: true } }))), LIMITS.perTickSends);
  for (const d of due) {
    if (late()) break;
    const r = await deliverSend(d.id, { now: () => now }).catch(() => 'held' as const); if (r === 'sent') out.sent++; else if (r === 'held') out.held++; }
  return out;
}
