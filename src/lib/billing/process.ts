import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { amountForPlan } from '@/lib/paystack';
import { paymentConfirmationHtml, paymentGraceHtml } from '@/lib/email';
import { claimEvent } from './events';
import { recordHistory } from './history';
import { sendBillingMail } from './mail';
import { MAX_EVENT_ATTEMPTS, PERIOD_DAYS, DAY_MS, graceEnd, isPaidPlan, laterOf } from './policy';
import { openRefundReview, parseRefund } from './refunds';
import { handleBusinessEvent } from '@/lib/business/subscriptions';
import { businessBillingOn } from '@/lib/business/rules';
import { alertOps } from '@/lib/ops';

/**
 * Applies ONE recorded payment event. Everything that changes money-related state happens inside a single database transaction
 * together with the event's own status, so a crash leaves the event retryable and a replay can never apply twice.
 * Emails run after commit and can never undo or fail the payment.
 */
const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export type ProcessOutcome = 'processed' | 'ignored' | 'failed' | 'dead' | 'busy' | 'skipped';
export interface ProcessResult { outcome: ProcessOutcome; note?: string }

type Tx = Prisma.TransactionClient;
type Handled = { status: 'processed' | 'ignored'; note?: string; after?: Array<() => Promise<void>> };
const ignored = (note: string): Handled => ({ status: 'ignored', note });

async function audit(tx: Tx, action: string, title: string, detail?: string) {
  await tx.adminAuditLog.create({ data: { actorEmail: 'system', action, title: title.slice(0, 190), detail: detail?.slice(0, 2000) ?? null } });
}

async function resolveUser(tx: Tx, d: Record<string, unknown>) {
  const meta = obj(d.metadata);
  const select = { id: true, email: true, name: true, plan: true, planExpiresAt: true, graceEndsAt: true } as const;
  const metaId = str(meta.userId);
  if (metaId) { const u = await tx.user.findUnique({ where: { id: metaId }, select }); if (u) return u; }
  const sub = str(d.subscription_code) || str(obj(d.subscription).subscription_code);
  if (sub) { const u = await tx.user.findFirst({ where: { paystackSubscriptionCode: sub }, select }); if (u) return u; }
  const cust = str(obj(d.customer).customer_code);
  if (cust) { const u = await tx.user.findFirst({ where: { paystackCustomerCode: cust }, select }); if (u) return u; }
  return null;
}

async function onChargeSuccess(tx: Tx, ev: { id: string; payload: Record<string, unknown>; receivedAt: Date }): Promise<Handled> {
  const d = obj(ev.payload.data);
  const reference = str(d.reference);
  if (!reference) return ignored('no_reference');
  if (str(d.status) && str(d.status) !== 'success') return ignored('charge_not_successful');

  const user = await resolveUser(tx, d);
  if (!user) { await audit(tx, 'payment_unresolved_user', `Charge ${reference} could not be matched to a user`); return ignored('user_not_found'); }

  // The plan comes from our own checkout metadata, or (for provider-initiated renewals) the plan the user is already on. Never defaulted.
  const metaPlan = str(obj(d.metadata).plan);
  const plan = isPaidPlan(metaPlan) ? metaPlan : isPaidPlan(user.plan) ? user.plan : '';
  if (!plan || !isPaidPlan(plan)) { await audit(tx, 'payment_unknown_plan', `Charge ${reference}: no valid plan`, `user ${user.id}`); return ignored('unknown_plan'); }

  const amount = Number.isFinite(Number(d.amount)) ? Math.trunc(Number(d.amount)) : 0;
  const currency = str(d.currency).toUpperCase().slice(0, 3) || null;
  const override = ev.payload.__reviewOverride === true;
  if (!override) {
    let expected: { amount: number; currency: string } | null = null;
    try { expected = await amountForPlan(plan); } catch { expected = null; }
    if (!expected || currency !== expected.currency || amount < expected.amount) {
      await audit(tx, 'payment_amount_mismatch', `Charge ${reference} paid ${amount} ${currency ?? '?'} but ${plan} costs ${expected ? `${expected.amount} ${expected.currency}` : 'an unconfigured price'}`, `user ${user.id}`);
      return ignored('amount_mismatch');
    }
  }

  const existing = await tx.payment.findUnique({ where: { reference }, select: { userId: true } });
  if (existing && existing.userId !== user.id) {
    await audit(tx, 'payment_reference_conflict', `Charge ${reference} already belongs to another user`);
    return ignored('reference_conflict');
  }
  if (existing) return { status: 'processed', note: 'already_applied' };

  const paidAt = d.paid_at && !Number.isNaN(Date.parse(str(d.paid_at))) ? new Date(str(d.paid_at)) : ev.receivedAt;
  await tx.payment.create({ data: { userId: user.id, reference, plan, amount, status: 'success', currency, provider: 'paystack', paidAt } });

  const newEnd = laterOf(user.planExpiresAt, new Date(paidAt.getTime() + PERIOD_DAYS * DAY_MS)) as Date;
  const wasPaid = isPaidPlan(user.plan) && user.planExpiresAt != null;
  const code = str(obj(d.subscription).subscription_code) || str(d.subscription_code);
  const cust = str(obj(d.customer).customer_code);
  await tx.user.update({
    where: { id: user.id },
    data: { plan, planExpiresAt: newEnd, graceEndsAt: null, expiryReminderSentAt: null, ...(cust ? { paystackCustomerCode: cust } : {}), ...(code ? { paystackSubscriptionCode: code } : {}) },
  });
  await recordHistory(tx, { userId: user.id, kind: wasPaid ? 'renewed' : 'activated', dedupeKey: `charge:${reference}`, fromPlan: user.plan, toPlan: plan, periodEnd: newEnd, paymentRef: reference, eventId: ev.id, actorType: 'system' });

  const renewal = newEnd.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
  return { status: 'processed', after: [() => sendBillingMail(user.email, `Payment confirmed — you're on ${plan.charAt(0).toUpperCase() + plan.slice(1)}`, ({ appName, appUrl }) => paymentConfirmationHtml(user.name ?? 'there', plan, amount, renewal, appUrl, appName, currency ?? 'USD'))] };
}

