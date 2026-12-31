import { prisma } from '@/lib/prisma';
import { dedupeKeys, mergeItem, primaryKey, sanitizeItem, type ListItemInput } from './leadLists';
import { atLeast, type Role } from '@/lib/org/roles';
import { personalOrgIdOf, readOnly, type OwnerScope } from '@/lib/org/scope';

export const MAX_ITEMS_PER_CALL = 500;
export const MAX_ITEMS_PER_LIST = 20_000;
export const nameKeyOf = (n: string) => n.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);

/** The organization lists belong to: the active one, else the user's personal one. Null means the workspace is not ready. */
export const listOrgId = async (scope: OwnerScope, userId: string) => scope.orgId ?? (await personalOrgIdOf(userId));
export const mayWrite = (scope: Pick<OwnerScope, 'role'>) => !readOnly(scope);
/** Deleting a whole list is for managers and above; with no role (organization reads off) the creator may. */
export const mayDeleteList = (scope: Pick<OwnerScope, 'role'>, createdById: string, userId: string) => (scope.role ? atLeast(scope.role as Role, 'manager') : createdById === userId);

export async function findList(orgId: string, id: string) {
  return prisma.leadList.findFirst({ where: { id, orgId } });
}

/** The organization's lists, newest change first, with how many prospects each holds. */
export const allLists = (orgId: string) => prisma.leadList.findMany({ where: { orgId }, orderBy: { updatedAt: 'desc' }, take: 200, include: { _count: { select: { items: true } } } });

/** Makes a list. A name already used in this organization is not made again: `existing` says which list has it. */
export async function createList(orgId: string, userId: string, name: string, description: string | null): Promise<{ list: { id: string; name: string } } | { existing: { id: string; name: string } | null }> {
  const nameKey = nameKeyOf(name), find = () => prisma.leadList.findFirst({ where: { orgId, nameKey }, select: { id: true, name: true } });
  const existing = await find();
  if (existing) return { existing };
  try { return { list: await prisma.leadList.create({ data: { orgId, createdById: userId, name, nameKey, description } }) }; }
  catch (e) { if ((e as { code?: string }).code === 'P2002') return { existing: await find() }; throw e; }
}

/** One page of a list's prospects. */
export async function listItems(orgId: string, listId: string, p: { q?: string; skip: number; take: number }) {
  const q = p.q;
  const where = { listId, orgId, ...(q ? { OR: [{ name: { contains: q } }, { company: { contains: q } }, { email: { contains: q } }, { title: { contains: q } }] } : {}) };
  const [total, items] = await Promise.all([
    prisma.leadListItem.count({ where }),
    prisma.leadListItem.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: p.skip, take: p.take }),
  ]);
  return { total, items };
}
export const touchList = (id: string) => prisma.leadList.update({ where: { id }, data: { updatedAt: new Date() } });

type Row = ListItemInput & { id: string };
const toInput = (r: Record<string, unknown>): Row => r as unknown as Row;

/**
 * Adds prospects to a list. A record that matches one already there (same LinkedIn URL, email, source id, or domain/name) is merged into it,
 * never duplicated. Safe to repeat. Returns what happened to each kind of input.
 */
export async function addItems(orgId: string, listId: string, userId: string, raw: unknown[]) {
  const result = { added: 0, merged: 0, skipped: 0, overLimit: 0 };
  const items: ListItemInput[] = [];
  for (const r of raw.slice(0, MAX_ITEMS_PER_CALL)) { const s = sanitizeItem(r); if (s) items.push(s); else result.skipped++; }
  if (!items.length) return result;

  const allKeys = Array.from(new Set(items.flatMap(dedupeKeys)));
  const emails = Array.from(new Set(items.map((i) => i.email).filter((e): e is string => !!e)));
  const linkedins = Array.from(new Set(items.map((i) => i.linkedinUrl).filter((e): e is string => !!e)));
  const found = (await prisma.leadListItem.findMany({
    where: { listId, orgId, OR: [{ dedupeKey: { in: allKeys } }, ...(emails.length ? [{ email: { in: emails } }] : []), ...(linkedins.length ? [{ linkedinUrl: { in: linkedins } }] : [])] },
  })) as unknown as Array<Record<string, unknown>>;
  const byKey = new Map<string, Row>();
  const rows = found.map(toInput);
  const index = (r: Row) => { for (const k of [...dedupeKeys(r), String((r as unknown as { dedupeKey: string }).dedupeKey)]) byKey.set(k, r); };
  rows.forEach(index);
  let count = await prisma.leadListItem.count({ where: { listId } });

  for (const item of items) {
    const hit = dedupeKeys(item).map((k) => byKey.get(k)).find(Boolean);
    if (hit) {
      const merged = mergeItem(hit, item);
      await prisma.leadListItem.update({ where: { id: hit.id }, data: { title: merged.title ?? null, company: merged.company ?? null, domain: merged.domain ?? null, website: merged.website ?? null, email: merged.email ?? null, emailStatus: merged.emailStatus ?? null, emailBasis: merged.emailBasis ?? null, phone: merged.phone ?? null, address: merged.address ?? null, linkedinUrl: merged.linkedinUrl ?? null, sourceRef: merged.sourceRef ?? null } });
      Object.assign(hit, merged); index(hit);
      result.merged++;
      continue;
    }
    if (count >= MAX_ITEMS_PER_LIST) { result.overLimit++; continue; }
    let created: Row;
    try { created = (await prisma.leadListItem.create({ data: { listId, orgId, addedById: userId, dedupeKey: primaryKey(item), ...item } })) as unknown as Row; }
    catch (e) { if ((e as { code?: string }).code === 'P2002') { result.merged++; continue; } throw e; } // a parallel request saved the same prospect first
    index({ ...item, id: created.id, ...(created as object) } as Row);
    count++; result.added++;
  }
  return result;
}
