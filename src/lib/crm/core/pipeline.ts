/**
 * Sales pipelines: configurable stages, and opportunities moving through them. History is written to the customer's timeline,
 * so there is one record of what happened. A salesperson who is not a manager sees their own and unassigned opportunities,
 * for customers they may see.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { visibleContacts, type Actor, CrmError, canSeeAll, canWrite, logInteraction } from './service';
import { cleanText, isSource, OPEN_LEAD_STATUSES } from './normalize';
import { notifyAssigned } from './notify';
import { todayBounds } from './today';
import { dateKey, wallOf } from '../scheduling/time';

export const STAGE_KINDS = ['open', 'won', 'lost'] as const;
const DEFAULT_STAGES: [string, string][] = [['New', 'open'], ['Contacted', 'open'], ['Proposal', 'open'], ['Negotiation', 'open'], ['Won', 'won'], ['Lost', 'lost']];
const MAX_PIPELINES = 10, MAX_STAGES = 15;

const contactVis = visibleContacts;
export const opportunityScope = (a: Actor): Prisma.CrmOpportunityWhereInput => ({
  orgId: a.orgId, deletedAt: null, contact: { deletedAt: null, ...contactVis(a) },
  ...(canSeeAll(a) ? {} : { AND: [{ OR: [{ assigneeId: null }, { assigneeId: a.userId }] }] }),
});
const manage = (a: Actor) => { if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can change pipelines.'); };
const write = (a: Actor) => { if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.'); };
const unique = (e: unknown) => (e as { code?: string })?.code === 'P2002';
const stagesOf = { stages: { orderBy: { position: 'asc' as const } } };

// ── Pipelines and stages ─────────────────────────────────────────────────────────────────────────────────────────────

async function makePipeline(orgId: string, name: string, currency: string, position: number) {
  return prisma.crmPipeline.create({ data: { orgId, name, currency, position, stages: { create: DEFAULT_STAGES.map(([n, kind], i) => ({ orgId, name: n, kind, position: i })) } }, include: stagesOf });
}

/** An organization starts with one ordinary pipeline, which it can rename and reshape. */
export async function listPipelines(a: Actor) {
  const find = () => prisma.crmPipeline.findMany({ where: { orgId: a.orgId, archivedAt: null }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: stagesOf });
  const rows = await find();
  if (rows.length) return rows;
  await makePipeline(a.orgId, 'Sales', 'USD', 0).catch((e) => { if (!unique(e)) throw e; });
  return find();
}

async function loadPipeline(a: Actor, id: string) {
  const p = await prisma.crmPipeline.findFirst({ where: { id, orgId: a.orgId, archivedAt: null }, include: stagesOf });
  if (!p) throw new CrmError(404, 'Pipeline not found');
  return p;
}

export async function savePipeline(a: Actor, id: string | null, p: { name?: unknown; currency?: unknown }) {
  manage(a);
  const name = cleanText(p.name, 80);
  const currency = p.currency === undefined ? undefined : String(p.currency).trim().toUpperCase();
  if (currency !== undefined && !/^[A-Z]{3}$/.test(currency)) throw new CrmError(400, 'Use a three-letter currency code, such as USD or NGN.');
  try {
    if (id) {
      await loadPipeline(a, id);
      return await prisma.crmPipeline.update({ where: { id }, data: { ...(name ? { name } : {}), ...(currency ? { currency } : {}) }, include: stagesOf });
    }
    if (!name) throw new CrmError(400, 'Give the pipeline a name.');
    const count = await prisma.crmPipeline.count({ where: { orgId: a.orgId, archivedAt: null } });
    if (count >= MAX_PIPELINES) throw new CrmError(409, `You can have up to ${MAX_PIPELINES} pipelines.`);
    return await makePipeline(a.orgId, name, currency ?? 'USD', count);
  } catch (e) { if (unique(e)) throw new CrmError(409, 'A pipeline with that name already exists, possibly an archived one.'); throw e; }
}

