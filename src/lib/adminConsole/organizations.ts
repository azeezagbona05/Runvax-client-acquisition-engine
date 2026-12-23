import { prisma } from '@/lib/prisma';
import { recordAudit } from '@/lib/audit/service';

export const ORG_STATUSES = ['active', 'suspended', 'closed'] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];
const SORTS = { created: { createdAt: 'desc' }, name: { name: 'asc' }, updated: { updatedAt: 'desc' } } as const;
export type OrgSort = keyof typeof SORTS;

export interface OrgListParams { q?: string; status?: string; kind?: string; sort?: string; page?: number; pageSize?: number }

/** Organizations list: one page of rows plus owner, plan and counts. Reads only; secrets are never selected. */
export async function listOrganizations(p: OrgListParams) {
  const pageSize = Math.min(Math.max(Math.floor(p.pageSize ?? 25), 5), 100);
  const page = Math.max(Math.floor(p.page ?? 1), 1);
  const q = (p.q ?? '').trim().slice(0, 80);
  const where = {
    ...(p.status && (ORG_STATUSES as readonly string[]).includes(p.status) ? { status: p.status } : {}),
    ...(p.kind === 'personal' || p.kind === 'business' ? { kind: p.kind } : {}),
    ...(q ? { OR: [{ name: { contains: q } }, { slug: { contains: q } }, { memberships: { some: { role: 'owner', user: { email: { contains: q } } } } }] } : {}),
  };
  const orderBy = SORTS[(p.sort as OrgSort) in SORTS ? (p.sort as OrgSort) : 'created'];
  const [total, orgs] = await Promise.all([
    prisma.organization.count({ where }),
    prisma.organization.findMany({
      where, orderBy, skip: (page - 1) * pageSize, take: pageSize,
      select: {
        id: true, name: true, slug: true, kind: true, status: true, createdAt: true,
        _count: { select: { memberships: true } },
        memberships: { where: { role: 'owner' }, take: 1, select: { user: { select: { id: true, name: true, email: true, plan: true, planExpiresAt: true, lastActiveAt: true } } } },
      },
    }),
  ]);
  const ids = orgs.map((o) => o.id);
  const [agents, tg, wa, apiKeys, active] = ids.length ? await Promise.all([
    prisma.customAgent.groupBy({ by: ['orgId'], where: { orgId: { in: ids } }, _count: { _all: true } }),
    prisma.telegramBot.groupBy({ by: ['orgId'], where: { orgId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
    prisma.whatsAppConnection.groupBy({ by: ['orgId'], where: { orgId: { in: ids }, disconnectedAt: null }, _count: { _all: true } }),
    prisma.contentApiKey.groupBy({ by: ['orgId'], where: { orgId: { in: ids }, revokedAt: null }, _count: { _all: true } }),
    prisma.membership.findMany({ where: { orgId: { in: ids } }, select: { orgId: true, user: { select: { lastActiveAt: true } } } }),
  ]) : [[], [], [], [], []];
  const n = (rows: { orgId: string | null; _count: { _all: number } }[]) => new Map(rows.map((r) => [r.orgId, r._count._all]));
  const A = n(agents), T = n(tg), W = n(wa), K = n(apiKeys);
  const last = new Map<string, Date>();
  for (const m of active as { orgId: string; user: { lastActiveAt: Date | null } }[]) { const d = m.user.lastActiveAt; if (d && (!last.get(m.orgId) || d > last.get(m.orgId)!)) last.set(m.orgId, d); }
  return {
    total, page, pageSize,
    rows: orgs.map((o) => {
      const owner = o.memberships[0]?.user ?? null;
      return {
        id: o.id, name: o.name, slug: o.slug, kind: o.kind, status: o.status, createdAt: o.createdAt,
        owner: owner ? { id: owner.id, name: owner.name, email: owner.email } : null,
        plan: owner?.plan ?? null, planExpiresAt: owner?.planExpiresAt ?? null,
        members: o._count.memberships, agents: A.get(o.id) ?? 0, telegramBots: T.get(o.id) ?? 0, whatsappConnections: W.get(o.id) ?? 0, apiKeys: K.get(o.id) ?? 0,
        lastActiveAt: last.get(o.id) ?? null,
      };
    }),
  };
}

/** One organization's operational picture. Explicit `select`s only: tokens, secrets and key hashes are never read. */
export async function getOrganization(id: string) {
  const org = await prisma.organization.findUnique({ where: { id }, select: { id: true, name: true, slug: true, kind: true, status: true, createdAt: true, closedAt: true, purgeAfter: true } });
  if (!org) return null;
  const [members, agents, telegram, waConns, integrations, keys, webhooks, audit, counts, wallet] = await Promise.all([
    prisma.membership.findMany({ where: { orgId: id }, orderBy: { joinedAt: 'asc' }, take: 100, select: { role: true, status: true, joinedAt: true, user: { select: { id: true, name: true, email: true, plan: true, isSuspended: true, lastActiveAt: true } } } }),
    prisma.customAgent.findMany({ where: { orgId: id }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, name: true, kind: true, status: true, lastRunAt: true, createdAt: true, _count: { select: { chats: true } } } }),
    prisma.telegramBot.findMany({ where: { orgId: id, deletedAt: null }, select: { id: true, name: true, username: true, status: true, webhookStatus: true, assignedAgentId: true, lastWebhookAt: true, lastErrorAt: true, lastErrorCode: true } }),
    prisma.whatsAppConnection.findMany({ where: { orgId: id }, select: { id: true, wabaName: true, status: true, businessVerification: true, lastWebhookAt: true, lastErrorAt: true, lastErrorCode: true, disconnectedAt: true, phoneNumbers: { select: { id: true } } } }),
    prisma.orgIntegration.findMany({ where: { orgId: id }, select: { provider: true, status: true, statusDetail: true, lastCheckedAt: true } }),
    prisma.contentApiKey.findMany({ where: { orgId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, label: true, prefix: true, scopes: true, createdAt: true, lastUsedAt: true, expiresAt: true, revokedAt: true } }),
    prisma.contentWebhook.findMany({ where: { orgId: id }, select: { id: true, url: true, status: true, failureStreak: true, lastDeliveryAt: true, lastStatus: true, disabledReason: true } }),
    prisma.orgAuditLog.findMany({ where: { orgId: id }, orderBy: { at: 'desc' }, take: 50, select: { id: true, at: true, actorType: true, actorLabel: true, action: true, description: true, outcome: true, stream: true, requestId: true } }),
    Promise.all([prisma.crmLead.count({ where: { orgId: id } }), prisma.crmContact.count({ where: { orgId: id } }), prisma.crmConversation.count({ where: { orgId: id } }), prisma.crmAppointment.count({ where: { orgId: id } })]),
    prisma.orgEmailWallet.findUnique({ where: { orgId: id }, select: { balance: true } }),
  ]);
  const owner = members.find((m) => m.role === 'owner')?.user ?? null;
  const [payments, history] = owner ? await Promise.all([
    prisma.payment.findMany({ where: { userId: owner.id }, orderBy: { paidAt: 'desc' }, take: 20, select: { id: true, reference: true, plan: true, amount: true, currency: true, status: true, provider: true, paidAt: true } }),
    prisma.subscriptionHistory.findMany({ where: { userId: owner.id }, orderBy: { occurredAt: 'desc' }, take: 20, select: { id: true, kind: true, fromPlan: true, toPlan: true, periodEnd: true, occurredAt: true } }),
  ]) : [[], []];
  const planOwner = owner ? await prisma.user.findUnique({ where: { id: owner.id }, select: { plan: true, planExpiresAt: true } }) : null;
  return {
    org, owner, plan: planOwner?.plan ?? null, planExpiresAt: planOwner?.planExpiresAt ?? null,
    members, agents, telegram, whatsapp: waConns, integrations, apiKeys: keys, webhooks, audit, payments, subscriptionHistory: history,
    crm: { leads: counts[0], contacts: counts[1], conversations: counts[2], appointments: counts[3] },
    emailCredits: wallet?.balance ?? null,
  };
}

export type OrgActionResult = { ok: true; status: OrgStatus } | { ok: false; code: 'NOT_FOUND' | 'BAD_STATE' | 'REASON_REQUIRED'; message: string };

/**
 * Suspend or reactivate an organization. Needs a written reason; closed organizations cannot be changed here, and nothing is deleted.
 * The status change and its audit row commit together. A suspended org stops resolving in the org context loader.
 */
export async function setOrganizationStatus(input: { orgId: string; action: 'suspend' | 'reactivate'; reason: string; adminUserId: string; adminEmail: string; ip?: string | null; userAgent?: string | null; requestId?: string | null }): Promise<OrgActionResult> {
  const reason = input.reason.trim();
  if (reason.length < 5) return { ok: false, code: 'REASON_REQUIRED', message: 'Give a reason of at least 5 characters.' };
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: input.orgId }, select: { id: true, name: true, status: true } });
    if (!org) return { ok: false, code: 'NOT_FOUND', message: 'Organization not found.' } as const;
    const from = org.status;
    const to: OrgStatus = input.action === 'suspend' ? 'suspended' : 'active';
    if (from === 'closed') return { ok: false, code: 'BAD_STATE', message: 'A closed organization cannot be changed here.' } as const;
    if (from === to) return { ok: false, code: 'BAD_STATE', message: `The organization is already ${to}.` } as const;
    await tx.organization.update({ where: { id: org.id }, data: { status: to } });
    await recordAudit(tx, {
      orgId: org.id, actorType: 'admin', actorId: input.adminUserId, actorLabel: input.adminEmail.slice(0, 80),
      action: to === 'suspended' ? 'org.suspended_by_admin' : 'org.reactivated_by_admin', targetType: 'organization', targetId: org.id, targetName: org.name,
      description: `${to === 'suspended' ? 'Suspended' : 'Reactivated'} by RUNVAX admin: ${reason}`.slice(0, 240),
      before: { status: from }, after: { status: to }, meta: { reason }, ip: input.ip, userAgent: input.userAgent, requestId: input.requestId,
    });
    await tx.adminAuditLog.create({ data: { actorEmail: input.adminEmail, action: to === 'suspended' ? 'org_suspended' : 'org_reactivated', title: `${to === 'suspended' ? 'Suspended' : 'Reactivated'} organization ${org.name}`, detail: reason } });
    return { ok: true, status: to } as const;
  });
}
