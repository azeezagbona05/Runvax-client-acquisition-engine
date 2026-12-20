import type { KnowledgeFact, KnowledgeSource, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { OwnerScope } from '@/lib/org/scope';
import { can, isRole, type Action } from '@/lib/org/roles';
import { KnowledgeAccessError, listPages, parseConfig, refOf } from './manage';
import { assessReadiness, reconcileFacts, summariseKnowledge } from './process';
import { conflictKeyOf, FACT_TYPES, type FactType } from './facts';
import { loadWebsiteSource } from './store';

/**
 * What the owner reviews after a website is read: what was learned, what disagrees (both versions, with their sources), what failed,
 * and the owner's own facts. Everything is reached through the caller's OwnerScope and role. Manual facts are never changed by the
 * website: only an authorised person, explicitly, through the functions below.
 */
function need(scope: Pick<OwnerScope, 'role'>, action: Action) {
  if (scope.role !== null && (!isRole(scope.role) || !can(scope.role, action))) throw new KnowledgeAccessError('You do not have permission to do that.', 403);
}
/** Facts have no userId: a legacy fact (no orgId) is owned through its source. */
export const factWhere = (scope: Pick<OwnerScope, 'orgId' | 'create'>): Prisma.KnowledgeFactWhereInput => (scope.orgId
  ? { OR: [{ orgId: scope.orgId }, { orgId: null, source: { is: { userId: scope.create.userId } } }] }
  : { orgId: null, source: { is: { userId: scope.create.userId } } });
const textOf = (v: unknown) => String((v as { text?: unknown } | null)?.text ?? '');

export interface ConflictSide { factId: string; origin: string; status: string; text: string; sourceUrl: string | null; sourceName: string }
export interface Conflict { key: string; type: string; subject: string | null; sides: ConflictSide[] }

/** Groups of facts that share a key and disagree, each side with where it came from. Open ones only (a side still "needs_review"). */
export async function openConflicts(scope: OwnerScope): Promise<Conflict[]> {
  const flagged = await prisma.knowledgeFact.findMany({ where: { AND: [factWhere(scope), { status: 'needs_review', conflictKey: { not: null } }] }, select: { conflictKey: true }, take: 200 });
  const keys = Array.from(new Set(flagged.map((f) => f.conflictKey as string))).slice(0, 25);
  if (!keys.length) return [];
  const rows = await prisma.knowledgeFact.findMany({ where: { AND: [factWhere(scope), { conflictKey: { in: keys }, status: { not: 'overridden' } }] }, include: { source: { select: { name: true } } }, orderBy: [{ origin: 'desc' }, { createdAt: 'asc' }], take: 400 });
  const out = new Map<string, Conflict>();
  for (const f of rows) {
    const c = out.get(f.conflictKey!) ?? { key: f.conflictKey!, type: f.type, subject: f.subject, sides: [] as ConflictSide[] };
    const text = textOf(f.value); if (c.sides.some((s) => s.origin === f.origin && s.text.toLowerCase() === text.toLowerCase())) continue; // the same website value on several pages is one side
    c.sides.push({ factId: f.id, origin: f.origin, status: f.status, text, sourceUrl: f.sourceUrl, sourceName: f.source.name }); out.set(f.conflictKey!, c);
  }
  return Array.from(out.values()).filter((c) => c.sides.length > 1).map((c) => ({ ...c, sides: [...c.sides].sort((a, b) => Number(b.origin === 'manual') - Number(a.origin === 'manual')) }));
}

export async function reviewSource(scope: OwnerScope, id: string) {
  need(scope, 'knowledge.read');
  const s = await loadWebsiteSource(scope, id); if (!s) throw new KnowledgeAccessError('Website not found.', 404);
  const ref = refOf(s);
  const [readiness, learned, conflicts, problems, manual] = await Promise.all([
    assessReadiness(ref), summariseKnowledge(ref), openConflicts(scope),
    listPages(scope, id, { take: 500 }).then((p) => p.filter((x) => ['failed', 'robots_blocked', 'gone', 'insufficient', 'deferred'].includes(x.status) || x.excluded)),
    manualFacts(scope),
  ]);
  return { readiness, learned, conflicts, problems, manual, config: parseConfig(s.config) };
}

export async function manualFacts(scope: OwnerScope) {
  const rows = await prisma.knowledgeFact.findMany({ where: { AND: [factWhere(scope), { origin: 'manual', status: { not: 'overridden' } }] }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, type: true, subject: true, value: true, sourceId: true } });
  return rows.map((f) => ({ id: f.id, type: f.type, subject: f.subject, text: textOf(f.value), sourceId: f.sourceId }));
}

