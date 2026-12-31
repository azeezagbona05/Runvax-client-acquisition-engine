import { isOptedOut } from '@/lib/optOut';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { visibleContacts, type Actor, CrmError, canSeeAll, logInteraction } from '../core/service';
import { cleanText } from '../core/normalize';
import { isAction, sendsEmail } from './actions';
import { channelReady, channelsOf, chatChoice, setChatChoice, CHANNEL_NAME, findRoute, isMessage, usableTemplate, type Channel } from './messages';
import { listOrgTemplates } from '@/lib/whatsapp/templates';
import { isPriority } from '../core/normalize';
import { type ActionConfig, type MessageConfig, KINDS, TRIGGERS, STOP_RULES, PRESET_STOP, LIMITS, isTrigger, type Kind } from './constants';
import { unknownVars } from './compose';
import { enrol, deliverSend, quietLeads } from './engine';
import { setEmailOptOut } from './optout';

const mgr = (a: Actor) => { if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can change automations.'); };
const agentUp = (a: Actor) => { if (!atLeast(a.role, 'agent')) throw new CrmError(403, 'Your role cannot do that.'); };
const int = (v: unknown, lo: number, hi: number, what: string, d?: number) => { if ((v === undefined || v === null || v === '') && d !== undefined) return d; const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new CrmError(400, `${what} must be a whole number from ${lo} to ${hi}.`); return n; };

/** Contacts this person may see (agents see their own and unassigned ones, like everywhere else in the CRM). */
async function visibleContactIds(a: Actor): Promise<string[] | null> {
  if (canSeeAll(a)) return null;
  return (await prisma.crmContact.findMany({ where: { orgId: a.orgId, deletedAt: null, ...visibleContacts(a) }, select: { id: true }, take: 20000 })).map((c) => c.id);
}

export interface StepInput { delayMinutes?: unknown; mode?: unknown; subject?: unknown; body?: unknown; instructions?: unknown; config?: unknown }
async function parseSteps(orgId: string, raw: unknown) {
  if (!Array.isArray(raw) || raw.length < 1) throw new CrmError(400, 'Add at least one step.');
  if (raw.length > LIMITS.maxSteps) throw new CrmError(400, `At most ${LIMITS.maxSteps} steps.`);
  const team = new Set((await prisma.membership.findMany({ where: { orgId, status: 'active', role: { not: 'viewer' } }, select: { userId: true } })).map((m) => m.userId));
  return Promise.all(raw.map(async (r, i) => {
    const x = r as StepInput;
    if (isMessage(String(x?.mode))) return messageStep(orgId, x, i);
    if (isAction(String(x?.mode))) return actionStep(x, i, team);
    const mode = x.mode === 'ai' ? 'ai' : 'template';
    const subject = cleanText(x.subject, LIMITS.subject) ?? '', body = typeof x.body === 'string' ? x.body.replace(/\r\n/g, '\n').trim().slice(0, LIMITS.body) : '';
    const instructions = cleanText(x.instructions, 600);
    if (mode === 'template' && (!subject || !body)) throw new CrmError(400, `Message ${i + 1} needs a subject and a body.`);
    if (mode === 'ai' && !instructions) throw new CrmError(400, `Message ${i + 1} needs instructions saying what it should achieve.`);
    const bad = unknownVars(`${subject}\n${body}`); if (bad.length) throw new CrmError(400, `Message ${i + 1} uses {{${bad[0]}}}, which does not exist. Use firstName, name, business, service, staffName or appointmentTime.`);
    return { position: i, delayMinutes: int(x.delayMinutes, 0, LIMITS.maxDelayDays * 1440, `The wait before message ${i + 1}`, 0), mode, subject: subject || '(drafted by AI)', body, instructions, config: undefined as object | undefined };
  }));
}

/** A WhatsApp or Telegram message: the business's own words, or on WhatsApp a template Meta approved. */
async function messageStep(orgId: string, x: StepInput, i: number) {
  const mode = String(x.mode) as Channel, n = i + 1, c = (x.config && typeof x.config === 'object' ? x.config : {}) as MessageConfig;
  const base = { position: i, delayMinutes: int(x.delayMinutes, 0, LIMITS.maxDelayDays * 1440, `The wait before step ${n}`, 0), mode: mode as string, instructions: null as string | null };
  const check = (text: string) => { const bad = unknownVars(text); if (bad.length) throw new CrmError(400, `Step ${n} uses {{${bad[0]}}}, which does not exist. Use firstName, name, business, service, staffName or appointmentTime.`); };
  if (mode === 'whatsapp' && c.templateId) {
    const params = (Array.isArray(c.params) ? c.params : []).map((p) => (typeof p === 'string' ? p.trim().slice(0, 300) : ''));
    const t = await usableTemplate(orgId, { templateId: String(c.templateId), params });
    if (!t) throw new CrmError(400, `Step ${n}: choose a template Meta has approved, and fill in every blank.`);
    if (params.some((p) => !p)) throw new CrmError(400, `Step ${n}: fill in every blank of the template.`);
    params.forEach(check);
    return { ...base, subject: `WhatsApp template: ${t.name}`.slice(0, LIMITS.subject), body: '', config: { templateId: t.id, params } as object | undefined };
  }
  const body = typeof x.body === 'string' ? x.body.replace(/\r\n/g, '\n').trim() : '';
  if (!body) throw new CrmError(400, `Step ${n}: write the message.`);
  if (body.length > LIMITS.message) throw new CrmError(400, `Step ${n}: keep the message under ${LIMITS.message} characters.`);
  check(body);
  return { ...base, subject: `${CHANNEL_NAME[mode]} message`, body, config: undefined as object | undefined };
}

/** Add a task, assign, or tell a colleague. */
function actionStep(x: StepInput, i: number, team: Set<string>) {
  const mode = String(x.mode) as 'task' | 'assign' | 'notify', c = (x.config && typeof x.config === 'object' ? x.config : {}) as ActionConfig, n = i + 1;
  const to = c.to ? String(c.to) : mode === 'assign' ? 'rule' : 'owner';
  if (!team.has(to) && to !== (mode === 'assign' ? 'rule' : 'owner')) throw new CrmError(400, `Step ${n}: choose someone on the team who can work with customers.`);
  const subject = cleanText(x.subject, LIMITS.subject) ?? '';
  if (mode === 'task' && !subject) throw new CrmError(400, `Step ${n}: say what the task is.`);
  if (mode === 'notify' && !subject) throw new CrmError(400, `Step ${n}: say what to tell them.`);
  const config = { to, ...(mode === 'task' ? { dueDays: c.dueDays === null ? null : int(c.dueDays, 0, 365, `Step ${n}: the days until it is due`, 1), priority: isPriority(c.priority) ? c.priority : 'normal' } : {}) };
  return { position: i, delayMinutes: int(x.delayMinutes, 0, LIMITS.maxDelayDays * 1440, `The wait before step ${n}`, 0), mode: mode as string, subject: subject || 'Assign', body: typeof x.body === 'string' ? x.body.trim().slice(0, LIMITS.body) : '', instructions: null as string | null, config: config as object | undefined };
}

/** `draft`: only while it has never been switched on, still asks a person before each message, and is unchanged since that moment (its updatedAt). Checked again in the write. */
export async function saveAutomation(a: Actor, id: string | null, p: Record<string, unknown>, o: { draft?: Date } = {}) {
  mgr(a);
  const existing = id ? await prisma.crmAutomation.findFirst({ where: { id, orgId: a.orgId } }) : null;
  if (id && !existing) throw new CrmError(404, 'Automation not found');
  const kind = (existing?.kind ?? p.kind) as Kind;
  if (!(KINDS as readonly string[]).includes(kind)) throw new CrmError(400, 'Unknown kind.');
  const name = cleanText(p.name, 120) ?? existing?.name; if (!name) throw new CrmError(400, 'Give it a name.');
  const trigger = (p.trigger ?? existing?.trigger) as string;
  if (!isTrigger(trigger) || !TRIGGERS[trigger].kinds.includes(kind)) throw new CrmError(400, 'That trigger is not available here.');
  const requireApproval = typeof p.requireApproval === 'boolean' ? p.requireApproval : existing?.requireApproval ?? true;
  if (requireApproval === false && existing?.requireApproval !== false && !atLeast(a.role, 'admin')) throw new CrmError(403, 'Only an owner or admin can let an automation send without approval.');
  const stopRaw = Array.isArray(p.stopOn) ? p.stopOn.map(String) : (existing?.stopOn as string[] | undefined) ?? [...PRESET_STOP[kind]];
  const stopOn = stopRaw.filter((s) => (STOP_RULES as readonly string[]).includes(s));
  const cond = (p.conditions && typeof p.conditions === 'object' ? p.conditions : (existing?.conditions ?? {})) as { sources?: unknown; serviceIds?: unknown; stageIds?: unknown };
  const conditions = { ...(Array.isArray(cond.sources) && cond.sources.length ? { sources: cond.sources.map(String).slice(0, 12) } : {}), ...(Array.isArray(cond.serviceIds) && cond.serviceIds.length ? { serviceIds: cond.serviceIds.map(String).slice(0, 30) } : {}), ...(trigger === 'deal_stage_changed' && Array.isArray(cond.stageIds) && cond.stageIds.length ? { stageIds: Array.from(new Set(cond.stageIds.map(String))).slice(0, 30) } : {}) };
  if (conditions.stageIds && (await prisma.crmStage.count({ where: { orgId: a.orgId, id: { in: conditions.stageIds } } })) !== conditions.stageIds.length) throw new CrmError(400, 'Unknown stage in the conditions.');
  if (conditions.serviceIds) { const n = await prisma.crmService.count({ where: { orgId: a.orgId, id: { in: conditions.serviceIds } } }); if (n !== conditions.serviceIds.length) throw new CrmError(400, 'Unknown service in the conditions.'); }
  const windowStart = int(p.windowStart, 0, 23, 'Send window start', existing?.windowStart ?? 9), windowEnd = int(p.windowEnd, 1, 24, 'Send window end', existing?.windowEnd ?? 17);
  if (windowEnd <= windowStart) throw new CrmError(400, 'The send window must end after it starts.');
  const data = {
    name, trigger, requireApproval, stopOn, conditions: conditions as object, windowStart, windowEnd,
    weekdaysOnly: typeof p.weekdaysOnly === 'boolean' ? p.weekdaysOnly : existing?.weekdaysOnly ?? true,
    inactiveDays: trigger === 'lead_inactive' ? int(p.inactiveDays, 1, 90, 'Days of silence', existing?.inactiveDays ?? 3) : null,
  };
  const steps = p.steps !== undefined ? await parseSteps(a.orgId, p.steps) : null;
  if (!existing && !steps) throw new CrmError(400, 'Add at least one step.');
  // An automation that is already on must not start emailing without a mailbox to send from.
  if (existing?.status === 'active' && steps) await needWaysOut(a.orgId, steps);
  return prisma.$transaction(async (tx) => {
    if (existing && o.draft && !(await tx.crmAutomation.updateMany({ where: { id: existing.id, status: 'draft', requireApproval: true, updatedAt: o.draft }, data: { status: 'draft' } })).count) throw new CrmError(409, CHANGED);
    const row = existing ? await tx.crmAutomation.update({ where: { id: existing.id }, data }) : await tx.crmAutomation.create({ data: { ...data, orgId: a.orgId, kind, status: 'draft', createdById: a.userId } });
    if (steps) { await tx.crmAutomationStep.deleteMany({ where: { automationId: row.id } }); await tx.crmAutomationStep.createMany({ data: steps.map((s) => ({ ...s, orgId: a.orgId, automationId: row.id })) }); }
    return tx.crmAutomation.findUniqueOrThrow({ where: { id: row.id }, include: { steps: { orderBy: { position: 'asc' } } } });
  });
}

const CHANGED = 'This automation has changed since you looked at it. Read it again first.';

/** Everything the steps send through must be connected before it is switched on. */
async function needWaysOut(orgId: string, steps: { mode: string }[]) {
  if (sendsEmail(steps)) await needMailbox(orgId);
  for (const c of channelsOf(steps)) if (!(await channelReady(orgId, c))) throw new CrmError(409, `Connect ${CHANNEL_NAME[c]} first: an owner or admin can do this in Integrations.`);
}
/** What the screen offers for message steps. */
export async function messageOptions(orgId: string) {
  const [whatsapp, telegram, templates] = await Promise.all([channelReady(orgId, 'whatsapp'), channelReady(orgId, 'telegram'), listOrgTemplates(orgId)]);
  return { whatsapp, telegram, templates: templates.filter((t) => t.sendable).map((t) => ({ id: t.id, name: t.name, language: t.language, body: t.body, variableCount: t.variableCount })) };
}

async function needMailbox(orgId: string) {
  const mb = await prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId, provider: 'mailbox' } }, select: { status: true } });
  if (mb?.status !== 'connected') throw new CrmError(409, "Connect the organization's shared mailbox first: an owner or admin can do this in Integrations. Automations never send from anywhere else.");
}

