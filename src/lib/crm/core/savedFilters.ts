/** Named sets of list filters: private, or shared with the organization. A filter only chooses; what each person may see is still decided by the list itself. */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { canWrite, CrmError, type Actor } from './service';
import { cleanText } from './normalize';

/** The filters each list has. Anything else sent is refused, so a filter reopens exactly as it was saved. */
const KEYS = {
  leads: ['q', 'status', 'source', 'assignee', 'priority', 'tag', 'sort'],
  contacts: ['q', 'view', 'assignee', 'tag', 'sort'],
  tasks: ['q', 'view', 'assignee', 'priority'],
  opportunities: ['q', 'pipelineId', 'view', 'assignee', 'source', 'status'],
} as const;
type Entity = keyof typeof KEYS;
const MAX = 50;
const entityOf = (v: unknown): Entity => { if (typeof v === 'string' && v in KEYS) return v as Entity; throw new CrmError(400, 'Unknown list.'); };
const manager = (a: Actor) => atLeast(a.role, 'manager');

function cleanQuery(entity: Entity, raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CrmError(400, 'Choose some filters first.');
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!(KEYS[entity] as readonly string[]).includes(k)) throw new CrmError(400, `"${k.slice(0, 30)}" is not a filter on this list.`);
    if (typeof v !== 'string' || v.length > 200) throw new CrmError(400, 'One of the filters does not look right.');
    if (v) out[k] = v;
  }
  return out;
}

export async function listSavedFilters(a: Actor, entity: unknown) {
  const rows = await prisma.crmSavedFilter.findMany({ where: { orgId: a.orgId, entity: entityOf(entity), OR: [{ userId: a.userId }, { shared: true }] }, orderBy: [{ name: 'asc' }, { createdAt: 'asc' }] });
  return rows
    .filter((r) => manager(a) || (r.query as { view?: string }).view !== 'archived' || r.entity !== 'contacts') // that view is for managers
    .map((r) => ({ id: r.id, name: r.name, query: r.query as Record<string, string>, shared: r.shared, mine: r.userId === a.userId, canChange: r.userId === a.userId || (r.shared && manager(a)) }));
}

/** Saving again under the same name replaces the person's own filter. */
export async function saveFilter(a: Actor, p: { entity?: unknown; name?: unknown; query?: unknown; shared?: unknown }) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const entity = entityOf(p.entity), name = cleanText(p.name, 60), shared = p.shared === true;
  if (!name) throw new CrmError(400, 'Give the filter a name.');
  if (shared && !manager(a)) throw new CrmError(403, 'Only managers and above can share a filter with the team.');
  const query = cleanQuery(entity, p.query) as Prisma.InputJsonObject, key = { orgId_userId_entity_name: { orgId: a.orgId, userId: a.userId, entity, name } };
  if (!(await prisma.crmSavedFilter.findUnique({ where: key, select: { id: true } })) && (await prisma.crmSavedFilter.count({ where: { orgId: a.orgId, userId: a.userId } })) >= MAX) throw new CrmError(409, `You can save up to ${MAX} filters. Remove one first.`);
  return prisma.crmSavedFilter.upsert({ where: key, create: { orgId: a.orgId, userId: a.userId, entity, name, query, shared }, update: { query, shared }, select: { id: true, name: true, shared: true } });
}

/** A person removes their own; a manager can also remove one that is shared. */
export async function deleteFilter(a: Actor, id: unknown) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const r = await prisma.crmSavedFilter.deleteMany({ where: { id: String(id ?? ''), orgId: a.orgId, OR: [{ userId: a.userId }, ...(manager(a) ? [{ shared: true }] : [])] } });
  if (!r.count) throw new CrmError(404, 'Filter not found');
}
