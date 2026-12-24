import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ACTIONS_CATALOG, ACTORS, ACTOR_LABEL, CATEGORIES, categoryOf, isCategory, labelOf, type ActorType, type Category } from './catalog';
import { retentionDays, retentionWhere } from './retention';

export const PAGE_SIZE = 25, MAX_PAGE_SIZE = 100, EXPORT_CAP = 5000;

export interface Filters { group?: string; agentId?: string; actorId?: string; category?: string; action?: string; targetType?: string; outcome?: string; actorType?: string; from?: string; to?: string; q?: string }
export interface Scope { orgId: string; stream: 'activity' | 'security'; categories: readonly Category[] | null; sensitive: boolean }

const asDate = (s: string | undefined, end = false) => { if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null; const d = new Date(s.length === 10 ? `${s}T${end ? '23:59:59.999' : '00:00:00.000'}Z` : s); return Number.isNaN(d.getTime()) ? null : d; };

async function orgRetention(orgId: string) {
  const owner = await prisma.membership.findFirst({ where: { orgId, role: 'owner', status: 'active' }, select: { user: { select: { plan: true } } }, orderBy: { joinedAt: 'asc' } });
  return retentionDays(owner?.user.plan);
}

/** The where clause: the organization and role limits are ALWAYS applied first, and the user's filters can only narrow them. */
export async function buildWhere(s: Scope, f: Filters): Promise<Prisma.OrgAuditLogWhereInput> {
  const and: Prisma.OrgAuditLogWhereInput[] = [retentionWhere(await orgRetention(s.orgId))];
  // Each page sees only its own stream. Activity also lists team changes (invitations, role changes) because owners expect them in the feed.
  and.push(s.stream === 'security' ? { stream: 'security' } : { OR: [{ stream: 'activity' }, { category: 'team' }] });
  if (s.categories) and.push({ category: { in: [...s.categories] } });
  const GROUPS: Record<string, string[]> = { team: ['user'], agents: ['agent'], automations: ['automation', 'system'], api: ['api'] };
  if (f.group && GROUPS[f.group]) and.push({ actorType: { in: GROUPS[f.group] } });
  if (f.agentId) and.push({ actorType: 'agent', actorId: f.agentId.slice(0, 40) });
  if (f.category && isCategory(f.category)) and.push({ category: f.category });
  if (f.actorId) and.push({ actorId: f.actorId.slice(0, 40) });
  if (f.action) and.push({ action: f.action.slice(0, 48) });
  if (f.targetType) and.push({ targetType: f.targetType.slice(0, 24) });
  if (f.outcome === 'success' || f.outcome === 'failure') and.push({ outcome: f.outcome });
  if (f.actorType && (ACTORS as readonly string[]).includes(f.actorType)) and.push({ actorType: f.actorType });
  const from = asDate(f.from), to = asDate(f.to, true);
  if (from || to) and.push({ at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
  const q = f.q?.trim().slice(0, 80);
  if (q) {
    const people = await prisma.membership.findMany({ where: { orgId: s.orgId, user: { OR: [{ name: { contains: q } }, { email: { contains: q } }] } }, select: { userId: true }, take: 50 });
    and.push({ OR: [{ description: { contains: q } }, { targetName: { contains: q } }, { action: { contains: q } }, { actorLabel: { contains: q } }, { targetId: q }, { requestId: q }, ...(people.length ? [{ actorId: { in: people.map((p) => p.userId) } }] : [])] });
  }
  return { orgId: s.orgId, AND: and };
}

type Row = Awaited<ReturnType<typeof prisma.orgAuditLog.findMany>>[number];

async function actorNames(ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; email: string | null }>();
  const us = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
  return new Map(us.map((u) => [u.id, { name: u.name?.trim() || (u.email ?? 'member').split('@')[0], email: u.email }]));
}

function actorView(r: Row, names: Map<string, { name: string; email: string | null }>) {
  const t = r.actorType as ActorType; const run = (r.meta && typeof r.meta === 'object' && !Array.isArray(r.meta) ? (r.meta as Record<string, unknown>).run : null) as { id?: string; approval?: string; initiated?: string } | null;
  const u = r.actorId ? names.get(r.actorId) : undefined;
  const display = t === 'user' ? (u?.name ?? 'Former member') : t === 'api' ? `API key${r.actorLabel ? ` · ${r.actorLabel}` : ''}` : t === 'agent' ? (r.actorLabel ? `${r.actorLabel} (AI agent)` : 'AI agent') : t === 'automation' ? (r.actorLabel ? `Automation · ${r.actorLabel}` : 'Automation') : t === 'admin' ? 'RUNVAX support' : 'RUNVAX system';
  return { type: t, typeLabel: ACTOR_LABEL[t] ?? t, id: t === 'user' ? r.actorId : null, name: display, email: t === 'user' ? (u?.email ?? null) : null, role: r.actorRole, automated: t !== 'user', refId: t === 'user' ? null : r.actorId, run: run ?? null };
}

const summary = (r: Row, names: Map<string, { name: string; email: string | null }>) => ({
  id: r.id, at: r.at.toISOString(), action: r.action, category: r.category ?? categoryOf(r.action), categoryLabel: CATEGORIES[(r.category && isCategory(r.category) ? r.category : categoryOf(r.action))],
  description: r.description || labelOf(r.action), outcome: r.outcome, actor: actorView(r, names),
  resource: r.targetType ? { type: r.targetType, id: r.targetId, name: r.targetName } : null, hasDetails: !!(r.beforeState || r.afterState || r.meta),
});

export async function listActivity(s: Scope, f: Filters, page: number, pageSize: number) {
  const where = await buildWhere(s, f);
  const size = Math.min(Math.max(pageSize || PAGE_SIZE, 1), MAX_PAGE_SIZE), p = Math.max(page || 1, 1);
  const [total, rows] = await Promise.all([
    prisma.orgAuditLog.count({ where }),
    prisma.orgAuditLog.findMany({ where, orderBy: [{ at: 'desc' }, { id: 'desc' }], skip: (p - 1) * size, take: size }),
  ]);
  const names = await actorNames(Array.from(new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))));
  return { page: p, pageSize: size, total, pages: Math.max(Math.ceil(total / size), 1), items: rows.map((r) => summary(r, names)) };
}