/** `seen`: the updatedAt the person decided on. If the automation was changed or switched since, nothing happens. */
export async function setAutomationStatus(a: Actor, id: string, action: 'activate' | 'pause' | 'archive', o: { seen?: Date } = {}) {
  mgr(a);
  const au = await prisma.crmAutomation.findFirst({ where: { id, orgId: a.orgId }, include: { steps: true } });
  if (!au) throw new CrmError(404, 'Automation not found');
  const set = async (data: Prisma.CrmAutomationUpdateManyMutationInput) => { if (!(await prisma.crmAutomation.updateMany({ where: { id, ...(o.seen ? { updatedAt: o.seen } : {}) }, data })).count) throw new CrmError(409, CHANGED); };
  if (action === 'activate') {
    if (!au.steps.length) throw new CrmError(400, 'Add at least one step first.');
    await needWaysOut(a.orgId, au.steps);
    await set({ status: 'active', activatedAt: au.activatedAt ?? new Date() });
  } else if (action === 'pause') {
    await set({ status: 'paused' });
  } else {
    await set({ status: 'archived' });
    const now = new Date();
    await prisma.crmAutomationRun.updateMany({ where: { automationId: id, status: { in: ['active', 'paused'] } }, data: { status: 'stopped', stopReason: 'automation_archived', endedAt: now, nextAt: null } });
    await prisma.crmAutomationSend.updateMany({ where: { orgId: a.orgId, status: { in: ['pending_approval', 'scheduled'] }, run: { automationId: id } }, data: { status: 'skipped', skipReason: 'automation_archived' } });
  }
  return prisma.crmAutomation.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: { position: 'asc' } } } });
}

