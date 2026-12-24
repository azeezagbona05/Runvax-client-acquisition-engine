import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ACTORS, ACTOR_LABEL, CATEGORIES, categoryOf, isCategory, labelOf } from '@/lib/audit/catalog';
import { redact } from '@/lib/audit/redact';

export const EXPORT_CAP = 5000;
const asDate = (s: unknown, end = false) => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null; const d = new Date(s.length === 10 ? `${s}T${end ? '23:59:59.999' : '00:00:00.000'}Z` : s); return isNaN(d.getTime()) ? null : d; };
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export interface OrgLogFilters { orgId?: string; q?: string; actorType?: string; stream?: string; category?: string; outcome?: string; action?: string; from?: string; to?: string }

/** Platform-wide filter over every organization's activity log. Filters only narrow; nothing here widens what a row exposes. */
export function orgLogWhere(f: OrgLogFilters): Prisma.OrgAuditLogWhereInput {
  const and: Prisma.OrgAuditLogWhereInput[] = [];
  if (f.orgId) and.push({ orgId: str(f.orgId, 40) });
  if (f.actorType && (ACTORS as readonly string[]).includes(f.actorType)) and.push({ actorType: f.actorType });
  if (f.stream === 'security' || f.stream === 'activity') and.push({ stream: f.stream });
  if (f.category && isCategory(f.category)) and.push({ category: f.category });
  if (f.outcome === 'success' || f.outcome === 'failure') and.push({ outcome: f.outcome });
  if (f.action) and.push({ action: { contains: str(f.action, 48) } });
  const from = asDate(f.from), to = asDate(f.to, true);
  if (from || to) and.push({ at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
  const q = str(f.q, 80);
  if (q) and.push({ OR: [{ description: { contains: q } }, { targetName: { contains: q } }, { action: { contains: q } }, { actorLabel: { contains: q } }, { targetId: q }, { actorId: q }, { requestId: q }] });
  return and.length ? { AND: and } : {};
}

type Row = Prisma.OrgAuditLogGetPayload<object>;
async function decorate(rows: Row[]) {
  const orgIds = Array.from(new Set(rows.map((r) => r.orgId))), userIds = Array.from(new Set(rows.filter((r) => r.actorType === 'user' || r.actorType === 'admin').map((r) => r.actorId).filter((x): x is string => !!x)));
  const [orgs, users] = await Promise.all([
    orgIds.length ? prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } }) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }) : [],
  ]);
  const oM = new Map(orgs.map((o) => [o.id, o.name])), uM = new Map(users.map((u) => [u.id, u.email]));
  return rows.map((r) => ({
    id: r.id, at: r.at, orgId: r.orgId, orgName: oM.get(r.orgId) ?? '(unknown)', stream: r.stream, category: r.category ?? categoryOf(r.action), categoryLabel: CATEGORIES[(isCategory(r.category) ? r.category : categoryOf(r.action))],
    action: r.action, description: r.description || labelOf(r.action), outcome: r.outcome, actorType: r.actorType, actorTypeLabel: ACTOR_LABEL[r.actorType as keyof typeof ACTOR_LABEL] ?? r.actorType,
    actor: r.actorType === 'user' || r.actorType === 'admin' ? uM.get(r.actorId ?? '') ?? r.actorLabel ?? r.actorId : r.actorLabel ?? r.actorId, actorRole: r.actorRole,
    target: r.targetType ? `${r.targetType}${r.targetName ? ` · ${r.targetName}` : ''}` : null, targetId: r.targetId, requestId: r.requestId, ip: r.ip,
  }));
}

