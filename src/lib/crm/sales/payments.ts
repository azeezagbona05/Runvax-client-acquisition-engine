/**
 * Money received for a sale. Somebody RECORDS a payment; it counts only once somebody allowed to has CONFIRMED the money arrived.
 * A confirmed payment is never edited or deleted. It is refunded (the money went back) or reversed (it was never real: a bounced cheque, a wrong entry),
 * and either one is a record of its own beside the original.
 */
import { Prisma, type CrmPayment } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CrmError, logInteraction, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { currencyDp, decStr, minor, parseDec, showMoney } from './money';
import { may, need } from './route';
import { audit, dateOf, lockSale, names, plain, saleScope, settle, type Tx } from './sales';
import { methodsOf, nextNumber, salesSettings } from './settings';
import { syncCommission } from './commission';
import { issueReceipt } from './receipts';
import { noticeMoney, queueNotice, sendAfter } from './customerNotices';

const ZERO = BigInt(0);
const LONG = { timeout: 20_000 };
/** The same bank reference typed with different spacing or case is the same reference. */
const extKey = (method: string, ref: string | null) => { const r = (ref ?? '').toLowerCase().replace(new RegExp('[^\\p{L}\\p{N}]+', 'gu'), ''); return r ? `${method}:${r}`.slice(0, 160) : null; };

export interface PaymentInput { amount?: unknown; method?: unknown; paidAt?: unknown; reference?: unknown; notes?: unknown; confirm?: unknown; idempotencyKey?: unknown; confirmDuplicate?: unknown }

export async function recordPayment(a: Actor, saleId: string, p: PaymentInput): Promise<{ id: string; number: string; status: string; repeated?: boolean }> {
  need(a, 'payments.record');
  if (p.confirm === true) need(a, 'payments.confirm');
  const key = cleanText(p.idempotencyKey, 80);
  const again = async () => { const r = key ? await prisma.crmPayment.findFirst({ where: { orgId: a.orgId, idempotencyKey: key, sale: saleScope(a) }, select: { id: true, number: true, status: true } }) : null; return r ? { ...r, repeated: true } : null; };
  const was = await again(); if (was) return was;
  const cfg = await salesSettings(a.orgId), method = methodsOf(cfg).find((m) => m.key === p.method && m.active);
  if (!method) throw new CrmError(400, 'Choose how it was paid.');
  const paidAt = p.paidAt ? dateOf(p.paidAt, 'date') : new Date(), reference = cleanText(p.reference, 120), externalKey = extKey(method.key, reference);
  try {
    const made = await prisma.$transaction(async (tx) => {
      const s = await lockSale(tx, a, saleId);
      if (s.status !== 'confirmed') throw new CrmError(409, s.status === 'cancelled' ? 'This sale was cancelled.' : 'Confirm the sale before recording money for it.');
      if (s.paymentStatus === 'refunded') throw new CrmError(409, 'Everything paid on this sale was refunded. Record a new sale for a new payment.');
      const dp = currencyDp(s.currency), amount = parseDec(p.amount, dp);
      if (amount === null || amount <= ZERO) throw new CrmError(400, `Enter an amount of more than zero${dp ? `, with up to ${dp} decimal places` : ', without decimals'}.`);
      const waiting = await tx.crmPayment.findMany({ where: { saleId, kind: 'payment', status: 'recorded' }, select: { amount: true } });
      const left = minor(s.outstanding, dp) - waiting.reduce((t, w) => t + minor(w.amount, dp), ZERO);
      if (amount > left) throw new CrmError(409, left > ZERO ? `That is more than is left to pay (${showMoney(decStr(left, dp), s.currency)}).` : 'This sale is already paid, or the rest is waiting to be confirmed.');
      if (externalKey) { const dup = await tx.crmPayment.findFirst({ where: { orgId: a.orgId, externalKey }, select: { number: true } }); if (dup) throw new CrmError(409, `That reference was already used for payment ${dup.number}.`); }
      if (p.confirmDuplicate !== true) {
        const near = await tx.crmPayment.findFirst({ where: { saleId, kind: 'payment', amount: decStr(amount, dp), method: method.key, status: { in: ['recorded', 'confirmed'] }, paidAt: { gte: new Date(paidAt.getTime() - 86_400_000), lte: new Date(paidAt.getTime() + 86_400_000) } }, select: { number: true } });
        if (near) throw new CrmError(409, `This looks the same as payment ${near.number}: same amount, same way, same day. Record it only if the customer really paid twice.`, 'possible_duplicate');
      }
      const number = await nextNumber(tx, a.orgId, 'payment');
      const row = await tx.crmPayment.create({ data: { orgId: a.orgId, saleId, number, amount: decStr(amount, dp), currency: s.currency, method: method.key, methodLabel: method.label, paidAt, reference, externalKey, idempotencyKey: key, notes: cleanText(p.notes, 1000), recordedById: a.userId } });
      await audit(tx, a, 'crm.payment.recorded', { type: 'crm_payment', id: row.id, name: number }, { after: { amount: row.amount.toFixed(), currency: s.currency, method: method.label, sale: s.number } });
      if (p.confirm === true) return confirmIn(tx, a, row, s.number);
      await queueNotice(tx, s, { event: 'payment_recorded', key: `pay-noted:${row.id}`, ref: { type: 'payment', id: row.id }, href: 'payments', body: `We noted your payment of ${noticeMoney(row.amount, s.currency)} for ${s.number} and are checking that it arrived.` });
      return row;
    }, LONG);
    if (made.status === 'confirmed') tellPaid(a, made);
    await sendAfter(saleId);
    return { id: made.id, number: made.number, status: made.status };
  } catch (e) {
    if ((e as { code?: string })?.code === 'P2002') { const r = await again(); if (r) return r; throw new CrmError(409, 'That payment was already recorded.'); }
    throw e;
  }
}