export async function deleteAutomation(a: Actor, id: string) {
  mgr(a);
  const au = await prisma.crmAutomation.findFirst({ where: { id, orgId: a.orgId }, select: { id: true } });
  if (!au) throw new CrmError(404, 'Automation not found');
  if (await prisma.crmAutomationRun.count({ where: { automationId: id } })) throw new CrmError(409, 'It has already run for customers, so it is kept for the record. Archive it instead.');
  await prisma.crmAutomation.delete({ where: { id } });
}

export async function listAutomations(orgId: string, kind?: string) {
  const rows = await prisma.crmAutomation.findMany({ where: { orgId, ...(kind ? { kind } : {}), status: { not: 'archived' } }, orderBy: { createdAt: 'desc' }, include: { steps: { orderBy: { position: 'asc' } } } });
  return withCounts(orgId, rows);
}
async function withCounts<T extends { id: string }>(orgId: string, rows: T[]) {
  const ids = rows.map((r) => r.id);
  const [active, sent] = ids.length ? await Promise.all([
    prisma.crmAutomationRun.groupBy({ by: ['automationId'], where: { automationId: { in: ids }, status: { in: ['active', 'paused'] } }, _count: true }),
    prisma.crmAutomationSend.findMany({ where: { orgId, status: 'sent', sentAt: { gt: new Date(Date.now() - 30 * 86_400_000) }, run: { automationId: { in: ids } } }, select: { run: { select: { automationId: true } } } }),
  ]) : [[], []];
  const act = new Map(active.map((g) => [g.automationId, g._count])); const snt = new Map<string, number>();
  for (const s of sent) snt.set(s.run.automationId, (snt.get(s.run.automationId) ?? 0) + 1);
  return rows.map((r) => ({ ...r, activeRuns: act.get(r.id) ?? 0, sentLast30d: snt.get(r.id) ?? 0 }));
}