const label = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/[_.-]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
const show = (v: unknown): string => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export async function activityDetail(s: Scope, id: string) {
  const r = await prisma.orgAuditLog.findFirst({ where: { AND: [{ id: id.slice(0, 40) }, await buildWhere(s, {})] } });
  if (!r) return null;
  const names = await actorNames(r.actorId ? [r.actorId] : []);
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const b = obj(r.beforeState), a = obj(r.afterState);
  const fields = Array.from(new Set([...Object.keys(b), ...Object.keys(a)]));
  return {
    ...summary(r, names),
    changes: fields.map((k) => ({ field: label(k), before: show(b[k]), after: show(a[k]) })),
    details: Object.entries(obj(r.meta)).map(([k, v]) => ({ label: label(k), value: show(v) })),
    requestId: r.requestId,
    ...(s.sensitive ? { ip: r.ip, userAgent: r.userAgent } : {}),
  };
}

/** What the filter dropdowns offer: the organization's own members and the actions this role may see. Nothing from other organizations. */
export async function filterOptions(s: Scope) {
  const members = await prisma.membership.findMany({ where: { orgId: s.orgId }, select: { userId: true, role: true, user: { select: { name: true, email: true } } }, orderBy: { joinedAt: 'asc' }, take: 500 });
  const cats = (Object.keys(CATEGORIES) as Category[]).filter((c) => !s.categories || s.categories.includes(c));
  const inStream = s.stream === 'security' ? { stream: 'security' } : { OR: [{ stream: 'activity' }, { category: 'team' }] };
  const resources = await prisma.orgAuditLog.findMany({ where: { orgId: s.orgId, targetType: { not: null }, ...inStream, ...(s.categories ? { category: { in: [...s.categories] } } : {}) }, distinct: ['targetType'], select: { targetType: true }, take: 60 });
  return {
    members: members.map((m) => ({ id: m.userId, name: m.user.name?.trim() || (m.user.email ?? 'member').split('@')[0], role: m.role })),
    groups: [{ id: 'team', label: 'Team members' }, { id: 'agents', label: 'AI employees' }, { id: 'automations', label: 'Automations' }, { id: 'api', label: 'API & integrations' }],
    categories: cats.map((c) => ({ id: c, label: CATEGORIES[c] })),
    actions: Object.entries(ACTIONS_CATALOG).filter(([, v]) => cats.includes(v.category)).map(([id, v]) => ({ id, label: v.label, category: v.category })),
    resourceTypes: resources.map((r) => r.targetType as string).sort(),
    actorTypes: ACTORS.map((a) => ({ id: a, label: ACTOR_LABEL[a] })),
  };
}

const csvCell = (v: unknown) => { let t = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

export async function exportActivityCsv(s: Scope, f: Filters) {
  const where = await buildWhere(s, f);
  const rows = await prisma.orgAuditLog.findMany({ where, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: EXPORT_CAP + 1 });
  const names = await actorNames(Array.from(new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))));
  const out = rows.slice(0, EXPORT_CAP);
  const head = ['Time (UTC)', 'Actor', 'Actor type', 'Role at the time', 'Category', 'Action', 'Resource type', 'Resource', 'Outcome', 'Request'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of out) { const v = summary(r, names); lines.push([v.at, v.actor.name, v.actor.typeLabel, r.actorRole, v.categoryLabel, v.description, r.targetType, r.targetName ?? r.targetId, r.outcome, r.requestId].map(csvCell).join(',')); }
  return { csv: `${lines.join('\r\n')}\r\n`, count: out.length, truncated: rows.length > EXPORT_CAP };
}
