import type { Prisma, PrismaClient } from '@prisma/client';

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
    return true;
  } catch (e) {
    if (isDuplicate(e)) return false;
    throw e;
  }
}