export async function getAutomation(orgId: string, id: string) {
  const r = await prisma.crmAutomation.findFirst({ where: { id, orgId }, include: { steps: { orderBy: { position: 'asc' } } } });
  if (!r) throw new CrmError(404, 'Automation not found');
  return r;
}

/** One automation with its counts and, unless it is on, what switching it on would set going. */
export async function automationDetail(orgId: string, id: string) {
  const [r] = await withCounts(orgId, [await getAutomation(orgId, id)]);
  if (r.status === 'active' || r.status === 'archived') return { ...r, switchOn: null };
  const open = { automationId: id, status: 'active' }, taken = r.trigger === 'lead_inactive' ? (await prisma.crmAutomationRun.findMany({ where: { automationId: id }, distinct: ['refKey'], select: { refKey: true }, take: 20_000 })).map((x) => x.refKey) : [];
  const [problem, existingLeads, continuing, approved] = await Promise.all([
    needWaysOut(orgId, r.steps).then(() => null, (e) => { if (e instanceof CrmError) return e.message; throw e; }),
    r.trigger === 'lead_inactive' ? quietLeads(r, new Date()).then((where) => prisma.crmLead.count({ where: { AND: [where, { id: { notIn: taken } }] } })) : 0,
    prisma.crmAutomationRun.count({ where: open }),
    prisma.crmAutomationSend.count({ where: { orgId, status: 'scheduled', run: open } }),
  ]);
  return { ...r, switchOn: { problem, existingLeads, continuing, approved } };
}

