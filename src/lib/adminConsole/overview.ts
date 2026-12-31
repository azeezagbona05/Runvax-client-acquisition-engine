import { prisma } from '@/lib/prisma';
import { jobHealth, type JobHealth } from '@/lib/jobWatch';

const DAY = 86_400_000;
export const OVERVIEW_WINDOWS = [7, 30, 90] as const;
export const clampWindow = (n: unknown): number => (OVERVIEW_WINDOWS as readonly number[]).includes(Number(n)) ? Number(n) : 30;

const toMap = <T extends { _count: { _all: number } }>(rows: T[], key: (r: T) => string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const r of rows) out[key(r)] = (out[key(r)] ?? 0) + r._count._all;
  return out;
};

/** Count with a safe fallback: one failing table must not blank the whole Overview. */
async function safe<T>(p: Promise<T>, fallback: T): Promise<T> { try { return await p; } catch { return fallback; } }

/**
 * Platform-wide numbers for the admin Overview. Only counts rows that exist; anything the database cannot answer
 * (executions, latency, MRR, margin) is reported under `notTracked` instead of being estimated.
 */
export async function getOverview(days: number) {
  const now = Date.now();
  const since = new Date(now - days * DAY);
  const day = new Date(now - 1 * DAY);
  const [
    usersTotal, usersNew, usersSuspended, usersVerified, usersByPlan,
    orgsByStatus, orgsNew,
    agentsByStatus, agentsByKind, chatsInWindow,
    telegramByStatus, waConnByStatus, waNumbers, waDeployByStatus,
    leadsNew, apptsNew, waMsgs, tgUpdates,
    paymentsOk, paymentsFailed, trialsStarted, refundsPending,
    ticketsOpen, webhookFailed, apiKeysActive, apiKeysRevoked,
    recentUsers, recentPayments, signupRows, jobs,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: since } } }),
    prisma.user.count({ where: { isSuspended: true } }),
    prisma.user.count({ where: { emailVerified: { not: null } } }),
    prisma.user.groupBy({ by: ['plan'], _count: { _all: true } }),
    prisma.organization.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.organization.count({ where: { createdAt: { gte: since } } }),
    safe(prisma.customAgent.groupBy({ by: ['status'], _count: { _all: true } }), []),
    safe(prisma.customAgent.groupBy({ by: ['kind'], _count: { _all: true } }), []),
    safe(prisma.customAgentChat.count({ where: { createdAt: { gte: since } } }), 0),
    safe(prisma.telegramBot.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }), []),
    safe(prisma.whatsAppConnection.groupBy({ by: ['status'], _count: { _all: true } }), []),
    safe(prisma.whatsAppPhoneNumber.count(), 0),
    safe(prisma.whatsAppDeployment.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }), []),
    safe(prisma.crmLead.count({ where: { createdAt: { gte: since } } }), 0),
    safe(prisma.crmAppointment.count({ where: { createdAt: { gte: since } } }), 0),
    safe(prisma.whatsAppMessage.groupBy({ by: ['direction'], where: { createdAt: { gte: since } }, _count: { _all: true } }), []),
    safe(prisma.telegramUpdate.count({ where: { receivedAt: { gte: since } } }), 0),
    prisma.payment.groupBy({ by: ['currency'], where: { status: 'success', amount: { gt: 0 }, paidAt: { gte: since } }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.payment.count({ where: { status: { not: 'success' }, paidAt: { gte: since } } }),
    prisma.payment.count({ where: { amount: 0, paidAt: { gte: since } } }),
    safe(prisma.paymentRefund.count({ where: { reviewStatus: 'pending_review' } }), 0),
    safe(prisma.supportTicket.count({ where: { status: { in: ['open', 'pending'] } } }), 0),
    safe(prisma.contentWebhook.count({ where: { OR: [{ status: { not: 'active' } }, { failureStreak: { gt: 0 } }] } }), 0),
    safe(prisma.contentApiKey.count({ where: { revokedAt: null } }), 0),
    safe(prisma.contentApiKey.count({ where: { revokedAt: { not: null } } }), 0),
    prisma.user.findMany({ orderBy: { createdAt: 'desc' }, take: 6, select: { id: true, name: true, email: true, plan: true, createdAt: true } }),
    prisma.payment.findMany({ orderBy: { paidAt: 'desc' }, take: 6, select: { id: true, reference: true, plan: true, amount: true, currency: true, status: true, paidAt: true, user: { select: { email: true } } } }),
    prisma.user.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
    safe<JobHealth[] | null>(jobHealth(new Date(now)), null),
  ]);

  const byPlan = toMap(usersByPlan, (r) => r.plan);
  const paidUsers = Object.entries(byPlan).filter(([p]) => p !== 'free').reduce((s, [, n]) => s + n, 0);

  // Sign-ups per day across the window (UTC), zero-filled so the chart axis is honest.
  const perDay: Record<string, number> = {};
  for (let i = days - 1; i >= 0; i--) perDay[new Date(now - i * DAY).toISOString().slice(0, 10)] = 0;
  for (const r of signupRows) { const k = r.createdAt.toISOString().slice(0, 10); if (k in perDay) perDay[k]++; }

  const agentStatus = toMap(agentsByStatus as { status: string; _count: { _all: number } }[], (r) => r.status);
  const orgStatus = toMap(orgsByStatus, (r) => r.status);
  const wa = toMap(waMsgs as { direction: string; _count: { _all: number } }[], (r) => r.direction);

  return {
    jobs, windowDays: days, generatedAt: new Date(now).toISOString(), since: since.toISOString(), sinceDay: day.toISOString(),
    business: {
      users: { total: usersTotal, new: usersNew, suspended: usersSuspended, verified: usersVerified, free: byPlan.free ?? 0, paid: paidUsers, byPlan },
      organizations: { total: Object.values(orgStatus).reduce((a, b) => a + b, 0), new: orgsNew, byStatus: orgStatus },
      signupsPerDay: Object.entries(perDay).map(([date, count]) => ({ date, count })),
    },
    ai: {
      agents: { total: Object.values(agentStatus).reduce((a, b) => a + b, 0), byStatus: agentStatus, byKind: toMap(agentsByKind as { kind: string; _count: { _all: number } }[], (r) => r.kind) },
      chats: chatsInWindow, leads: leadsNew, appointments: apptsNew,
    },
    channels: {
      telegram: toMap(telegramByStatus as { status: string; _count: { _all: number } }[], (r) => r.status),
      whatsappConnections: toMap(waConnByStatus as { status: string; _count: { _all: number } }[], (r) => r.status),
      whatsappNumbers: waNumbers,
      whatsappDeployments: toMap(waDeployByStatus as { status: string; _count: { _all: number } }[], (r) => r.status),
      messages: { whatsappIn: wa.in ?? wa.inbound ?? 0, whatsappOut: wa.out ?? wa.outbound ?? 0, whatsappByDirection: wa, telegramUpdates: tgUpdates },
    },
    finance: {
      revenueByCurrency: paymentsOk.map((r) => ({ currency: r.currency ?? 'unrecorded', amountMinor: r._sum.amount ?? 0, payments: r._count._all })),
      failedPayments: paymentsFailed, trialsStarted, refundsPendingReview: refundsPending,
    },
    attention: { openTickets: ticketsOpen, refundsPendingReview: refundsPending, suspendedUsers: usersSuspended, suspendedOrgs: orgStatus.suspended ?? 0, webhooksUnhealthy: webhookFailed, failedPayments: paymentsFailed },
    developer: { apiKeysActive, apiKeysRevoked },
    recent: { users: recentUsers, payments: recentPayments },
    notTracked: [
      'AI executions, success/failure and latency (no per-execution log exists yet)',
      'Monthly recurring revenue and gross margin (needs plan period and currency conversion rules)',
      'Credits consumed platform-wide (the ledger is per organization or user)',
      'System health for database, queues, workers and email (no health checks recorded yet)',
    ],
  };
}