/** A failed renewal or a cancellation starts the grace window. It never downgrades: the cron does that once access has truly run out. */
async function onGrace(tx: Tx, ev: { id: string; eventType: string; payload: Record<string, unknown>; receivedAt: Date }): Promise<Handled> {
  const d = obj(ev.payload.data);
  const user = await resolveUser(tx, d);
  if (!user) return ignored('user_not_found');
  if (!isPaidPlan(user.plan)) return ignored('not_on_paid_plan');
  if (user.graceEndsAt) return { status: 'processed', note: 'grace_already_running' };
  const end = graceEnd(ev.receivedAt);
  await tx.user.update({ where: { id: user.id }, data: { graceEndsAt: end } });
  const ref = str(d.invoice_code) || str(d.subscription_code) || ev.id;
  await recordHistory(tx, { userId: user.id, kind: ev.eventType === 'subscription.disable' ? 'subscription_disabled' : 'payment_failed', dedupeKey: `event:${ev.id}:failed`, fromPlan: user.plan, graceEndsAt: end, paymentRef: ref, eventId: ev.id, actorType: 'system' });
  await recordHistory(tx, { userId: user.id, kind: 'grace_started', dedupeKey: `event:${ev.id}:grace`, fromPlan: user.plan, graceEndsAt: end, eventId: ev.id, actorType: 'system' });
  const label = end.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
  return { status: 'processed', after: [() => sendBillingMail(user.email, 'Action needed — we could not renew your plan', ({ appName, appUrl }) => paymentGraceHtml(user.name ?? 'there', user.plan, label, appUrl, appName))] };
}

async function onSubscriptionCreate(tx: Tx, ev: { payload: Record<string, unknown> }): Promise<Handled> {
  const d = obj(ev.payload.data);
  const sub = str(d.subscription_code), cust = str(obj(d.customer).customer_code);
  if (!sub || !cust) return ignored('missing_codes');
  await tx.user.updateMany({ where: { paystackCustomerCode: cust }, data: { paystackSubscriptionCode: sub } });
  return { status: 'processed' };
}

async function onRefund(tx: Tx, ev: { id: string; payload: Record<string, unknown> }): Promise<Handled> {
  const parsed = parseRefund(obj(ev.payload.data));
  if (!parsed) return ignored('unrecognised_refund');
  const r = await openRefundReview(tx, parsed, ev.id);
  return { status: 'processed', note: r.created ? 'review_opened' : 'review_updated' };
}

/** Claim → apply in one transaction → mark. Safe to call from the webhook, the checkout redirect, an admin replay or the cron retry. */
export async function processPaymentEvent(eventId: string, opts: { override?: boolean } = {}): Promise<ProcessResult> {
  const row = await prisma.paymentEvent.findUnique({ where: { id: eventId } });
  if (!row) return { outcome: 'skipped', note: 'not_found' };
  if (['processed', 'ignored', 'dead'].includes(row.status)) return { outcome: row.status as ProcessOutcome };
  if (!(await claimEvent(eventId))) return { outcome: 'busy' };

  const payload = { ...obj(row.payload), ...(opts.override ? { __reviewOverride: true } : {}) };
  const ev = { id: row.id, eventType: row.eventType, payload, receivedAt: row.receivedAt };
  try {
    const handled = await prisma.$transaction(async (tx) => {
      const business = businessBillingOn() ? await handleBusinessEvent(tx, row.eventType, payload, row.receivedAt) : null;
      let h: Handled;
      if (business) h = business;
      else switch (row.eventType) {
        case 'charge.success': h = await onChargeSuccess(tx, ev); break;
        case 'invoice.payment_failed': case 'subscription.disable': h = await onGrace(tx, ev); break;
        case 'subscription.create': h = await onSubscriptionCreate(tx, ev); break;
        default: h = row.eventType.startsWith('refund.') ? await onRefund(tx, ev) : ignored('unhandled_type');
      }
      await tx.paymentEvent.update({ where: { id: row.id }, data: { status: h.status, note: h.note?.slice(0, 300) ?? null, processedAt: new Date(), lockedUntil: null } });
      return h;
    }, { timeout: 15000 });
    for (const send of handled.after ?? []) await send().catch(() => {});
    return { outcome: handled.status, note: handled.note };
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'unknown error';
    const dead = row.attempts + 1 >= MAX_EVENT_ATTEMPTS;
    console.error('[billing] event failed', row.id, row.eventType, msg.slice(0, 200));
    await prisma.paymentEvent.update({ where: { id: row.id }, data: { status: dead ? 'dead' : 'failed', note: msg.slice(0, 300), lockedUntil: null } }).catch(() => {});
    if (dead) await alertOps(`payment-dead:${row.id}`, 'A payment event failed for the last time', [`Event ${row.id} (${row.eventType})`, msg.slice(0, 200), 'Replay it in Admin → Billing after fixing the cause.']);
    return { outcome: dead ? 'dead' : 'failed', note: msg.slice(0, 200) };
  }
}
