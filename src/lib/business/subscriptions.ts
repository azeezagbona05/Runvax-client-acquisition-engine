/** Checkout, provider events, cancellation and downgrade for Business Account subscriptions. */
import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { initializeTransaction, disableSubscription } from '@/lib/paystack';
import { paymentConfirmationHtml, paymentGraceHtml } from '@/lib/email';
import { sendBillingMail } from '@/lib/billing/mail';
import { alertOps } from '@/lib/ops';
import { applyKeptOrgs } from './orgs';
import { lockAccount } from './entitlements';
import { GRACE_MS, limitsOf, monthlyValue, naira, newPeriodEnd, priceFor, statusOf, type Interval } from './rules';

type Tx = Prisma.TransactionClient;
export class BillingError extends Error { constructor(message: string, readonly status = 400, readonly code = 'BILLING') { super(message); } }

const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const invoiceNumber = () => `RVX-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
const newReference = () => `rvxb_${crypto.randomBytes(12).toString('hex')}`;
const RENEWAL_WINDOW_MS = 7 * 86_400_000;

/** Starts a checkout. The browser chooses only the plan and interval; the price and account come from the server. */
export async function startCheckout(a: { accountId: string; userId: string; email: string; planCode: string; interval: Interval; ngnPerUsd?: number | null; callbackBase: string }) {
  if (!process.env.PAYSTACK_SECRET_KEY) throw new BillingError('Payments are not set up yet.', 503);
  const [plan, sub] = await Promise.all([
    prisma.billingPlan.findUnique({ where: { code: a.planCode } }),
    prisma.businessSubscription.findUnique({ where: { accountId: a.accountId }, include: { plan: true } }),
  ]);
  const current = sub?.planId === plan?.id;
  if (!plan || plan.isEnterprise || (!current && sub?.pendingPlanId !== plan.id && (!plan.isActive || !plan.isPublic))) throw new BillingError('That plan is not available.', 404);
  // A renewal of what you have keeps the price you bought at; anything else is today's price.
  const price = current && sub && sub.interval === a.interval && sub.priceKobo > 0 ? sub.priceKobo : priceFor(plan, a.interval);
  if (!price) throw new BillingError('That billing period is not available for this plan.');
  const st = statusOf(sub);
  if (sub && !current && st !== 'pending' && st !== 'expired' && st !== 'restricted' && sub.priceKobo > 0 && monthlyValue(price, a.interval) < monthlyValue(sub.priceKobo, sub.interval)) {
    const due = sub.currentPeriodEnd!.getTime() - Date.now() <= RENEWAL_WINDOW_MS;
    if (sub.pendingPlanId !== plan.id) throw new BillingError('To move to a smaller plan, use "Downgrade". It takes effect at the end of the period you have paid for.', 409, 'USE_DOWNGRADE');
    if (!due) throw new BillingError('Your downgrade is scheduled. You can pay for the new plan in the last 7 days of your current period.', 409);
  }
  if (current && sub && sub.interval === a.interval && sub.paystackSubscriptionCode && !sub.cancelAtPeriodEnd) {
    if (st === 'active') throw new BillingError('This plan already renews automatically, so there is nothing to pay now.', 409);
    // Paying by hand after a failed renewal: stop the old auto-renewal first so it cannot charge as well.
    if (!sub.paystackEmailToken || !(await disableSubscription(sub.paystackSubscriptionCode, sub.paystackEmailToken).then(() => true, () => false))) throw new BillingError('We could not stop the previous auto-renewal. Update your saved card instead, or contact support.', 409);
    await prisma.businessSubscription.update({ where: { accountId: a.accountId }, data: { paystackSubscriptionCode: null } });
  }
  const reference = newReference();
  const invoice = await prisma.billingInvoice.create({ data: { number: invoiceNumber(), accountId: a.accountId, planId: plan.id, planName: plan.name, interval: a.interval, amountKobo: price, reference, ngnPerUsd: a.ngnPerUsd ?? null } });
  const paystackPlan = (a.interval === 'year' ? plan.paystackPlanAnnual : plan.paystackPlanMonthly) ?? undefined;
  try {
    const init = await initializeTransaction({
      email: a.email, amount: price, currency: 'NGN', reference, plan: paystackPlan,
      callback_url: `${a.callbackBase}/api/payments/verify?reference=${reference}`,
      metadata: { kind: 'business', accountId: a.accountId, invoiceId: invoice.id, cancel_action: `${a.callbackBase}/client-acquisition/settings/billing` },
    });
    return { url: init.authorization_url, reference };
  } catch (e) {
    await prisma.billingInvoice.update({ where: { id: invoice.id }, data: { status: 'failed', failureReason: 'Checkout could not be started' } });
    console.error('[business billing] initialize failed:', e instanceof Error ? e.message : e);
    throw new BillingError('The payment page could not be opened. Please try again.', 502);
  }
}

/** Switch an old auto-renewal off. If that fails the customer could be charged twice, so it is recorded and raised. */
export async function stopRenewal(accountId: string, code: string, token: string | null): Promise<boolean> {
  const ok = !!token && await disableSubscription(code, token).then(() => true, () => false);
  if (!ok) {
    await prisma.billingEvent.create({ data: { accountId, action: 'autorenew.disable_failed', actorType: 'system', data: { subscription: code } } }).catch(() => {});
    await alertOps(`disable-failed:${code}`, 'An old auto-renewal could not be switched off', [`Business account ${accountId}`, `Paystack subscription ${code}`, 'Disable it in the Paystack dashboard, or the customer may be charged twice.']);
  }
  return ok;
}

type Handled = { status: 'processed' | 'ignored'; note?: string; after?: Array<() => Promise<void>> };
const ignored = (note: string): Handled => ({ status: 'ignored', note });

async function ownerEmail(tx: Tx, accountId: string) {
  const acc = await tx.businessAccount.findUniqueOrThrow({ where: { id: accountId } });
  return tx.user.findUnique({ where: { id: acc.ownerUserId }, select: { id: true, email: true, name: true, plan: true, planExpiresAt: true } });
}

async function onCharge(tx: Tx, d: Record<string, unknown>, accountId: string, receivedAt: Date, override: boolean): Promise<Handled> {
  if (str(d.status) && str(d.status) !== 'success') return ignored('charge_not_successful');
  await lockAccount(tx, accountId);
  const reference = str(d.reference);
  const amount = Number(d.amount);
  const currency = str(d.currency).toUpperCase();
  const paidAt = !Number.isNaN(Date.parse(str(d.paid_at))) ? new Date(str(d.paid_at)) : receivedAt;
  const sub = await tx.businessSubscription.findUnique({ where: { accountId } });

  let inv = await tx.billingInvoice.findUnique({ where: { reference } });
  if (!inv) {
    // A renewal the provider made itself: it must be for the plan and price this subscription actually has.
    if (!sub || sub.priceKobo <= 0) return ignored('unexpected_charge');
    const plan = await tx.billingPlan.findUniqueOrThrow({ where: { id: sub.planId } });
    inv = await tx.billingInvoice.create({ data: { number: invoiceNumber(), accountId, planId: plan.id, planName: plan.name, interval: sub.interval, amountKobo: sub.priceKobo, reference } });
  }
  if (inv.accountId !== accountId) return ignored('reference_conflict');
  if (inv.status === 'paid') return { status: 'processed', note: 'already_applied' };
  if (inv.status === 'refunded') return ignored('refunded');
  if (currency !== inv.currency || (!override && amount !== inv.amountKobo)) {
    await tx.billingEvent.create({ data: { accountId, action: 'payment.mismatch', actorType: 'system', data: { reference, amount, currency, expected: inv.amountKobo } } });
    return { ...ignored('amount_mismatch'), after: [() => alertOps(`mismatch:${reference}`, 'A customer paid an amount that does not match the invoice', [`Reference ${reference}`, `Paid ${amount} ${currency}, expected ${inv.amountKobo} ${inv.currency}`, 'Their plan was not activated. Review it in Admin → Billing.'])] };
  }

  const plan = await tx.billingPlan.findUniqueOrThrow({ where: { id: inv.planId } });
  const interval = inv.interval as Interval;
  const samePlan = sub?.planId === plan.id && sub.interval === interval;
  const end = newPeriodEnd({ paidAt, interval, priceKobo: inv.amountKobo, current: sub ? { end: sub.currentPeriodEnd, samePlan, priceKobo: sub.priceKobo, interval: sub.interval } : null });
  const cust = str(obj(d.customer).customer_code) || undefined;
  const code = str(obj(d.subscription).subscription_code) || str(d.subscription_code) || undefined;
  // Renewing keeps the limits bought; a different plan brings that plan's limits.
  // The auto-renewal for the plan just paid for, if it was reported ahead of this charge.
  const paidPlanCode = interval === 'year' ? plan.paystackPlanAnnual : plan.paystackPlanMonthly;
  const early = !samePlan && sub?.nextSubscriptionCode && sub.nextPlanCode === paidPlanCode ? sub : null;
  const limits = sub && sub.planId === plan.id ? (sub.limits as Prisma.InputJsonValue) : (limitsOf(plan) as unknown as Prisma.InputJsonValue);
  const changes = {
    planId: plan.id, interval, priceKobo: inv.amountKobo, limits, currentPeriodEnd: end, graceEndsAt: null, cancelAtPeriodEnd: false,
    paystackCustomerCode: cust,
    // On a plan change the old auto-renewal is switched off below; the new one reports its own code.
    ...(early ? { paystackSubscriptionCode: early.nextSubscriptionCode, paystackEmailToken: early.nextEmailToken }
      : code ? { paystackSubscriptionCode: code } : sub && !samePlan ? { paystackSubscriptionCode: null } : {}),
    ...(samePlan ? {} : { nextSubscriptionCode: null, nextEmailToken: null, nextPlanCode: null }),
  };
  await tx.businessSubscription.upsert({ where: { accountId }, create: { accountId, ...changes }, update: changes });
  await tx.billingInvoice.update({ where: { id: inv.id }, data: { status: 'paid', paidAt, periodStart: paidAt, periodEnd: end, failureReason: null } });

  const max = (limits as { organizations: number }).organizations;
  const switched = sub?.pendingPlanId === plan.id;
  if (switched) await applyKeptOrgs(tx, accountId, (sub.pendingKeepOrgIds as string[] | null) ?? [], max);
  // Enough room again (an upgrade): everything comes back.
  else if (await tx.organization.count({ where: { businessAccountId: accountId, status: { not: 'closed' } } }) <= max) await tx.organization.updateMany({ where: { businessAccountId: accountId }, data: { planRestricted: false } });
  if (switched || !samePlan) await tx.businessSubscription.update({ where: { accountId }, data: { pendingPlanId: null, pendingKeepOrgIds: [] } });
  await tx.billingEvent.create({ data: { accountId, action: !sub ? 'subscription.created' : samePlan ? 'subscription.renewed' : switched ? 'subscription.downgraded' : 'subscription.upgraded', actorType: 'system', data: { reference, plan: plan.name, amount: inv.amountKobo } } });

  // The owner's own account gets the plan level too, so daily limits and background jobs see it. A higher plan they already have is kept.
  const owner = await ownerEmail(tx, accountId);
  if (owner && (owner.plan === 'free' || owner.plan === plan.appPlan || plan.appPlan === 'agency')) {
    await tx.user.update({ where: { id: owner.id }, data: { plan: plan.appPlan, planExpiresAt: owner.planExpiresAt && owner.planExpiresAt > end ? owner.planExpiresAt : end, graceEndsAt: null, expiryReminderSentAt: null } });
  }

  const old = sub?.paystackSubscriptionCode;
  const after: Array<() => Promise<void>> = [() => sendBillingMail(owner?.email, `Payment received — ${plan.name} plan`, ({ appName, appUrl }) => paymentConfirmationHtml(owner?.name ?? 'there', plan.name, inv.amountKobo, end.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), appUrl, appName, 'NGN'))];
  // A new auto-renewal replaces the old one; leaving both would charge twice.
  if (!samePlan && old && old !== code && old !== early?.nextSubscriptionCode) after.push(async () => { await stopRenewal(accountId, old, sub.paystackEmailToken); });
  return { status: 'processed', after };
}

/**
 * Is this provider event about a Business Account? Returns null when it is not, so the per-user path handles it unchanged.
 * Matching never relies on the customer code alone (the same person may also hold an old per-user plan).
 */
export async function handleBusinessEvent(tx: Tx, eventType: string, payload: Record<string, unknown>, receivedAt: Date): Promise<Handled | null> {
  const d = obj(payload.data);
  const meta = obj(d.metadata);
  const reference = str(d.reference) || str(d.transaction_reference) || str(obj(d.transaction).reference);
  const subCode = str(d.subscription_code) || str(obj(d.subscription).subscription_code);
  const planCode = str(obj(d.plan).plan_code);
  const cust = str(obj(d.customer).customer_code);

  const invoice = reference ? await tx.billingInvoice.findUnique({ where: { reference }, select: { id: true, accountId: true } }) : null;
  let accountId = invoice?.accountId ?? null;
  if (!accountId && subCode) accountId = (await tx.businessSubscription.findFirst({ where: { paystackSubscriptionCode: subCode }, select: { accountId: true } }))?.accountId ?? null;
  if (!accountId && planCode && cust) accountId = (await tx.businessSubscription.findFirst({ where: { paystackCustomerCode: cust, plan: { OR: [{ paystackPlanMonthly: planCode }, { paystackPlanAnnual: planCode }] } }, select: { accountId: true } }))?.accountId ?? null;
  if (!accountId) {
    if (meta.kind === 'business') return ignored('unknown_business_reference');
    const ours = planCode ? await tx.billingPlan.findFirst({ where: { OR: [{ paystackPlanMonthly: planCode }, { paystackPlanAnnual: planCode }] }, select: { id: true } }) : null;
    if (!ours) return null;
    // The provider can report the new auto-renewal before its first charge. Fail so it is retried, never hand it to the per-user path.
    if (eventType === 'subscription.create') throw new Error('subscription arrived before its first charge');
    return ignored('old_business_subscription');
  }

  if (eventType === 'charge.success') return onCharge(tx, d, accountId, receivedAt, payload.__reviewOverride === true);

  if (eventType === 'subscription.create') {
    const current = await tx.businessSubscription.findUnique({ where: { accountId }, include: { plan: true } });
    if (!current) return ignored('no_subscription');
    const currentPlanCode = current.interval === 'year' ? current.plan.paystackPlanAnnual : current.plan.paystackPlanMonthly;
    // Paystack can report the new auto-renewal before the charge that changes the plan. Keeping it apart means the
    // charge switches off the old one, not this one.
    const forAnotherPlan = !!(planCode && currentPlanCode && planCode !== currentPlanCode && subCode);
    await tx.businessSubscription.update({
      where: { accountId },
      data: forAnotherPlan
        ? { nextSubscriptionCode: subCode, nextEmailToken: str(d.email_token) || null, nextPlanCode: planCode }
        : { paystackSubscriptionCode: subCode || undefined, paystackEmailToken: str(d.email_token) || undefined, nextSubscriptionCode: null, nextEmailToken: null, nextPlanCode: null },
    });
    return { status: 'processed', ...(forAnotherPlan ? { note: 'held_for_plan_change' } : {}) };
  }
  const sub = await tx.businessSubscription.findUnique({ where: { accountId }, include: { plan: true } });
  if (!sub) return ignored('no_subscription');
  // An old auto-renewal being switched off after an upgrade or cancellation is not a failure.
  if (eventType === 'subscription.disable' || eventType === 'invoice.payment_failed') {
    if (subCode && subCode !== sub.paystackSubscriptionCode && (sub.paystackSubscriptionCode || eventType === 'subscription.disable')) return ignored('old_subscription');
    if (eventType === 'subscription.disable' && (sub.cancelAtPeriodEnd || sub.pendingPlanId)) return { status: 'processed', note: 'expected_disable' };
    if (sub.graceEndsAt) return { status: 'processed', note: 'grace_already_running' };
    const graceEndsAt = new Date(Math.max(receivedAt.getTime(), sub.currentPeriodEnd?.getTime() ?? 0) + GRACE_MS);
    await tx.businessSubscription.update({ where: { accountId }, data: { graceEndsAt } });
    await tx.billingEvent.create({ data: { accountId, action: 'payment.failed', actorType: 'system', data: { reference: str(d.invoice_code) || subCode } } });
    const owner = await ownerEmail(tx, accountId);
    return { status: 'processed', after: [() => sendBillingMail(owner?.email, 'Action needed — we could not renew your plan', ({ appName, appUrl }) => paymentGraceHtml(owner?.name ?? 'there', sub.plan.name, graceEndsAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), appUrl, appName))] };
  }
  if (eventType.startsWith('refund.')) {
    // Recorded for review; access changes only if an administrator suspends the subscription.
    if (str(d.status) === 'processed' && invoice) await tx.billingInvoice.update({ where: { id: invoice.id }, data: { status: 'refunded' } });
    await tx.billingEvent.create({ data: { accountId, action: 'refund.reported', actorType: 'system', data: { reference, status: str(d.status), amount: Number(d.amount) || null } } });
    return { status: 'processed' };
  }
  return ignored('unhandled_type');
}

/** Stop future renewals. Access continues to the end of the period already paid for. */
export async function setCancel(accountId: string, actorType: 'user' | 'admin', actorId: string, cancel: boolean, reason?: string) {
  const sub = await prisma.businessSubscription.findUnique({ where: { accountId } });
  if (!sub?.currentPeriodEnd) throw new BillingError('There is no subscription to change.', 404);
  await prisma.businessSubscription.update({ where: { accountId }, data: { cancelAtPeriodEnd: cancel, ...(cancel ? { pendingPlanId: null, pendingKeepOrgIds: [] } : {}) } });
  await prisma.billingEvent.create({ data: { accountId, action: cancel ? 'subscription.cancelled' : 'subscription.resumed', actorType, actorId, reason } });
  let autoRenewStopped = true;
  if (cancel && sub.paystackSubscriptionCode) {
    autoRenewStopped = await stopRenewal(accountId, sub.paystackSubscriptionCode, sub.paystackEmailToken);
  }
  // One reported for a plan change that never completed must not start charging either.
  if (cancel && sub.nextSubscriptionCode) autoRenewStopped = (await stopRenewal(accountId, sub.nextSubscriptionCode, sub.nextEmailToken)) && autoRenewStopped;
  return { autoRenewStopped };
}

/** Choose a smaller plan. It takes effect with the next payment; if too many organizations exist the owner must say which stay usable. */
export async function scheduleDowngrade(accountId: string, userId: string, planCode: string | null, keepOrgIds: string[] = []) {
  const [sub, plan] = await Promise.all([
    prisma.businessSubscription.findUnique({ where: { accountId } }),
    planCode ? prisma.billingPlan.findUnique({ where: { code: planCode } }) : null,
  ]);
  if (!sub) throw new BillingError('There is no subscription to change.', 404);
  if (!planCode) { await prisma.businessSubscription.update({ where: { accountId }, data: { pendingPlanId: null, pendingKeepOrgIds: [] } }); return; }
  if (!plan || !plan.isActive || !plan.isPublic || plan.isEnterprise || plan.id === sub.planId) throw new BillingError('That plan is not available.', 404);
  const orgs = await prisma.organization.findMany({ where: { businessAccountId: accountId, status: { not: 'closed' } }, select: { id: true, legacyOwnerUserId: true } });
  let keep: string[] = [];
  if (orgs.length > plan.maxOrganizations) {
    keep = orgs.filter((o) => o.legacyOwnerUserId || keepOrgIds.includes(o.id)).map((o) => o.id);
    if (keep.length !== plan.maxOrganizations) throw new BillingError(`Choose exactly ${plan.maxOrganizations} organisation(s) to keep active. The others become read-only; nothing is deleted.`, 409, 'CHOOSE_ORGS');
  }
  await prisma.businessSubscription.update({ where: { accountId }, data: { pendingPlanId: plan.id, pendingKeepOrgIds: keep } });
  await prisma.billingEvent.create({ data: { accountId, action: 'downgrade.scheduled', actorType: 'user', actorId: userId, data: { plan: plan.name, keep } } });
  // Stop the old price renewing; the new plan is paid for through checkout.
  if (sub.paystackSubscriptionCode) await stopRenewal(accountId, sub.paystackSubscriptionCode, sub.paystackEmailToken);
}

export { naira };