export async function listOrgLogs(f: OrgLogFilters, page: number, pageSize: number) {
  const where = orgLogWhere(f), size = Math.min(Math.max(pageSize || 25, 5), 100), p = Math.max(page || 1, 1);
  const day = new Date(Date.now() - 86_400_000);
  const [total, rows, failures24h, admin24h, byActor] = await Promise.all([
    prisma.orgAuditLog.count({ where }),
    prisma.orgAuditLog.findMany({ where, orderBy: [{ at: 'desc' }, { id: 'desc' }], skip: (p - 1) * size, take: size }),
    prisma.orgAuditLog.count({ where: { outcome: 'failure', at: { gte: day } } }),
    prisma.orgAuditLog.count({ where: { actorType: 'admin', at: { gte: day } } }),
    prisma.orgAuditLog.groupBy({ by: ['actorType'], where: { at: { gte: day } }, _count: { _all: true } }),
  ]);
  return { page: p, pageSize: size, total, pages: Math.max(Math.ceil(total / size), 1), items: await decorate(rows), last24h: { failures: failures24h, adminActions: admin24h, byActor: Object.fromEntries(byActor.map((r) => [r.actorType, r._count._all])) },
    options: { actorTypes: ACTORS.map((a) => ({ id: a, label: ACTOR_LABEL[a] })), categories: Object.entries(CATEGORIES).map(([id, label]) => ({ id, label })) } };
}

/** One event with its before / after / meta. Values are passed through the secret redactor again on the way out. */
export async function getOrgLog(id: string) {
  const r = await prisma.orgAuditLog.findUnique({ where: { id: id.slice(0, 40) } });
  if (!r) return null;
  const [item] = await decorate([r]);
  return { ...item, userAgent: r.userAgent, dedupeKey: r.dedupeKey, before: redact(r.beforeState) ?? null, after: redact(r.afterState) ?? null, meta: redact(r.meta) ?? null };
}

export interface AdminLogFilters { q?: string; actor?: string; action?: string; from?: string; to?: string }
export function adminLogWhere(f: AdminLogFilters): Prisma.AdminAuditLogWhereInput {
  const and: Prisma.AdminAuditLogWhereInput[] = [];
  if (f.actor) and.push({ actorEmail: { contains: str(f.actor, 120) } });
  if (f.action) and.push({ action: { contains: str(f.action, 60) } });
  const from = asDate(f.from), to = asDate(f.to, true);
  if (from || to) and.push({ createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
  const q = str(f.q, 80); if (q) and.push({ OR: [{ title: { contains: q } }, { detail: { contains: q } }, { action: { contains: q } }] });
  return and.length ? { AND: and } : {};
}
export async function listAdminLogs(f: AdminLogFilters, page: number, pageSize: number) {
  const where = adminLogWhere(f), size = Math.min(Math.max(pageSize || 25, 5), 100), p = Math.max(page || 1, 1);
  const [total, items, actions] = await Promise.all([
    prisma.adminAuditLog.count({ where }),
    prisma.adminAuditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (p - 1) * size, take: size, select: { id: true, createdAt: true, actorEmail: true, action: true, title: true, detail: true } }),
    prisma.adminAuditLog.groupBy({ by: ['action'], _count: { _all: true }, orderBy: { _count: { action: 'desc' } }, take: 30 }),
  ]);
  return { page: p, pageSize: size, total, pages: Math.max(Math.ceil(total / size), 1), items, actions: actions.map((a) => a.action) };
}

const csvCell = (v: unknown) => { let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** CSV of the filtered organization events, capped. Spreadsheet-formula characters are neutralised. */
export async function exportOrgLogsCsv(f: OrgLogFilters): Promise<{ csv: string; rows: number; capped: boolean }> {
  const rows = await prisma.orgAuditLog.findMany({ where: orgLogWhere(f), orderBy: [{ at: 'desc' }, { id: 'desc' }], take: EXPORT_CAP + 1 });
  const capped = rows.length > EXPORT_CAP; const out = await decorate(rows.slice(0, EXPORT_CAP));
  const head = ['time', 'organization', 'stream', 'category', 'action', 'description', 'outcome', 'actor type', 'actor', 'target', 'request id'];
  const lines = [head.join(','), ...out.map((r) => [r.at, r.orgName, r.stream, r.categoryLabel, r.action, r.description, r.outcome, r.actorTypeLabel, r.actor, r.target, r.requestId].map(csvCell).join(','))];
  return { csv: lines.join('\n'), rows: out.length, capped };
}