/** Marks it received and brings everything that depends on it up to date. The sale is already locked. */
async function confirmIn(tx: Tx, a: Actor, p: CrmPayment, saleNumber: string): Promise<CrmPayment> {
  const row = await tx.crmPayment.update({ where: { id: p.id }, data: { status: 'confirmed', confirmedById: a.userId, confirmedAt: new Date() } });
  const s = await settle(tx, p.saleId);
  await audit(tx, a, 'crm.payment.confirmed', { type: 'crm_payment', id: p.id, name: p.number }, { after: { amount: p.amount.toFixed(), currency: p.currency, sale: saleNumber, outstanding: s.outstanding.toFixed() } });
  await syncCommission(tx, p.saleId, `Payment ${p.number} was confirmed`, p.id);
  const r = (await salesSettings(a.orgId, tx)).autoReceipt ? await issueReceipt(tx, a.orgId, p.id, null) : null, left = minor(s.outstanding, 3) > ZERO ? `${noticeMoney(s.outstanding, s.currency)} is left to pay.` : 'Nothing is left to pay.';
  await queueNotice(tx, s, { event: 'payment_confirmed', key: `pay:${p.id}`, ref: { type: 'payment', id: p.id }, href: r ? 'receipts' : 'payments', body: `We received your payment of ${noticeMoney(p.amount, p.currency)} for ${s.number}.${r ? ` Your receipt is ${r.number}.` : ''} ${left}` });
  if (r) await queueNotice(tx, s, { event: 'receipt_issued', unless: 'payment_confirmed', key: `receipt:${r.id}`, ref: { type: 'receipt', id: r.id }, href: 'receipts', body: `Your receipt ${r.number} for ${noticeMoney(r.amount, r.currency)} is ready. ${left}` });
  if (s.contactId) await logInteraction(tx, { orgId: a.orgId, contactId: s.contactId, kind: 'system', summary: `Payment ${p.number} received for sale ${s.number}`, actorId: a.userId, refType: 'sale', refId: s.id });
  return row;
}
/** After it is saved: automations and the salesperson. Neither can undo the payment. */
function tellPaid(a: Actor, p: CrmPayment) {
  void (async () => {
    const s = await prisma.crmSale.findUnique({ where: { id: p.saleId } }); if (!s) return;
    if (s.contactId) await (await import('../automation/engine')).fireTrigger(a.orgId, 'payment_received', { contactId: s.contactId, leadId: s.leadId, opportunityId: s.opportunityId, refKey: `pay:${p.id}` });
    await (await import('../core/notify')).notify(a.orgId, [s.salespersonId], { kind: 'sale', title: `Payment received for ${s.number}`, body: `${showMoney(p.amount.toFixed(), p.currency)} from ${s.customerName}`, href: `/crm/sales/${s.id}`, key: `pay:${p.id}`, actorId: a.userId });
  })().catch(() => null);
}