const nameMap = async (orgId: string, ids: string[]) => new Map((await prisma.crmContact.findMany({ where: { orgId, id: { in: Array.from(new Set(ids)) } }, select: { id: true, name: true, email: true } })).map((c) => [c.id, c]));

export async function listRuns(a: Actor, f: { automationId?: string; status?: string; contactId?: string; kind?: string; limit?: number }) {
  const vis = await visibleContactIds(a);
  const where: Prisma.CrmAutomationRunWhereInput = { orgId: a.orgId, ...(f.automationId ? { automationId: f.automationId } : {}), ...(f.status === 'open' ? { status: { in: ['active', 'paused'] } } : f.status ? { status: f.status } : {}), ...(f.contactId ? { contactId: f.contactId } : {}), ...(f.kind ? { automation: { kind: f.kind } } : {}), ...(vis ? { contactId: f.contactId ? (vis.includes(f.contactId) ? f.contactId : '-') : { in: vis } } : {}) };
  const rows = await prisma.crmAutomationRun.findMany({ where, orderBy: { enrolledAt: 'desc' }, take: Math.min(200, f.limit ?? 100), include: { automation: { select: { name: true, kind: true } }, sends: { orderBy: { stepPosition: 'asc' }, select: { id: true, stepPosition: true, status: true, subject: true, sentAt: true, skipReason: true, aiDrafted: true } } } });
  const names = await nameMap(a.orgId, rows.map((r) => r.contactId));
  return rows.map((r) => ({ ...r, contact: names.get(r.contactId) ?? null }));
}

export async function listApprovals(a: Actor, kind?: string) {
  const vis = await visibleContactIds(a);
  const rows = await prisma.crmAutomationSend.findMany({ where: { orgId: a.orgId, status: 'pending_approval', ...(kind ? { run: { automation: { kind } } } : {}), ...(vis ? { contactId: { in: vis } } : {}) }, orderBy: { createdAt: 'asc' }, take: 100, include: { run: { select: { automation: { select: { name: true, kind: true } } } } } });
  const names = await nameMap(a.orgId, rows.map((r) => r.contactId));
  return rows.map((r) => ({ id: r.id, runId: r.runId, contactId: r.contactId, contact: names.get(r.contactId) ?? null, automation: r.run.automation.name, kind: r.run.automation.kind, toEmail: r.toEmail, channel: r.channel, template: !!r.payload, subject: r.subject, body: r.body, aiDrafted: r.aiDrafted, stepPosition: r.stepPosition, warning: r.error, createdAt: r.createdAt }));
}

async function loadRun(a: Actor, id: string) {
  const run = await prisma.crmAutomationRun.findFirst({ where: { id, orgId: a.orgId } });
  if (!run) throw new CrmError(404, 'Not found');
  const vis = await visibleContactIds(a); if (vis && !vis.includes(run.contactId)) throw new CrmError(404, 'Not found');
  return run;
}

