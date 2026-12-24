import { prisma } from '@/lib/prisma';
import { isAdminEmail } from '@/lib/adminSessionShared';

/** One user's full admin picture. Explicit selects only: no password hash, tokens or secrets are ever read. */
export async function getUserDetail(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: {
    id: true, name: true, email: true, emailVerified: true, plan: true, planExpiresAt: true, graceEndsAt: true, isSuspended: true,
    createdAt: true, lastActiveAt: true, registrationIp: true, lastSeenIp: true, termsAcceptedAt: true, searchLimitOverride: true,
  } });
  if (!user) return null;
  const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const [memberships, payments, history, agents, wallet, ledger, usage, passkeys, tickets, events, sessions, adminActions] = await Promise.all([
    prisma.membership.findMany({ where: { userId: id }, orderBy: { joinedAt: 'asc' }, select: { role: true, status: true, joinedAt: true, org: { select: { id: true, name: true, status: true, kind: true } } } }),
    prisma.payment.findMany({ where: { userId: id }, orderBy: { paidAt: 'desc' }, take: 25, select: { id: true, reference: true, plan: true, amount: true, currency: true, status: true, provider: true, paidAt: true } }),
    prisma.subscriptionHistory.findMany({ where: { userId: id }, orderBy: { occurredAt: 'desc' }, take: 25, select: { id: true, kind: true, fromPlan: true, toPlan: true, periodEnd: true, actorType: true, occurredAt: true } }),
    prisma.customAgent.findMany({ where: { userId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, orgId: true, name: true, kind: true, status: true, lastRunAt: true, createdAt: true, _count: { select: { chats: true } } } }),
    prisma.emailWallet.findUnique({ where: { userId: id }, select: { balance: true } }),
    prisma.emailCreditLedger.groupBy({ by: ['kind'], where: { userId: id }, _sum: { credits: true }, _count: { _all: true } }),
    prisma.usageRecord.aggregate({ where: { userId: id, date: { gte: since30 } }, _sum: { aiCalls: true, searchCount: true, openaiInputTokens: true, openaiOutputTokens: true, geminiInputTokens: true, geminiOutputTokens: true, googlePlacesReqs: true } }),
    prisma.webAuthnCredential.count({ where: { userId: id } }).catch(() => 0),
    prisma.supportTicket.findMany({ where: { userId: id }, orderBy: { updatedAt: 'desc' }, take: 10, select: { ref: true, subject: true, status: true, category: true, updatedAt: true } }),
    prisma.orgAuditLog.findMany({ where: { actorType: 'user', actorId: id }, orderBy: { at: 'desc' }, take: 40, select: { id: true, at: true, orgId: true, action: true, description: true, outcome: true, stream: true, ip: true } }),
    prisma.session.count({ where: { userId: id, expires: { gt: new Date() } } }),
    user.email ? prisma.adminAuditLog.findMany({ where: { detail: { contains: user.email } }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, actorEmail: true, action: true, title: true, createdAt: true } }) : Promise.resolve([]),
  ]);
  const agentIds = agents.map((a) => a.id);
  const [tg, wa] = agentIds.length ? await Promise.all([
    prisma.telegramBot.findMany({ where: { assignedAgentId: { in: agentIds }, deletedAt: null }, select: { assignedAgentId: true, status: true } }),
    prisma.whatsAppDeployment.findMany({ where: { agentId: { in: agentIds } }, select: { agentId: true, status: true } }),
  ]) : [[], []];
  const u = usage._sum;
  return {
    user, isPlatformAdmin: isAdminEmail(user.email),
    memberships, payments, subscriptionHistory: history, support: tickets, adminActions,
    agents: agents.map((a) => ({ ...a, telegram: tg.filter((t) => t.assignedAgentId === a.id).length, whatsapp: wa.filter((w) => w.agentId === a.id).length })),
    credits: { balance: wallet?.balance ?? 0, ledger: ledger.map((l) => ({ kind: l.kind, credits: l._sum.credits ?? 0, entries: l._count._all })) },
    usage30d: { aiCalls: u.aiCalls ?? 0, searches: u.searchCount ?? 0, openaiTokens: (u.openaiInputTokens ?? 0) + (u.openaiOutputTokens ?? 0), geminiTokens: (u.geminiInputTokens ?? 0) + (u.geminiOutputTokens ?? 0), placesRequests: u.googlePlacesReqs ?? 0 },
    security: { passkeys, databaseSessions: sessions, lastSeenIp: user.lastSeenIp, registrationIp: user.registrationIp, sessionNote: 'Sign-in uses stateless tokens, so individual sessions cannot be listed or revoked. Suspending the account blocks sign-in and API use.' },
    timeline: events,
  };
}

export type UserStatusResult = { ok: true; isSuspended: boolean } | { ok: false; code: 'NOT_FOUND' | 'BAD_STATE' | 'REASON_REQUIRED' | 'PROTECTED'; message: string };

/** Suspend or reactivate one account, with a written reason, recorded in the admin audit log. Admins and the acting admin are protected. */
export async function setUserSuspended(input: { userId: string; suspend: boolean; reason: string; adminUserId: string; adminEmail: string }): Promise<UserStatusResult> {
  const reason = input.reason.trim();
  if (reason.length < 5) return { ok: false, code: 'REASON_REQUIRED', message: 'Give a reason of at least 5 characters.' };
  if (input.userId === input.adminUserId) return { ok: false, code: 'PROTECTED', message: 'You cannot suspend your own account.' };
  return prisma.$transaction(async (tx) => {
    const u = await tx.user.findUnique({ where: { id: input.userId }, select: { id: true, email: true, isSuspended: true } });
    if (!u) return { ok: false, code: 'NOT_FOUND', message: 'User not found.' } as const;
    if (input.suspend && isAdminEmail(u.email)) return { ok: false, code: 'PROTECTED', message: 'Platform admin accounts cannot be suspended here.' } as const;
    if (u.isSuspended === input.suspend) return { ok: false, code: 'BAD_STATE', message: `The account is already ${input.suspend ? 'suspended' : 'active'}.` } as const;
    await tx.user.update({ where: { id: u.id }, data: { isSuspended: input.suspend } });
    await tx.adminAuditLog.create({ data: { actorEmail: input.adminEmail, action: input.suspend ? 'user_suspended' : 'user_reactivated', title: `${input.suspend ? 'Suspended' : 'Reactivated'} user ${u.email ?? u.id}`, detail: `${reason} (user ${u.email ?? u.id})` } });
    return { ok: true, isSuspended: input.suspend } as const;
  });
}