/** The payment's sale, locked, then the payment as it is now. Always in that order, so nothing can deadlock. */
async function take(tx: Tx, a: Actor, id: string, saleId: string) {
  const s = await lockSale(tx, a, saleId), p = await tx.crmPayment.findFirstOrThrow({ where: { id, orgId: a.orgId } });
  return { s, p };
}
async function saleOf(a: Actor, id: string) {
  const p = await prisma.crmPayment.findFirst({ where: { id, orgId: a.orgId, sale: saleScope(a) }, select: { saleId: true } });
  if (!p) throw new CrmError(404, 'Payment not found');
  return p.saleId;
}

export async function confirmPayment(a: Actor, id: string) {
  need(a, 'payments.confirm');
  const saleId = await saleOf(a, id);
  const row = await prisma.$transaction(async (tx) => {
    const { s, p } = await take(tx, a, id, saleId);
    if (p.status === 'confirmed') return null; // pressed twice
    if (p.status !== 'recorded') throw new CrmError(409, 'This payment can no longer be confirmed.');
    if (s.status !== 'confirmed') throw new CrmError(409, 'The sale is not confirmed.');
    if (minor(p.amount, 3) > minor(s.outstanding, 3)) throw new CrmError(409, `That is more than is left to pay (${showMoney(s.outstanding.toFixed(), s.currency)}). Reject it and record the right amount.`);
    return confirmIn(tx, a, p, s.number);
  }, LONG);
  if (row) tellPaid(a, row);
  await sendAfter(saleId);
}

export async function rejectPayment(a: Actor, id: string, reasonIn: unknown) {
  need(a, 'payments.confirm');
  const reason = cleanText(reasonIn, 300); if (!reason) throw new CrmError(400, 'Say why it is being rejected.');
  const saleId = await saleOf(a, id);
  await prisma.$transaction(async (tx) => {
    const { s, p } = await take(tx, a, id, saleId);
    if (p.status !== 'recorded') throw new CrmError(409, 'Only a payment that is waiting to be confirmed can be rejected.');
    await tx.crmPayment.update({ where: { id }, data: { status: 'rejected', rejectedById: a.userId, rejectedAt: new Date(), rejectReason: reason, externalKey: null } });
    await audit(tx, a, 'crm.payment.rejected', { type: 'crm_payment', id, name: p.number }, { meta: { reason, sale: s.number } });
  }, LONG);
}