export async function runAction(a: Actor, id: string, action: 'pause' | 'resume' | 'cancel' | 'replied') {
  agentUp(a);
  const run = await loadRun(a, id);
  if (!['active', 'paused'].includes(run.status)) throw new CrmError(409, 'This one has already ended.');
  const end = async (reason: string) => { const now = new Date(); await prisma.crmAutomationRun.update({ where: { id }, data: { status: 'stopped', stopReason: reason, endedAt: now, nextAt: null } }); await prisma.crmAutomationSend.updateMany({ where: { runId: id, status: { in: ['pending_approval', 'scheduled'] } }, data: { status: 'skipped', skipReason: reason } }); };
  if (action === 'pause') await prisma.crmAutomationRun.update({ where: { id }, data: { status: 'paused' } });
  else if (action === 'resume') await prisma.crmAutomationRun.update({ where: { id }, data: { status: 'active', ...(run.nextAt && run.nextAt < new Date() ? { nextAt: new Date() } : {}) } });
  else if (action === 'cancel') await end('cancelled_by_staff');
  else if (action === 'replied') { await logInteraction(prisma, { orgId: a.orgId, contactId: run.contactId, leadId: run.leadId, kind: 'reply', summary: 'Marked as replied by your team. Automated follow-ups stopped.', actorId: a.userId }); await end('replied'); }
  return prisma.crmAutomationRun.findUniqueOrThrow({ where: { id } });
}

export async function enrolManually(a: Actor, automationId: string, contactId: string) {
  agentUp(a);
  const au = await prisma.crmAutomation.findFirst({ where: { id: automationId, orgId: a.orgId }, include: { steps: { orderBy: { position: 'asc' } } } });
  if (!au) throw new CrmError(404, 'Automation not found');
  if (au.status !== 'active') throw new CrmError(409, 'Switch the automation on first.');
  const vis = await visibleContactIds(a); if (vis && !vis.includes(contactId)) throw new CrmError(404, 'Contact not found');
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId: a.orgId, deletedAt: null }, select: { email: true, emailOptOutAt: true } });
  if (!c) throw new CrmError(404, 'Contact not found');
  const channels = channelsOf(au.steps);
  const noEmail = !!c.emailOptOutAt || (!!c.email && await isOptedOut({ orgId: a.orgId }, c.email));
  if (channels.length && !(sendsEmail(au.steps) && c.email && !noEmail)) {
    const ways = await Promise.all(channels.map((ch) => findRoute(a.orgId, contactId, ch, { template: true })));
    if (ways.every((w) => w.why === 'no_chat' || w.why === 'opted_out' || w.why === 'blocked')) throw new CrmError(409, ways.some((w) => w.why !== 'no_chat') ? 'This contact asked for no automatic messages there.' : `This contact has not written to you on ${channels.map((ch) => CHANNEL_NAME[ch]).join(' or ')}.`);
  }
  if (!channels.length && sendsEmail(au.steps) && !c.email) throw new CrmError(409, 'This contact has no email address.');
  if (!channels.length && sendsEmail(au.steps) && (c.emailOptOutAt || await isOptedOut({ orgId: a.orgId }, c.email!))) throw new CrmError(409, 'This contact unsubscribed from automated email.');
  const lead = await prisma.crmLead.findFirst({ where: { orgId: a.orgId, contactId, deletedAt: null, status: { in: ['new', 'contacted', 'qualified'] } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  const run = await enrol(au, { contactId, leadId: lead?.id ?? null }, { refKey: `manual:${Date.now().toString(36)}`, enrolledById: a.userId });
  if (!run) throw new CrmError(409, 'They are already in this automation.');
  await logInteraction(prisma, { orgId: a.orgId, contactId, leadId: lead?.id, kind: 'automation', summary: `Added to the automation "${au.name}" by hand.`, actorId: a.userId, refType: 'automation', refId: au.id });
  return run;
}

/** A person looks at a drafted message and approves it (optionally edited) or rejects it. Approving sends it at once if the send window is open. */
export async function decideSend(a: Actor, sendId: string, d: { action: 'approve' | 'reject'; subject?: unknown; body?: unknown }) {
  agentUp(a);
  const s = await prisma.crmAutomationSend.findFirst({ where: { id: sendId, orgId: a.orgId } });
  if (!s) throw new CrmError(404, 'Not found');
  const vis = await visibleContactIds(a); if (vis && !vis.includes(s.contactId)) throw new CrmError(404, 'Not found');
  if (s.status !== 'pending_approval') throw new CrmError(409, 'That message is no longer waiting for approval.');
  const run = await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: s.runId } });
  if (d.action === 'reject') {
    await prisma.crmAutomationSend.updateMany({ where: { id: s.id, status: 'pending_approval' }, data: { status: 'skipped', skipReason: 'rejected', approvedById: a.userId, approvedAt: new Date() } });
    const au = await prisma.crmAutomation.findUnique({ where: { id: run.automationId }, include: { steps: true } });
    if (au && (run.status === 'active' || run.status === 'paused') && au.steps.length) { const next = [...au.steps].sort((x, y) => x.position - y.position).find((x) => x.position > run.currentStep); if (next) await prisma.crmAutomationRun.update({ where: { id: run.id }, data: { currentStep: next.position, nextAt: new Date(Date.now() + next.delayMinutes * 60_000) } }); else await prisma.crmAutomationRun.update({ where: { id: run.id }, data: { status: 'completed', endedAt: new Date(), nextAt: null } }); }
    return { status: 'skipped' as const };
  }
  // An approved template goes out word for word, so it cannot be edited here. A chat message has no subject.
  const subject = d.subject !== undefined && !s.channel ? cleanText(d.subject, LIMITS.subject) : s.subject, body = d.body !== undefined && !s.payload ? String(d.body).replace(/\r\n/g, '\n').trim().slice(0, s.channel ? LIMITS.message : LIMITS.body) : s.body;
  if (!subject || !body) throw new CrmError(400, 'A message needs a subject and a body.');
  if (/\{\{/.test(subject + body)) throw new CrmError(400, 'Replace the {{placeholders}} before approving.');
  const upd = await prisma.crmAutomationSend.updateMany({ where: { id: s.id, status: 'pending_approval' }, data: { status: 'scheduled', subject, body, approvedById: a.userId, approvedAt: new Date() } });
  if (!upd.count) throw new CrmError(409, 'That message is no longer waiting for approval.');
  const r = await deliverSend(s.id).catch(() => 'held' as const);
  return { status: r === 'sent' ? ('sent' as const) : ('scheduled' as const) };
}

/** What a customer has agreed to on each channel. */
export async function contactChoices(orgId: string, contactId: string) {
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId }, select: { email: true, emailOptOutAt: true } });
  const elsewhere = !!c?.email && !c.emailOptOutAt && (await isOptedOut({ orgId }, c.email)); // unsubscribed from a campaign
  const [whatsapp, telegram] = await Promise.all([chatChoice(orgId, contactId, 'whatsapp'), chatChoice(orgId, contactId, 'telegram')]);
  return { email: { off: !!c?.emailOptOutAt || elsewhere, since: c?.emailOptOutAt ?? null, byCustomer: elsewhere, known: !!c?.email }, whatsapp, telegram };
}