/** The one source that holds the owner's own facts. Created on first use. */
export async function manualFactSource(scope: OwnerScope): Promise<KnowledgeSource> {
  const found = await prisma.knowledgeSource.findFirst({ where: { AND: [{ kind: 'text', name: MANUAL_NAME }, scope.where as Prisma.KnowledgeSourceWhereInput] } });
  return found ?? prisma.knowledgeSource.create({ data: { userId: scope.create.userId, orgId: scope.create.orgId, kind: 'text', name: MANUAL_NAME, status: 'ready', meta: { facts: true } } });
}
export const MANUAL_NAME = 'Business details you entered';

export async function addManualFact(scope: OwnerScope, input: { type: string; subject?: string | null; text: string }): Promise<{ id: string; sourceId: string }> {
  need(scope, 'knowledge.manage');
  if (!(FACT_TYPES as readonly string[]).includes(input.type)) throw new KnowledgeAccessError('Choose what kind of detail this is.');
  const text = String(input.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 400); if (text.length < 2) throw new KnowledgeAccessError('Write the detail the receptionist should use.');
  const subject = input.subject ? String(input.subject).replace(/\s+/g, ' ').trim().slice(0, 160) || null : null;
  const src = await manualFactSource(scope);
  const f = await prisma.knowledgeFact.create({ data: { sourceId: src.id, orgId: src.orgId, type: input.type, subject, value: { text }, evidence: text.slice(0, 600), origin: 'manual', status: 'active', conflictKey: conflictKeyOf(input.type as FactType, subject) } });
  await reconcileFacts(refOf(src));
  return { id: f.id, sourceId: src.id };
}

async function loadFact(scope: OwnerScope, id: string): Promise<KnowledgeFact & { source: KnowledgeSource }> {
  const f = await prisma.knowledgeFact.findFirst({ where: { AND: [{ id }, factWhere(scope)] }, include: { source: true } });
  if (!f) throw new KnowledgeAccessError('Detail not found.', 404); return f;
}

/** Changes the wording of a fact. A website fact becomes "edited" (the owner's version, kept across rescans); a manual fact is simply updated. */
export async function editFact(scope: OwnerScope, id: string, rawText: string): Promise<void> {
  need(scope, 'knowledge.manage'); const f = await loadFact(scope, id);
  const text = String(rawText ?? '').replace(/\s+/g, ' ').trim().slice(0, 400); if (text.length < 2) throw new KnowledgeAccessError('Write the detail the receptionist should use.');
  await prisma.knowledgeFact.update({ where: { id: f.id }, data: { value: { ...(f.value as object), text, amount: undefined }, status: f.origin === 'manual' ? f.status : 'edited' } });
  await reconcileFacts(refOf(f.source));
}

/** Stops the receptionist using a website fact. (Manual facts are removed with removeManualFact.) */
export async function dismissFact(scope: OwnerScope, id: string): Promise<void> {
  need(scope, 'knowledge.manage'); const f = await loadFact(scope, id);
  if (f.origin === 'manual') throw new KnowledgeAccessError('Your own details are removed, not dismissed.');
  await prisma.knowledgeFact.update({ where: { id: f.id }, data: { status: 'overridden' } });
}

export async function removeManualFact(scope: OwnerScope, id: string): Promise<void> {
  need(scope, 'knowledge.manage'); const f = await loadFact(scope, id);
  if (f.origin !== 'manual') throw new KnowledgeAccessError('Only details you entered yourself can be removed here.');
  await prisma.knowledgeFact.delete({ where: { id: f.id } }); await reconcileFacts(refOf(f.source));
}

/**
 * Settles a conflict on purpose: the chosen side is used, every other side with the same key stops being used. Choosing a website side
 * over a manual one is allowed, but only here, by an authorised person, and the manual fact is kept (as "overridden") rather than deleted.
 */
export async function resolveConflict(scope: OwnerScope, key: string, keepFactId: string): Promise<{ kept: string; set: number }> {
  need(scope, 'knowledge.manage'); const keep = await loadFact(scope, keepFactId);
  if (keep.conflictKey !== key) throw new KnowledgeAccessError('That detail is not part of this disagreement.', 400);
  const others = await prisma.knowledgeFact.findMany({ where: { AND: [factWhere(scope), { conflictKey: key, id: { not: keep.id }, status: { not: 'overridden' } }] }, select: { id: true, type: true, subject: true, value: true } });
  const sameValue = (o: { value: unknown }) => textOf(o.value).toLowerCase() === textOf(keep.value).toLowerCase();
  const toOverride = others.filter((o) => !sameValue(o)).map((o) => o.id); const alsoKeep = others.filter(sameValue).map((o) => o.id);
  await prisma.$transaction([
    prisma.knowledgeFact.update({ where: { id: keep.id }, data: { status: keep.origin === 'manual' ? 'active' : 'edited' } }),
    ...(alsoKeep.length ? [prisma.knowledgeFact.updateMany({ where: { id: { in: alsoKeep } }, data: { status: 'edited' } })] : []),
    ...(toOverride.length ? [prisma.knowledgeFact.updateMany({ where: { id: { in: toOverride } }, data: { status: 'overridden' } })] : []),
  ]);
  return { kept: keep.id, set: toOverride.length };
}
