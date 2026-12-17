import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordHistory } from './history';
import type { RefundDecision } from './policy';

/**
 * Refund review. A refund the provider reports opens a REVIEW row; it never changes anyone's access. Only a decision recorded by an
 * admin (keep_access or revoke_access) can, and that decision is idempotent: repeating it is harmless, contradicting it is refused.
 */
const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export interface ParsedRefund { providerRefundId: string; reference: string | null; amount: number | null; currency: string | null; status: string }

/** Reads a provider refund event defensively (the payload shape is not guaranteed). Null = not recognisable as a refund. */
export function parseRefund(d: Record<string, unknown>): ParsedRefund | null {
  const tx = obj(d.transaction);
  const providerRefundId = str(d.refund_reference) || str(d.id) || str(d.reference);
  if (!providerRefundId) return null;
  const amount = Number.isFinite(Number(d.amount)) && d.amount !== null && d.amount !== '' ? Math.trunc(Number(d.amount)) : null;
  return {
    providerRefundId: providerRefundId.slice(0, 120),
    reference: (str(d.transaction_reference) || str(tx.reference) || null)?.slice(0, 191) ?? null,
    amount, currency: str(d.currency).slice(0, 3).toUpperCase() || null,
    status: (str(d.status) || 'pending').toLowerCase().slice(0, 20),
  };
}

type Tx = Prisma.TransactionClient;

/** Opens (or updates) the review for a refund event. The review fields of an already-decided refund are never touched. */
export async function openRefundReview(tx: Tx, p: ParsedRefund, eventId: string): Promise<{ refundId: string; created: boolean; userId: string | null }> {
  const payment = p.reference ? await tx.payment.findUnique({ where: { reference: p.reference }, select: { id: true, userId: true } }) : null;
  const existing = await tx.paymentRefund.findUnique({ where: { providerRefundId: p.providerRefundId } });
  if (existing) {
    await tx.paymentRefund.update({ where: { id: existing.id }, data: { providerStatus: p.status, amount: p.amount ?? existing.amount, currency: p.currency ?? existing.currency } });
    return { refundId: existing.id, created: false, userId: existing.userId };
  }
  const created = await tx.paymentRefund.create({
    data: { providerRefundId: p.providerRefundId, reference: p.reference, amount: p.amount, currency: p.currency, providerStatus: p.status, paymentId: payment?.id ?? null, userId: payment?.userId ?? null, eventId },
  });
  if (payment?.userId) {
    await recordHistory(tx, { userId: payment.userId, kind: 'refund_review_opened', dedupeKey: `refund:${p.providerRefundId}:opened`, paymentRef: p.reference, eventId, data: { providerRefundId: p.providerRefundId, amount: p.amount, currency: p.currency } });
  }
  await tx.adminAuditLog.create({ data: { actorEmail: 'system', action: 'refund_review_opened', title: `Refund ${p.providerRefundId} needs review${p.reference ? ` (charge ${p.reference})` : ''}`.slice(0, 190) } });
  return { refundId: created.id, created: true, userId: payment?.userId ?? null };
}

export type DecideResult =
  | { ok: true; refund: { id: string; decision: RefundDecision; accessRevoked: boolean }; repeated: boolean }
  | { ok: false; code: 'NOT_FOUND' | 'CONFLICT'; message: string };

/** Records the review decision. `revoke_access` moves the user to the free plan; `keep_access` changes nothing but the record. */
export async function decideRefund(id: string, input: { decision: RefundDecision; note?: string; adminEmail: string }): Promise<DecideResult> {
  const note = (input.note ?? '').trim().slice(0, 500) || null;
  return prisma.$transaction(async (tx) => {
    const r = await tx.paymentRefund.findUnique({ where: { id } });
    if (!r) return { ok: false, code: 'NOT_FOUND', message: 'Refund not found.' } as const;
    if (r.reviewStatus === 'decided') {
      return r.decision === input.decision
        ? ({ ok: true, repeated: true, refund: { id: r.id, decision: input.decision, accessRevoked: !!r.accessChangedAt } } as const)
        : ({ ok: false, code: 'CONFLICT', message: `This refund was already decided: ${r.decision}.` } as const);
    }
    // Claim the decision: only one concurrent request can move it out of pending_review.
    const claimed = await tx.paymentRefund.updateMany({ where: { id, reviewStatus: 'pending_review' }, data: { reviewStatus: 'decided', decision: input.decision, decisionNote: note, decidedBy: input.adminEmail.slice(0, 190), decidedAt: new Date() } });
    if (claimed.count !== 1) return { ok: false, code: 'CONFLICT', message: 'This refund was decided by someone else a moment ago.' } as const;

    let accessRevoked = false;
    if (input.decision === 'revoke_access' && r.userId) {
      const u = await tx.user.findUnique({ where: { id: r.userId }, select: { plan: true } });
      if (u && u.plan !== 'free') {
        await tx.user.update({ where: { id: r.userId }, data: { plan: 'free', planExpiresAt: null, graceEndsAt: null, expiryReminderSentAt: null } });
        await tx.paymentRefund.update({ where: { id }, data: { accessChangedAt: new Date() } });
        await recordHistory(tx, { userId: r.userId, kind: 'access_revoked_after_refund', dedupeKey: `refund:${r.providerRefundId}:revoked`, fromPlan: u.plan, toPlan: 'free', paymentRef: r.reference, actorType: 'admin', actorId: input.adminEmail, data: { refundId: r.id, note } });
        accessRevoked = true;
      }
    }
    await tx.adminAuditLog.create({ data: { actorEmail: input.adminEmail.slice(0, 190), action: `refund_${input.decision}`, title: `Refund ${r.providerRefundId}: ${input.decision === 'keep_access' ? 'access kept' : accessRevoked ? 'access revoked' : 'access revoke requested (user already on free)'}`.slice(0, 190), detail: note } });
    return { ok: true, repeated: false, refund: { id, decision: input.decision, accessRevoked } } as const;
  });
}