export async function archivePipeline(a: Actor, id: string) {
  manage(a);
  await loadPipeline(a, id);
  if ((await prisma.crmPipeline.count({ where: { orgId: a.orgId, archivedAt: null } })) <= 1) throw new CrmError(409, 'Keep at least one pipeline.');
  if (await prisma.crmOpportunity.count({ where: { pipelineId: id, deletedAt: null, status: 'open' } })) throw new CrmError(409, 'Move or close its open opportunities first.');
  await prisma.crmPipeline.update({ where: { id }, data: { archivedAt: new Date() } });
}

export async function saveStage(a: Actor, pipelineId: string, stageId: string | null, p: { name?: unknown; kind?: unknown; probability?: unknown }) {
  manage(a);
  const pipe = await loadPipeline(a, pipelineId);
  const name = cleanText(p.name, 60);
  const kind = STAGE_KINDS.find((k) => k === p.kind);
  if (p.kind !== undefined && !kind) throw new CrmError(400, 'Unknown stage type.');
  let probability: number | null | undefined;
  if (p.probability !== undefined) {
    probability = p.probability === null || p.probability === '' ? null : Number(p.probability);
    if (probability !== null && (!Number.isInteger(probability) || probability < 0 || probability > 100)) throw new CrmError(400, 'The chance of winning is a whole number from 0 to 100.');
  }
  if (stageId) {
    const s = pipe.stages.find((x) => x.id === stageId);
    if (!s) throw new CrmError(404, 'Stage not found');
    if (kind && kind !== s.kind) {
      if (pipe.stages.filter((x) => x.kind === s.kind).length <= 1) throw new CrmError(409, `A pipeline needs at least one "${s.kind}" stage.`);
      if (await prisma.crmOpportunity.count({ where: { stageId, deletedAt: null } })) throw new CrmError(409, 'Move the opportunities out of this stage before changing its type.');
    }
    return prisma.crmStage.update({ where: { id: stageId }, data: { ...(name ? { name } : {}), ...(kind ? { kind } : {}), ...(probability !== undefined ? { probability } : {}) } });
  }
  if (!name) throw new CrmError(400, 'Give the stage a name.');
  if (pipe.stages.length >= MAX_STAGES) throw new CrmError(409, `A pipeline can have up to ${MAX_STAGES} stages.`);
  return prisma.crmStage.create({ data: { orgId: a.orgId, pipelineId, name, kind: kind ?? 'open', probability: probability ?? null, position: (pipe.stages[pipe.stages.length - 1]?.position ?? -1) + 1 } });
}

