import { prisma } from '@/lib/prisma';
import { TEMPLATES } from '@/lib/agents/templates';

/** The agent's type as the product names it: visibility, or the assistant's template (AI Receptionist, AI Sales Agent, ...). Reads one config field only. */
export function agentTypeLabel(kind: string, config: unknown): string {
  if (kind === 'visibility') return 'AI Visibility Agent';
  const t = config && typeof config === 'object' ? (config as { template?: unknown }).template : null;
  const tpl = typeof t === 'string' ? (TEMPLATES as Record<string, { label: string }>)[t] : undefined;
  return tpl?.label ?? 'AI Assistant';
}

export interface AgentListParams { q?: string; kind?: string; status?: string; orgId?: string; page?: number; pageSize?: number }

/** Every agent across all organizations. Reads names, status and counts only: prompts, knowledge, config values and secrets are never selected. */
export async function listAgents(p: AgentListParams) {
  const pageSize = Math.min(Math.max(Math.floor(p.pageSize ?? 25), 5), 100);
  const page = Math.max(Math.floor(p.page ?? 1), 1);
  const q = (p.q ?? '').trim().slice(0, 80);
  const where = {
    ...(p.kind ? { kind: p.kind.slice(0, 20) } : {}), ...(p.status ? { status: p.status.slice(0, 20) } : {}), ...(p.orgId ? { orgId: p.orgId.slice(0, 40) } : {}),
    ...(q ? { OR: [{ name: { contains: q } }, { user: { email: { contains: q } } }] } : {}),
  };
  const [total, rows, kinds, statuses] = await Promise.all([
    prisma.customAgent.count({ where }),
    prisma.customAgent.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: { id: true, orgId: true, name: true, kind: true, status: true, config: true, lastRunAt: true, createdAt: true, user: { select: { id: true, email: true } }, _count: { select: { chats: true, posts: true } } } }),
    prisma.customAgent.groupBy({ by: ['kind'], _count: { _all: true } }),
    prisma.customAgent.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  const ids = rows.map((r) => r.id), orgIds = Array.from(new Set(rows.map((r) => r.orgId).filter((x): x is string => !!x)));
  const [orgs, tg, wa, lastChat, leadChats] = ids.length ? await Promise.all([
    orgIds.length ? prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true, status: true } }) : Promise.resolve([]),
    prisma.telegramBot.groupBy({ by: ['assignedAgentId'], where: { assignedAgentId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
    prisma.whatsAppDeployment.groupBy({ by: ['agentId'], where: { agentId: { in: ids } }, _count: { _all: true } }),
    prisma.customAgentChat.groupBy({ by: ['agentId'], where: { agentId: { in: ids } }, _max: { updatedAt: true } }),
    prisma.customAgentChat.groupBy({ by: ['agentId'], where: { agentId: { in: ids }, status: 'lead' }, _count: { _all: true } }),
  ]) : [[], [], [], [], []];
  const orgMap = new Map(orgs.map((o) => [o.id, o]));
  const tgM = new Map(tg.map((r) => [r.assignedAgentId, r._count._all])), waM = new Map(wa.map((r) => [r.agentId, r._count._all]));
  const lastM = new Map(lastChat.map((r) => [r.agentId, r._max.updatedAt])), leadM = new Map(leadChats.map((r) => [r.agentId, r._count._all]));
  return {
    total, page, pageSize,
    filters: { kinds: kinds.map((k) => ({ kind: k.kind, count: k._count._all })), statuses: statuses.map((s) => ({ status: s.status, count: s._count._all })) },
    rows: rows.map((a) => ({
      id: a.id, name: a.name, kind: a.kind, kindLabel: agentTypeLabel(a.kind, a.config), status: a.status, createdAt: a.createdAt,
      org: a.orgId ? orgMap.get(a.orgId) ?? { id: a.orgId, name: '(unknown)', status: '' } : null, owner: a.user.email,
      chats: a._count.chats, leads: leadM.get(a.id) ?? 0, posts: a._count.posts, telegramBots: tgM.get(a.id) ?? 0, whatsappDeployments: waM.get(a.id) ?? 0,
      lastActivityAt: [a.lastRunAt, lastM.get(a.id)].filter((d): d is Date => !!d).sort((x, y) => y.getTime() - x.getTime())[0] ?? null,
    })),
  };
}

