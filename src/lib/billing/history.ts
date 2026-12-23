import type { Prisma, PrismaClient } from '@prisma/client';
import { recordAuditSafe } from '@/lib/audit/service';

/** Anything with the model delegates: the app client or an interactive-transaction client. */
export type Db = PrismaClient | Prisma.TransactionClient;

export interface HistoryInput {
  userId: string;
  kind: string;
  /** Unique per logical fact ("evt:<eventId>:<userId>:grace_started"), so writing it twice is harmless. */
  dedupeKey: string;
  fromPlan?: string | null;
  toPlan?: string | null;
  periodEnd?: Date | null;
  graceEndsAt?: Date | null;
  paymentRef?: string | null;
  eventId?: string | null;
  actorType?: 'system' | 'admin' | 'user';
  actorId?: string | null;
  data?: Prisma.InputJsonValue;
}

const isDuplicate = (e: unknown) => (e as { code?: string })?.code === 'P2002';

/** Appends one history row. Returns false (and writes nothing) when the same fact was already recorded. */
export async function recordHistory(db: Db, h: HistoryInput): Promise<boolean> {
  try {
    await db.subscriptionHistory.create({
      data: {
        userId: h.userId, kind: h.kind, dedupeKey: h.dedupeKey.slice(0, 190),
        fromPlan: h.fromPlan ?? null, toPlan: h.toPlan ?? null, periodEnd: h.periodEnd ?? null, graceEndsAt: h.graceEndsAt ?? null,
        paymentRef: h.paymentRef ?? null, eventId: h.eventId ?? null,
        actorType: h.actorType ?? 'system', actorId: h.actorId ?? null, data: h.data,
      },
    });
    await mirrorToOrgs(db, h);
    return true;
  } catch (e) {
    if (isDuplicate(e)) return false;
    throw e;
  }
}

const BILLING_ACTION = (kind: string) => (/^(activated|renewed|upgraded|downgraded|expired|cancelled|refunded)$/.test(kind) ? 'billing.plan_changed' : /payment|charge|refund/.test(kind) ? 'billing.payment' : 'billing.subscription_changed');

/** The plan belongs to a person; the organizations they OWN see it in their security & audit trail. Only plan names and a payment reference: never card or provider details. */
async function mirrorToOrgs(db: Db, h: HistoryInput): Promise<void> {
  try {
    const owned = await db.membership.findMany({ where: { userId: h.userId, role: 'owner', status: 'active', org: { status: 'active' } }, select: { orgId: true }, take: 5 });
    for (const m of owned) await recordAuditSafe(db, { orgId: m.orgId, actorType: h.actorType === 'user' ? 'user' : h.actorType === 'admin' ? 'admin' : 'system', actorId: h.actorType === 'user' ? h.actorId ?? h.userId : null, action: BILLING_ACTION(h.kind), targetType: 'subscription', description: `Billing: ${h.kind.replace(/_/g, ' ')}`, before: h.fromPlan ? { plan: h.fromPlan } : undefined, after: h.toPlan ? { plan: h.toPlan } : undefined, meta: { event: h.kind, reference: h.paymentRef ?? undefined }, dedupeKey: `bh:${h.dedupeKey}:${m.orgId}`.slice(0, 120) });
  } catch { /* the billing record is already saved; the mirror must not undo it */ }
}