/** Money given back. Some or all of one payment, never more than is left of it. */
export async function refundPayment(a: Actor, id: string, p: { amount?: unknown; method?: unknown; reason?: unknown; reference?: unknown; paidAt?: unknown; idempotencyKey?: unknown }): Promise<{ id: string; number: string }> {
  need(a, 'payments.refund');
  const reason = cleanText(p.reason, 300); if (!reason) throw new CrmError(400, 'Say why it is being refunded.');
  const key = cleanText(p.idempotencyKey, 80), saleId = await saleOf(a, id);
  const again = async () => (key ? prisma.crmPayment.findFirst({ where: { orgId: a.orgId, idempotencyKey: key, ofPaymentId: id }, select: { id: true, number: true } }) : null);
  const was = await again(); if (was) return was;
  const cfg = await salesSettings(a.orgId), when = p.paidAt ? dateOf(p.paidAt, 'date') : new Date(), reference = cleanText(p.reference, 120);
  try {
    const made = await prisma.$transaction(async (tx) => {
      const { s, p: orig } = await take(tx, a, id, saleId);
      if (orig.kind !== 'payment' || orig.status !== 'confirmed') throw new CrmError(409, 'Only a confirmed payment can be refunded.');
      const dp = currencyDp(s.currency), back = await refundedOf(tx, id, dp), left = minor(orig.amount, dp) - back;
      const amount = p.amount === undefined || p.amount === '' ? left : parseDec(p.amount, dp);
      if (amount === null || amount <= ZERO) throw new CrmError(400, 'Enter an amount of more than zero.');
      if (amount > left) throw new CrmError(409, left > ZERO ? `Only ${showMoney(decStr(left, dp), s.currency)} of this payment is left to refund.` : 'This payment was already refunded in full.');
      const method = p.method ? methodsOf(cfg).find((m) => m.key === p.method) : { key: orig.method, label: orig.methodLabel };
      if (!method) throw new CrmError(400, 'Choose how it was refunded.');
      const now = new Date(), number = await nextNumber(tx, a.orgId, 'payment');
      const row = await tx.crmPayment.create({ data: { orgId: a.orgId, saleId, number, kind: 'refund', ofPaymentId: id, status: 'confirmed', amount: decStr(amount, dp), currency: s.currency, method: method.key, methodLabel: method.label, paidAt: when, reference, externalKey: extKey(`refund.${method.key}`, reference), idempotencyKey: key, notes: reason, recordedById: a.userId, confirmedById: a.userId, confirmedAt: now } });
      await settle(tx, saleId);
      await syncCommission(tx, saleId, `Payment ${orig.number} was refunded`, row.id);
      await issueReceipt(tx, a.orgId, row.id, a.userId);
      await audit(tx, a, 'crm.payment.refunded', { type: 'crm_payment', id: row.id, name: number }, { after: { amount: row.amount.toFixed(), currency: s.currency, of: orig.number, sale: s.number }, meta: { reason } });
      if (s.contactId) await logInteraction(tx, { orgId: a.orgId, contactId: s.contactId, kind: 'system', summary: `Payment ${orig.number} refunded on sale ${s.number}`, actorId: a.userId, refType: 'sale', refId: s.id });
      await queueNotice(tx, s, { event: 'payment_returned', key: `refund:${row.id}`, ref: { type: 'payment', id: row.id }, href: 'receipts', body: `We recorded a refund of ${noticeMoney(row.amount, s.currency)} to you for ${s.number}.` });
      return { id: row.id, number };
    }, LONG);
    await sendAfter(saleId);
    return made;
  } catch (e) { if ((e as { code?: string })?.code === 'P2002') { const r = await again(); if (r) return r; throw new CrmError(409, 'That refund was already recorded.'); } throw e; }
}
const refundedOf = async (tx: Tx, paymentId: string, dp: number) => (await tx.crmPayment.findMany({ where: { ofPaymentId: paymentId, kind: 'refund', status: 'confirmed' }, select: { amount: true } })).reduce((t, r) => t + minor(r.amount, dp), ZERO);