/** One agent's operational record. Configuration is reported as key names only; its values (prompts, knowledge, keys) are never returned. */
export async function getAgent(id: string) {
  const a = await prisma.customAgent.findUnique({ where: { id }, select: { id: true, orgId: true, name: true, kind: true, status: true, config: true, lastRunAt: true, nextRunAt: true, createdAt: true, updatedAt: true, user: { select: { id: true, email: true } } } });
  if (!a) return null;
  const [org, chatByStatus, chatByChannel, recentChats, posts, tg, wa, audit] = await Promise.all([
    a.orgId ? prisma.organization.findUnique({ where: { id: a.orgId }, select: { id: true, name: true, status: true } }) : Promise.resolve(null),
    prisma.customAgentChat.groupBy({ by: ['status'], where: { agentId: id }, _count: { _all: true } }),
    prisma.customAgentChat.groupBy({ by: ['channel'], where: { agentId: id }, _count: { _all: true }, _max: { updatedAt: true } }),
    prisma.customAgentChat.findMany({ where: { agentId: id }, orderBy: { updatedAt: 'desc' }, take: 15, select: { id: true, channel: true, status: true, createdAt: true, updatedAt: true } }),
    prisma.customAgentPost.findMany({ where: { agentId: id }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, title: true, status: true, source: true, pushed: true, publishedAt: true, createdAt: true } }),
    prisma.telegramBot.findMany({ where: { assignedAgentId: id, deletedAt: null }, select: { id: true, name: true, username: true, status: true, webhookStatus: true, lastWebhookAt: true, lastErrorAt: true, lastErrorCode: true } }),
    prisma.whatsAppDeployment.findMany({ where: { agentId: id }, select: { id: true, name: true, status: true, activatedAt: true } }),
    a.orgId ? prisma.orgAuditLog.findMany({ where: { orgId: a.orgId, actorType: 'agent', actorId: id }, orderBy: { at: 'desc' }, take: 30, select: { id: true, at: true, action: true, description: true, outcome: true, requestId: true } }) : Promise.resolve([]),
  ]);
  const failedPushes = posts.flatMap((p) => (Array.isArray(p.pushed) ? (p.pushed as { dest?: string; ok?: boolean; detail?: string }[]).filter((x) => x && x.ok === false).map((x) => ({ postId: p.id, title: p.title, dest: x.dest ?? '?', detail: String(x.detail ?? '').slice(0, 160) })) : []));
  const cfg = a.config && typeof a.config === 'object' && !Array.isArray(a.config) ? Object.keys(a.config as object) : [];
  return {
    agent: { id: a.id, name: a.name, kind: a.kind, kindLabel: agentTypeLabel(a.kind, a.config), status: a.status, lastRunAt: a.lastRunAt, nextRunAt: a.nextRunAt, createdAt: a.createdAt, updatedAt: a.updatedAt, owner: a.user.email, ownerId: a.user.id },
    org, chats: { byStatus: Object.fromEntries(chatByStatus.map((r) => [r.status, r._count._all])), byChannel: chatByChannel.map((r) => ({ channel: r.channel, count: r._count._all, lastAt: r._max.updatedAt })), recent: recentChats },
    posts: posts.map((p) => ({ id: p.id, title: p.title, status: p.status, source: p.source, publishedAt: p.publishedAt, createdAt: p.createdAt, pushFailures: Array.isArray(p.pushed) ? (p.pushed as { ok?: boolean }[]).filter((x) => x && x.ok === false).length : 0 })),
    failures: failedPushes, telegram: tg, whatsapp: wa, activity: audit,
    configKeys: cfg,
    notTracked: ['Per-execution history, token usage and latency (no execution log exists yet)', 'Failure logs other than failed article pushes and channel errors'],
  };
}