export async function moveStage(a: Actor, pipelineId: string, stageId: string, direction: unknown) {
  manage(a);
  const pipe = await loadPipeline(a, pipelineId);
  const order = pipe.stages.map((s) => s.id);
  const i = order.indexOf(stageId), j = direction === 'up' ? i - 1 : i + 1;
  if (i < 0) throw new CrmError(404, 'Stage not found');
  if (j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  await prisma.$transaction(order.map((id, position) => prisma.crmStage.update({ where: { id }, data: { position } })));
}

export async function deleteStage(a: Actor, pipelineId: string, stageId: string) {
  manage(a);
  const pipe = await loadPipeline(a, pipelineId);
  const s = pipe.stages.find((x) => x.id === stageId);
  if (!s) throw new CrmError(404, 'Stage not found');
  if (pipe.stages.filter((x) => x.kind === s.kind).length <= 1) throw new CrmError(409, `A pipeline needs at least one "${s.kind}" stage.`);
  if (await prisma.crmOpportunity.count({ where: { stageId, deletedAt: null } })) throw new CrmError(409, 'Move the opportunities out of this stage first.');
  // Removed opportunities still point at a stage, so they are moved to the first one left.
  const other = pipe.stages.find((x) => x.id !== stageId)!;
  await prisma.$transaction([prisma.crmOpportunity.updateMany({ where: { stageId }, data: { stageId: other.id } }), prisma.crmStage.delete({ where: { id: stageId } })]);
}

// ── Opportunities ────────────────────────────────────────────────────────────────────────────────────────────────────

const withContact = { contact: { select: { id: true, name: true, email: true, phone: true } } } as const;
type Row = Prisma.CrmOpportunityGetPayload<{ include: typeof withContact }>;

/** Adds company names and turns money into numbers. */
export async function present(orgId: string, rows: Row[]) {
  const ids = Array.from(new Set(rows.map((r) => r.companyId).filter((x): x is string => !!x)));
  const names = new Map((ids.length ? await prisma.crmCompany.findMany({ where: { orgId, id: { in: ids }, deletedAt: null }, select: { id: true, name: true } }) : []).map((c) => [c.id, c.name]));
  return rows.map((r) => ({ ...r, value: r.value === null ? null : Number(r.value), companyName: r.companyId ? names.get(r.companyId) ?? null : null }));
}

const MONTHS_AHEAD = 6;
export interface ForecastRow { key: string; count: number; value: number; /** Null when none of these stages has a chance of winning set. */ weighted: number | null; noChance: number; noValue: number }
/**
 * Open opportunities by the month they are expected to close, each counted at its stage's own chance of winning. Only the percentages the
 * organization set are used: an opportunity in a stage without one is counted, but left out of the estimate and reported as such.
 */
export async function forecast(a: Actor, f: OppFilter) {
  const pipelines = await listPipelines(a), pipeline = pipelines.find((p) => p.id === f.pipelineId) ?? pipelines[0];
  const chance = new Map(pipeline.stages.map((s) => [s.id, s.probability]));
  const opps = await prisma.crmOpportunity.findMany({ where: { AND: [...oppFilters(a, f, pipeline.id), { status: 'open' }] }, select: { value: true, stageId: true, expectedCloseAt: true }, take: 50_000 });
  const { tz } = await todayBounds(a.orgId), w = wallOf(new Date(), tz), today = dateKey(w.y, w.m, w.d);
  const months = Array.from({ length: MONTHS_AHEAD }, (_, i) => { const k = w.m - 1 + i; return `${w.y + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`; });
  const rows = new Map<string, ForecastRow>(['overdue', ...months, 'later', 'undated'].map((key) => [key, { key, count: 0, value: 0, weighted: null, noChance: 0, noValue: 0 }]));
  const unset = new Set<string>(); // stages that hold open deals but have no chance of winning set
  for (const o of opps) {
    const day = o.expectedCloseAt?.toISOString().slice(0, 10); // a calendar date, kept at noon UTC
    const r = rows.get(!day ? 'undated' : day < today ? 'overdue' : months.includes(day.slice(0, 7)) ? day.slice(0, 7) : 'later')!, p = chance.get(o.stageId) ?? null;
    r.count++;
    if (p === null) { r.noChance++; unset.add(o.stageId); }
    if (o.value === null) { r.noValue++; continue; }
    r.value += Number(o.value);
    if (p !== null) r.weighted = (r.weighted ?? 0) + (Number(o.value) * p) / 100;
  }
  const list = Array.from(rows.values()).map((r) => ({ ...r, value: Math.round(r.value * 100) / 100, weighted: r.weighted === null ? null : Math.round(r.weighted * 100) / 100 }));
  const sum = (k: 'count' | 'value' | 'noChance' | 'noValue') => list.reduce((t, r) => t + r[k], 0), est = list.filter((r) => r.weighted !== null);
  return { pipelineId: pipeline.id, currency: pipeline.currency, rows: list, total: { count: sum('count'), value: sum('value'), noChance: sum('noChance'), noValue: sum('noValue'), weighted: est.length ? est.reduce((t, r) => t + r.weighted!, 0) : null }, unset: pipeline.stages.filter((s) => unset.has(s.id)).map((s) => s.name) };
}

export interface OppFilter { pipelineId?: string; q?: string; assignee?: string; status?: string; source?: string; contactId?: string }

function oppFilters(a: Actor, f: OppFilter, pipelineId: string): Prisma.CrmOpportunityWhereInput[] {
  const q = f.q?.trim(), and: Prisma.CrmOpportunityWhereInput[] = [opportunityScope(a), { pipelineId }];
  if (f.assignee === 'me') and.push({ assigneeId: a.userId }); else if (f.assignee === 'none') and.push({ assigneeId: null }); else if (f.assignee) and.push({ assigneeId: f.assignee });
  if (f.source && isSource(f.source)) and.push({ source: f.source });
  if (f.contactId) and.push({ contactId: f.contactId });
  if (q) and.push({ OR: [{ title: { contains: q } }, { contact: { OR: [{ name: { contains: q } }, { email: { contains: q } }] } }] });
  return and;
}

/** The board and list for one pipeline, with totals that follow the same filters (except status, so won and lost stay countable). */
export async function listOpportunities(a: Actor, f: OppFilter) {
  const pipelines = await listPipelines(a);
  const pipeline = pipelines.find((p) => p.id === f.pipelineId) ?? pipelines[0];
  const and = oppFilters(a, f, pipeline.id);
  const status = STAGE_KINDS.find((k) => k === f.status);
  const [rows, grouped] = await Promise.all([
    prisma.crmOpportunity.findMany({ where: { AND: [...and, ...(status ? [{ status }] : [])] }, include: withContact, orderBy: [{ expectedCloseAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], take: 500 }),
    prisma.crmOpportunity.groupBy({ by: ['stageId', 'status'], where: { AND: and }, _count: { _all: true }, _sum: { value: true } }),
  ]);
  const total = (s: string) => grouped.filter((g) => g.status === s).reduce((t, g) => ({ count: t.count + g._count._all, value: t.value + Number(g._sum.value ?? 0) }), { count: 0, value: 0 });
  const won = total('won'), lost = total('lost');
  return {
    pipelines, pipelineId: pipeline.id, opportunities: await present(a.orgId, rows),
    summary: {
      open: total('open'), won, lost,
      winRate: won.count + lost.count ? Math.round((won.count / (won.count + lost.count)) * 100) : null, // null: nothing has closed yet
      byStage: Object.fromEntries(grouped.map((g) => [g.stageId, { count: g._count._all, value: Number(g._sum.value ?? 0) }])),
    },
  };
}

async function load(a: Actor, id: string) {
  const o = await prisma.crmOpportunity.findFirst({ where: { AND: [{ id }, opportunityScope(a)] }, include: { ...withContact, stage: true, pipeline: { include: stagesOf } } });
  if (!o) throw new CrmError(404, 'Opportunity not found');
  return o;
}

export async function getOpportunity(a: Actor, id: string) {
  const o = await load(a, id);
  const [[opportunity], history, tasks, companies, stages] = await Promise.all([
    present(a.orgId, [o]),
    prisma.crmInteraction.findMany({ where: { orgId: a.orgId, refType: 'opportunity', refId: id }, orderBy: { occurredAt: 'desc' }, take: 50, select: { id: true, kind: true, summary: true, occurredAt: true, actorId: true } }),
    prisma.crmContactTask.findMany({ where: { orgId: a.orgId, opportunityId: id }, orderBy: [{ doneAt: 'asc' }, { dueAt: 'asc' }], take: 50 }),
    prisma.crmContactCompany.findMany({ where: { contactId: o.contactId, company: { orgId: a.orgId, deletedAt: null } }, select: { company: { select: { id: true, name: true } } } }),
    prisma.crmStageChange.findMany({ where: { orgId: a.orgId, opportunityId: id }, orderBy: { at: 'asc' }, take: 200, select: { toName: true, toKind: true, at: true } }),
  ]);
  const now = Date.now();
  const time = stages.map((s, i) => ({ stage: s.toName, kind: s.toKind, at: s.at, days: s.toKind !== 'open' ? null : Math.round((((stages[i + 1]?.at.getTime() ?? now) - s.at.getTime()) / 86_400_000) * 10) / 10 }));
  return { opportunity, history, tasks, companies: companies.map((c) => c.company), stageTimes: time };
}

function money(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 999_999_999_999) throw new CrmError(400, 'The value must be a number of zero or more.');
  return Math.round(n * 100) / 100;
}
function date(v: unknown): Date | null {
  if (!v) return null;
  const d = new Date(String(v));
  if (isNaN(d.getTime())) throw new CrmError(400, 'That date does not look right.');
  return d;
}
async function owner(a: Actor, v: unknown): Promise<string | null> {
  if (!v) return null;
  const id = String(v);
  if (!canSeeAll(a) && id !== a.userId) throw new CrmError(403, 'You can only assign to yourself.');
  if (!(await prisma.membership.findFirst({ where: { orgId: a.orgId, userId: id, status: 'active' }, select: { id: true } }))) throw new CrmError(400, 'That person is not in this organization.');
  return id;
}
/** The company must be one this customer belongs to. */
async function companyOf(a: Actor, contactId: string, v: unknown): Promise<string | null> {
  if (!v) return null;
  const link = await prisma.crmContactCompany.findFirst({ where: { contactId, companyId: String(v), company: { orgId: a.orgId, deletedAt: null } }, select: { companyId: true } });
  if (!link) throw new CrmError(400, 'Add the customer to that company first.');
  return link.companyId;
}

interface WonEffects { contactStatus?: string; leadStatus?: string }

/** A sale makes the person a customer and closes the enquiry it came from. What it changed is kept, so a win recorded by mistake can be undone. */
async function onWon(a: Actor, o: { id: string; contactId: string; leadId: string | null }) {
  const [contact, lead] = await Promise.all([
    prisma.crmContact.findFirst({ where: { id: o.contactId, orgId: a.orgId }, select: { status: true } }),
    o.leadId ? prisma.crmLead.findFirst({ where: { id: o.leadId, orgId: a.orgId }, select: { status: true } }) : null,
  ]);
  const done: WonEffects = {};
  if (contact && contact.status !== 'customer') { await prisma.crmContact.update({ where: { id: o.contactId }, data: { status: 'customer', convertedAt: new Date() } }); done.contactStatus = contact.status; }
  if (lead && (OPEN_LEAD_STATUSES as readonly string[]).includes(lead.status)) { await prisma.crmLead.update({ where: { id: o.leadId! }, data: { status: 'converted', convertedAt: new Date() } }); done.leadStatus = lead.status; }
  await prisma.crmOpportunity.update({ where: { id: o.id }, data: { wonEffects: done as object } });
}

/** The win was a mistake: put back what it changed, unless another sale stands or someone has changed it since. */
async function undoWon(a: Actor, o: { id: string; contactId: string; leadId: string | null; wonEffects: unknown }) {
  const did = (o.wonEffects ?? {}) as WonEffects;
  if (did.contactStatus && !(await prisma.crmOpportunity.count({ where: { orgId: a.orgId, contactId: o.contactId, id: { not: o.id }, status: 'won', deletedAt: null } }))) {
    const r = await prisma.crmContact.updateMany({ where: { id: o.contactId, orgId: a.orgId, status: 'customer' }, data: { status: did.contactStatus, convertedAt: null } });
    if (r.count) await logInteraction(prisma, { orgId: a.orgId, contactId: o.contactId, kind: 'system', summary: 'No longer marked as a customer: the sale that made them one was reopened', actorId: a.userId });
  }
  if (did.leadStatus && o.leadId) await prisma.crmLead.updateMany({ where: { id: o.leadId, orgId: a.orgId, status: 'converted' }, data: { status: did.leadStatus, convertedAt: null } });
  await prisma.crmOpportunity.update({ where: { id: o.id }, data: { wonEffects: Prisma.DbNull } });
}

const reasonFor = (kind: string, v: unknown) => { const r = cleanText(v, 300); if (kind === 'lost' && !r) throw new CrmError(400, 'Say why it was lost.'); return kind === 'lost' ? r : null; };
/** Starts any automation listening for this. Every move has its own key, so moving again later counts again; a win or a loss counts once per opportunity. */
const automate = (a: Actor, o: { id: string; contactId: string; leadId: string | null }, kind: string, changeId: string) => void import('../automation/engine').then(async (m) => {
  const ref = { contactId: o.contactId, leadId: o.leadId, opportunityId: o.id };
  await m.fireTrigger(a.orgId, 'deal_stage_changed', { ...ref, refKey: `move:${changeId}` });
  if (kind !== 'open') await m.fireTrigger(a.orgId, kind === 'won' ? 'deal_won' : 'deal_lost', { ...ref, refKey: `${kind}:${o.id}` });
}).catch(() => null);

export interface OppInput { contactId?: unknown; title?: unknown; value?: unknown; pipelineId?: unknown; stageId?: unknown; assigneeId?: unknown; expectedCloseAt?: unknown; companyId?: unknown; leadId?: unknown; source?: unknown; lostReason?: unknown;
  /** One opportunity per enquiry: when it already has one, that one is returned instead of a second being made. */ once?: boolean }

export async function createOpportunity(a: Actor, p: OppInput): Promise<{ id: string; existed?: boolean }> {
  write(a);
  const title = cleanText(p.title, 160);
  if (!title) throw new CrmError(400, 'Name the opportunity, for example what they want to buy.');
  const contact = await prisma.crmContact.findFirst({ where: { id: String(p.contactId ?? ''), orgId: a.orgId, deletedAt: null, ...contactVis(a) }, select: { id: true, source: true, companies: { orderBy: { isPrimary: 'desc' }, take: 1, select: { companyId: true } } } });
  if (!contact) throw new CrmError(404, 'Contact not found');
  const pipelines = await listPipelines(a);
  const pipeline = p.pipelineId ? pipelines.find((x) => x.id === p.pipelineId) : pipelines[0];
  if (!pipeline) throw new CrmError(404, 'Pipeline not found');
  const stage = p.stageId ? pipeline.stages.find((s) => s.id === p.stageId) : pipeline.stages.find((s) => s.kind === 'open');
  if (!stage) throw new CrmError(404, 'Stage not found');
  let lead: { id: string; source: string } | null = null;
  if (p.leadId) {
    lead = await prisma.crmLead.findFirst({ where: { id: String(p.leadId), orgId: a.orgId, contactId: contact.id, deletedAt: null }, select: { id: true, source: true } });
    if (!lead) throw new CrmError(400, 'That enquiry does not belong to this customer.');
  }
  const companyId = p.companyId !== undefined ? await companyOf(a, contact.id, p.companyId) : contact.companies[0]?.companyId ?? null;
  const source = [p.source, lead?.source, contact.source].find((x) => isSource(x)) as string | undefined;
  const lostReason = reasonFor(stage.kind, p.lostReason);
  const data = {
      orgId: a.orgId, pipelineId: pipeline.id, stageId: stage.id, contactId: contact.id, companyId, leadId: lead?.id ?? null, title, value: money(p.value),
      // A salesperson's own opportunity is theirs unless they say otherwise.
      assigneeId: p.assigneeId !== undefined ? await owner(a, p.assigneeId) : a.userId,
      expectedCloseAt: date(p.expectedCloseAt), source: source ?? 'manual', status: stage.kind, closedAt: stage.kind === 'open' ? null : new Date(), createdById: a.userId, lostReason,
  };
  const made = await prisma.$transaction(async (tx) => {
    if (p.once && lead) {
      // The lock comes first, so two clicks at the same moment take turns and the second sees what the first made.
      await tx.$queryRaw`SELECT id FROM CrmLead WHERE id = ${lead.id} FOR UPDATE`;
      const had = await tx.crmOpportunity.findFirst({ where: { orgId: a.orgId, leadId: lead.id, deletedAt: null }, orderBy: { createdAt: 'desc' } });
      if (had) return { o: had, changeId: null };
    }
    const o = await tx.crmOpportunity.create({ data });
    const c = await tx.crmStageChange.create({ data: { orgId: a.orgId, opportunityId: o.id, pipelineId: pipeline.id, toStageId: stage.id, toName: stage.name, toKind: stage.kind, lostReason, actorId: a.userId, at: o.createdAt } });
    return { o, changeId: c.id };
  });
  const o = made.o;
  if (!made.changeId) {
    if (!canSeeAll(a) && o.assigneeId && o.assigneeId !== a.userId) throw new CrmError(409, 'A colleague already has an opportunity for this enquiry.');
    return { id: o.id, existed: true };
  }
  await logInteraction(prisma, { orgId: a.orgId, contactId: contact.id, leadId: o.leadId, kind: 'status_change', summary: `Opportunity added: ${title} (${stage.name})`, actorId: a.userId, refType: 'opportunity', refId: o.id });
  if (stage.kind === 'won') await onWon(a, o);
  await notifyAssigned(a.orgId, o.assigneeId, a.userId, { id: `deal:${o.id}`, label: title, href: `/crm/pipeline/${o.id}`, at: o.createdAt });
  if (stage.kind !== 'open') automate(a, o, stage.kind, made.changeId);
  return o;
}

/** One click on an enquiry: an opportunity filled in from what is already known about it. Clicking again opens the same one. */
export async function opportunityFromLead(a: Actor, leadId: string) {
  write(a);
  const lead = await prisma.crmLead.findFirst({ where: { id: leadId, orgId: a.orgId, deletedAt: null, contact: { deletedAt: null, ...contactVis(a) } }, include: { contact: { select: { id: true, name: true, email: true, phone: true, assigneeId: true } } } });
  if (!lead) throw new CrmError(404, 'Lead not found');
  // Whoever is looking after the enquiry keeps it, if they are still here and the person clicking may give it to them.
  const keeper = canSeeAll(a) ? lead.assigneeId ?? lead.contact.assigneeId : null;
  const here = keeper ? await prisma.membership.findFirst({ where: { orgId: a.orgId, userId: keeper, status: 'active', role: { not: 'viewer' } }, select: { id: true } }) : null;
  const c = lead.contact;
  return createOpportunity(a, { contactId: c.id, leadId: lead.id, title: lead.service ?? `Enquiry from ${c.name || c.email || c.phone || 'a customer'}`, assigneeId: here ? keeper : a.userId, once: true });
}

export async function updateOpportunity(a: Actor, id: string, p: OppInput) {
  write(a);
  const o = await load(a, id);
  const data: Prisma.CrmOpportunityUncheckedUpdateInput = {};
  if (p.title !== undefined) { const t = cleanText(p.title, 160); if (!t) throw new CrmError(400, 'Name the opportunity.'); data.title = t; }
  if (p.value !== undefined) data.value = money(p.value);
  if (p.expectedCloseAt !== undefined) data.expectedCloseAt = date(p.expectedCloseAt);
  if (p.assigneeId !== undefined) data.assigneeId = await owner(a, p.assigneeId);
  if (p.companyId !== undefined) data.companyId = await companyOf(a, o.contactId, p.companyId);
  if (p.lostReason !== undefined && (p.stageId === undefined || p.stageId === o.stageId)) data.lostReason = reasonFor(o.status, p.lostReason);
  let moved: { id: string; pipelineId: string; name: string; kind: string } | null = null;
  if (p.stageId !== undefined && p.stageId !== o.stageId) {
    const stage = await prisma.crmStage.findFirst({ where: { id: String(p.stageId), orgId: a.orgId, pipeline: { archivedAt: null } } });
    if (!stage) throw new CrmError(404, 'Stage not found');
    moved = stage;
    Object.assign(data, { stageId: stage.id, pipelineId: stage.pipelineId, status: stage.kind, closedAt: stage.kind === 'open' ? null : new Date(), lostReason: reasonFor(stage.kind, p.lostReason ?? (o.status === 'lost' ? o.lostReason : null)) });
  }
  const { updated, changeId } = await prisma.$transaction(async (tx) => {
    if (moved) {
      // Only from the stage we read: two people moving it at once must not leave two moves in the history.
      const r = await tx.crmOpportunity.updateMany({ where: { id, stageId: o.stageId }, data });
      if (!r.count) throw new CrmError(409, 'Someone else has just moved it. Refresh and try again.');
    } else await tx.crmOpportunity.update({ where: { id }, data });
    const c = moved ? await tx.crmStageChange.create({ data: { orgId: a.orgId, opportunityId: id, pipelineId: moved.pipelineId, fromStageId: o.stageId, fromName: o.stage.name, toStageId: moved.id, toName: moved.name, toKind: moved.kind, lostReason: moved.kind === 'lost' ? (data.lostReason as string) : null, actorId: a.userId } }) : null;
    return { updated: await tx.crmOpportunity.findUniqueOrThrow({ where: { id } }), changeId: c?.id };
  });
  if (updated.assigneeId !== o.assigneeId) await notifyAssigned(a.orgId, updated.assigneeId, a.userId, { id: `deal:${id}`, label: updated.title, href: `/crm/pipeline/${id}`, at: updated.updatedAt });
  if (moved && changeId) {
    await logInteraction(prisma, { orgId: a.orgId, contactId: o.contactId, leadId: o.leadId, kind: 'status_change', summary: `${String(data.title ?? o.title)}: ${o.stage.name} → ${moved.name}${moved.kind === 'lost' ? ` (${updated.lostReason})` : ''}`, actorId: a.userId, refType: 'opportunity', refId: id });
    if (o.status === 'won' && moved.kind !== 'won') await undoWon(a, o);
    if (moved.kind === 'won' && o.status !== 'won') await onWon(a, o);
    automate(a, o, moved.kind, changeId);
  }
  return { id };
}

export async function deleteOpportunity(a: Actor, id: string) {
  manage(a);
  const o = await load(a, id);
  await prisma.crmOpportunity.update({ where: { id }, data: { deletedAt: new Date() } });
  await logInteraction(prisma, { orgId: a.orgId, contactId: o.contactId, leadId: o.leadId, kind: 'status_change', summary: `Opportunity removed: ${o.title}`, actorId: a.userId, refType: 'opportunity', refId: id });
}

/** Open opportunities for a set of customers, or a company: used on their records. */
export async function relatedOpportunities(a: Actor, where: Prisma.CrmOpportunityWhereInput) {
  const rows = await prisma.crmOpportunity.findMany({ where: { AND: [opportunityScope(a), where] }, include: { ...withContact, stage: { select: { name: true } }, pipeline: { select: { currency: true } } }, orderBy: { createdAt: 'desc' }, take: 50 });
  return rows.map((r) => ({ id: r.id, title: r.title, value: r.value === null ? null : Number(r.value), currency: r.pipeline.currency, stage: r.stage.name, status: r.status, contactId: r.contactId, leadId: r.leadId }));
}

/** Open value per currency, for the overview. Currencies are never added together. */
export async function openPipeline(a: Actor) {
  const rows = await prisma.crmOpportunity.findMany({ where: { AND: [opportunityScope(a), { status: 'open', pipeline: { archivedAt: null } }] }, select: { value: true, pipeline: { select: { currency: true } } }, take: 20000 });
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.pipeline.currency, (by.get(r.pipeline.currency) ?? 0) + Number(r.value ?? 0));
  return { count: rows.length, values: Array.from(by, ([currency, value]) => ({ currency, value })) };
}