/** It should never have counted. The original stays, marked as reversed, with a record of who undid it and why. Works for a payment or for a refund entered by mistake. */
export async function reversePayment(a: Actor, id: string, reasonIn: unknown) {
  need(a, 'payments.refund');
  const reason = cleanText(reasonIn, 300); if (!reason) throw new CrmError(400, 'Say why it is being reversed.');
  const saleId = await saleOf(a, id);
  await prisma.$transaction(async (tx) => {
    const { s, p } = await take(tx, a, id, saleId);
    if (p.status === 'reversed') throw new CrmError(409, 'This was already reversed.');
    if (p.status !== 'confirmed' || p.kind === 'reversal') throw new CrmError(409, 'Only a confirmed payment or refund can be reversed.');
    if (s.status === 'cancelled') throw new CrmError(409, 'This sale was cancelled, so its payments are fixed.');
    if (p.kind === 'payment' && (await refundedOf(tx, id, 3)) > ZERO) throw new CrmError(409, 'Part of this payment was refunded. Reverse the refund first.');
    const now = new Date(), number = await nextNumber(tx, a.orgId, 'payment');
    await tx.crmPayment.update({ where: { id }, data: { status: 'reversed', externalKey: null } });
    const row = await tx.crmPayment.create({ data: { orgId: a.orgId, saleId, number, kind: 'reversal', ofPaymentId: id, status: 'confirmed', amount: p.amount, currency: p.currency, method: p.method, methodLabel: p.methodLabel, paidAt: now, notes: reason, recordedById: a.userId, confirmedById: a.userId, confirmedAt: now } });
    const after = await settle(tx, saleId);
    if (minor(after.paid, 3) > minor(after.total, 3) - minor(after.credited, 3)) throw new CrmError(409, 'Reversing this would leave more paid than the sale is worth.');
    await syncCommission(tx, saleId, `${p.kind === 'refund' ? 'Refund' : 'Payment'} ${p.number} was reversed`, row.id);
    if (await tx.crmReceipt.count({ where: { paymentId: id } })) await issueReceipt(tx, a.orgId, row.id, a.userId);
    await audit(tx, a, 'crm.payment.reversed', { type: 'crm_payment', id, name: p.number }, { before: { status: 'confirmed' }, after: { status: 'reversed', record: number }, meta: { reason, sale: s.number } });
    if (s.contactId) await logInteraction(tx, { orgId: a.orgId, contactId: s.contactId, kind: 'system', summary: `${p.kind === 'refund' ? 'Refund' : 'Payment'} ${p.number} reversed on sale ${s.number}`, actorId: a.userId, refType: 'sale', refId: s.id });
    await queueNotice(tx, s, { event: 'payment_returned', key: `reversal:${row.id}`, ref: { type: 'payment', id: row.id }, href: 'payments', body: `We corrected an entry for ${s.number}: the ${p.kind === 'refund' ? 'refund' : 'payment'} ${p.number} of ${noticeMoney(p.amount, p.currency)} no longer counts.${minor(after.outstanding, 3) > ZERO ? ` ${noticeMoney(after.outstanding, s.currency)} is left to pay.` : ''}` });
  }, LONG);
  await sendAfter(saleId);
}

export async function listPayments(a: Actor, f: { q?: string; status?: string; kind?: string; method?: string; contactId?: string; from?: string; to?: string; limit?: number; offset?: number }) {
  need(a, 'sales.view');
  const d = (v?: string) => { const x = v ? new Date(v) : null; return x && !isNaN(x.getTime()) ? x : null; }, from = d(f.from), to = d(f.to), q = f.q?.trim();
  const where: Prisma.CrmPaymentWhereInput = { AND: [{ orgId: a.orgId, sale: saleScope(a) }, ...(f.status ? [{ status: f.status }] : []), ...(f.kind ? [{ kind: f.kind }] : []), ...(f.method ? [{ method: f.method }] : []), ...(f.contactId ? [{ sale: { contactId: f.contactId } }] : []), ...(from ? [{ paidAt: { gte: from } }] : []), ...(to ? [{ paidAt: { lt: to } }] : []), ...(q ? [{ OR: [{ number: { contains: q } }, { reference: { contains: q } }, { sale: { number: { contains: q } } }, { sale: { customerName: { contains: q } } }] }] : [])] };
  const [total, rows, waiting, s] = await Promise.all([
    prisma.crmPayment.count({ where }), prisma.crmPayment.findMany({ where, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], take: Math.min(200, f.limit || 50), skip: f.offset ?? 0, include: { sale: { select: { id: true, number: true, customerName: true } }, receipt: { select: { id: true, number: true } } } }),
    prisma.crmPayment.count({ where: { orgId: a.orgId, status: 'recorded', sale: saleScope(a) } }), salesSettings(a.orgId),
  ]);
  return {
    total, waiting, currency: s.currency, methods: methodsOf(s), can: { confirm: may(a, 'payments.confirm'), refund: may(a, 'payments.refund') }, people: await names(a.orgId, rows.flatMap((r) => [r.recordedById, r.confirmedById])),
    payments: rows.map(({ orgId: _o, externalKey: _e, idempotencyKey: _i, ...r }) => ({ ...plain(r), sale: r.sale, receipt: r.receipt })),
  };
}
