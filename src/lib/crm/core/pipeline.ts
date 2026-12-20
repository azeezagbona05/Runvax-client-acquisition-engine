/**
 * Sales pipelines: configurable stages, and opportunities moving through them. History is written to the customer's timeline,
 * so there is one record of what happened. A salesperson who is not a manager sees their own and unassigned opportunities,
 * for customers they may see.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { type Actor, CrmError, canSeeAll, canWrite, logInteraction } from './service';
import { cleanText, isSource, OPEN_LEAD_STATUSES } from './normalize';

export const STAGE_KINDS = ['open', 'won', 'lost'] as const;
const DEFAULT_STAGES: [string, string][] = [['New', 'open'], ['Contacted', 'open'], ['Proposal', 'open'], ['Negotiation', 'open'], ['Won', 'won'], ['Lost', 'lost']];
const MAX_PIPELINES = 10, MAX_STAGES = 15;

const contactVis = (a: Actor): Prisma.CrmContactWhereInput => (canSeeAll(a) ? {} : { OR: [{ assigneeId: null }, { assigneeId: a.userId }] });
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

export async function saveStage(a: Actor, pipelineId: string, stageId: string | null, p: { name?: unknown; kind?: unknown }) {
  manage(a);
  const pipe = await loadPipeline(a, pipelineId);
  const name = cleanText(p.name, 60);
  const kind = STAGE_KINDS.find((k) => k === p.kind);
  if (p.kind !== undefined && !kind) throw new CrmError(400, 'Unknown stage type.');
  if (stageId) {
    const s = pipe.stages.find((x) => x.id === stageId);
    if (!s) throw new CrmError(404, 'Stage not found');
    if (kind && kind !== s.kind) {
      if (pipe.stages.filter((x) => x.kind === s.kind).length <= 1) throw new CrmError(409, `A pipeline needs at least one "${s.kind}" stage.`);
      if (await prisma.crmOpportunity.count({ where: { stageId, deletedAt: null } })) throw new CrmError(409, 'Move the opportunities out of this stage before changing its type.');
    }
    return prisma.crmStage.update({ where: { id: stageId }, data: { ...(name ? { name } : {}), ...(kind ? { kind } : {}) } });
  }
  if (!name) throw new CrmError(400, 'Give the stage a name.');
  if (pipe.stages.length >= MAX_STAGES) throw new CrmError(409, `A pipeline can have up to ${MAX_STAGES} stages.`);
  return prisma.crmStage.create({ data: { orgId: a.orgId, pipelineId, name, kind: kind ?? 'open', position: (pipe.stages[pipe.stages.length - 1]?.position ?? -1) + 1 } });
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

export interface OppFilter { pipelineId?: string; q?: string; assignee?: string; status?: string; source?: string; contactId?: string }

/** The board and list for one pipeline, with totals that follow the same filters (except status, so won and lost stay countable). */
export async function listOpportunities(a: Actor, f: OppFilter) {
  const pipelines = await listPipelines(a);
  const pipeline = pipelines.find((p) => p.id === f.pipelineId) ?? pipelines[0];
  const q = f.q?.trim();
  const and: Prisma.CrmOpportunityWhereInput[] = [opportunityScope(a), { pipelineId: pipeline.id }];
  if (f.assignee === 'me') and.push({ assigneeId: a.userId }); else if (f.assignee === 'none') and.push({ assigneeId: null }); else if (f.assignee) and.push({ assigneeId: f.assignee });
  if (f.source && isSource(f.source)) and.push({ source: f.source });
  if (f.contactId) and.push({ contactId: f.contactId });
  if (q) and.push({ OR: [{ title: { contains: q } }, { contact: { OR: [{ name: { contains: q } }, { email: { contains: q } }] } }] });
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
  const [[opportunity], history, tasks, companies] = await Promise.all([
    present(a.orgId, [o]),
    prisma.crmInteraction.findMany({ where: { orgId: a.orgId, refType: 'opportunity', refId: id }, orderBy: { occurredAt: 'desc' }, take: 50, select: { id: true, kind: true, summary: true, occurredAt: true, actorId: true } }),
    prisma.crmContactTask.findMany({ where: { orgId: a.orgId, opportunityId: id }, orderBy: [{ doneAt: 'asc' }, { dueAt: 'asc' }], take: 50 }),
    prisma.crmContactCompany.findMany({ where: { contactId: o.contactId, company: { orgId: a.orgId, deletedAt: null } }, select: { company: { select: { id: true, name: true } } } }),
  ]);
  return { opportunity, history, tasks, companies: companies.map((c) => c.company) };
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

/** A sale makes the person a customer and closes the enquiry it came from. */
async function onWon(a: Actor, o: { contactId: string; leadId: string | null }) {
  await prisma.crmContact.updateMany({ where: { id: o.contactId, orgId: a.orgId, status: { not: 'customer' } }, data: { status: 'customer', convertedAt: new Date() } });
  if (o.leadId) await prisma.crmLead.updateMany({ where: { id: o.leadId, orgId: a.orgId, status: { in: [...OPEN_LEAD_STATUSES] } }, data: { status: 'converted', convertedAt: new Date() } });
}

export interface OppInput { contactId?: unknown; title?: unknown; value?: unknown; pipelineId?: unknown; stageId?: unknown; assigneeId?: unknown; expectedCloseAt?: unknown; companyId?: unknown; leadId?: unknown; source?: unknown; lostReason?: unknown }

export async function createOpportunity(a: Actor, p: OppInput) {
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
  const o = await prisma.crmOpportunity.create({
    data: {
      orgId: a.orgId, pipelineId: pipeline.id, stageId: stage.id, contactId: contact.id, companyId, leadId: lead?.id ?? null, title, value: money(p.value),
      // A salesperson's own opportunity is theirs unless they say otherwise.
      assigneeId: p.assigneeId !== undefined ? await owner(a, p.assigneeId) : a.userId,
      expectedCloseAt: date(p.expectedCloseAt), source: source ?? 'manual', status: stage.kind, closedAt: stage.kind === 'open' ? null : new Date(), createdById: a.userId,
    },
  });
  await logInteraction(prisma, { orgId: a.orgId, contactId: contact.id, leadId: o.leadId, kind: 'status_change', summary: `Opportunity added: ${title} (${stage.name})`, actorId: a.userId, refType: 'opportunity', refId: o.id });
  if (stage.kind === 'won') await onWon(a, o);
  return o;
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
  if (p.lostReason !== undefined) data.lostReason = cleanText(p.lostReason, 300);
  let moved: { name: string; kind: string } | null = null;
  if (p.stageId !== undefined && p.stageId !== o.stageId) {
    const stage = await prisma.crmStage.findFirst({ where: { id: String(p.stageId), orgId: a.orgId, pipeline: { archivedAt: null } } });
    if (!stage) throw new CrmError(404, 'Stage not found');
    moved = stage;
    Object.assign(data, { stageId: stage.id, pipelineId: stage.pipelineId, status: stage.kind, closedAt: stage.kind === 'open' ? null : new Date(), ...(stage.kind === 'lost' ? {} : { lostReason: null }) });
  }
  await prisma.crmOpportunity.update({ where: { id }, data });
  if (moved) {
    await logInteraction(prisma, { orgId: a.orgId, contactId: o.contactId, leadId: o.leadId, kind: 'status_change', summary: `${String(data.title ?? o.title)}: ${o.stage.name} → ${moved.name}`, actorId: a.userId, refType: 'opportunity', refId: id });
    if (moved.kind === 'won') await onWon(a, o);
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
  return rows.map((r) => ({ id: r.id, title: r.title, value: r.value === null ? null : Number(r.value), currency: r.pipeline.currency, stage: r.stage.name, status: r.status, contactId: r.contactId }));
}

/** Open value per currency, for the overview. Currencies are never added together. */
export async function openPipeline(a: Actor) {
  const rows = await prisma.crmOpportunity.findMany({ where: { AND: [opportunityScope(a), { status: 'open', pipeline: { archivedAt: null } }] }, select: { value: true, pipeline: { select: { currency: true } } }, take: 20000 });
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.pipeline.currency, (by.get(r.pipeline.currency) ?? 0) + Number(r.value ?? 0));
  return { count: rows.length, values: Array.from(by, ([currency, value]) => ({ currency, value })) };
}