export async function setContactOptOut(a: Actor, contactId: string, optedOut: boolean, channel: Channel | 'email' = 'email') {
  agentUp(a);
  if (!optedOut && !atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can switch automatic messages back on for someone who said no.');
  const vis = await visibleContactIds(a); if (vis && !vis.includes(contactId)) throw new CrmError(404, 'Contact not found');
  if (!(await prisma.crmContact.count({ where: { id: contactId, orgId: a.orgId, deletedAt: null } }))) throw new CrmError(404, 'Contact not found');
  if (channel === 'email') await setEmailOptOut(a.orgId, contactId, optedOut, a.userId, 'staff');
  else await setChatChoice(a.orgId, contactId, channel, optedOut, a.userId);
}

export async function automationSummary(orgId: string) {
  const [active, pending, sent30, runs] = await Promise.all([
    prisma.crmAutomation.count({ where: { orgId, status: 'active' } }),
    prisma.crmAutomationSend.count({ where: { orgId, status: 'pending_approval' } }),
    prisma.crmAutomationSend.count({ where: { orgId, status: 'sent', sentAt: { gt: new Date(Date.now() - 30 * 86_400_000) } } }),
    prisma.crmAutomationRun.count({ where: { orgId, status: { in: ['active', 'paused'] } } }),
  ]);
  const mb = await prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId, provider: 'mailbox' } }, select: { status: true } });
  return { activeAutomations: active, pendingApprovals: pending, sentLast30d: sent30, openRuns: runs, mailboxConnected: mb?.status === 'connected' };
}
