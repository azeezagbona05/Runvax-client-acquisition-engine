/**
 * Credit notes: taking something off what a customer still owes on an issued invoice, without touching the invoice and without money moving.
 * It covers only what is unpaid. Money that was already received goes back as a refund, which has its own record and receipt.
 */
import { Prisma, type CrmCreditNote } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CrmError, logInteraction, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { syncCommission } from './commission';
import { noticeMoney, queueNotice, sendAfter } from './customerNotices';
import type { DocSnapshot } from './docTypes';
import { currencyDp, decStr, minor, parseDec, share, showMoney } from './money';
import { need } from './route';
import { audit, lockSale, names, plain, saleScope, settle } from './sales';
import { nextNumber } from './settings';

const ZERO = BigInt(0), LONG = { timeout: 20_000 };
export const creditView = (c: CrmCreditNote) => { const { orgId: _o, snapshot: _s, idempotencyKey: _k, ...x } = c; return plain(x); };

export async function issueCredit(a: Actor, invoiceId: string, p: { amount?: unknown; reason?: unknown; idempotencyKey?: unknown }): Promise<{ id: string; number: string; repeated?: boolean }> {
  need(a, 'invoices.manage'); need(a, 'payments.refund'); // it forgives money, so it takes the same trust as giving money back
  const reason = cleanText(p.reason, 300); if (!reason) throw new CrmError(400, 'Say what the credit note is for.');
  const inv = await prisma.crmInvoice.findFirst({ where: { id: invoiceId, orgId: a.orgId, sale: saleScope(a) }, select: { saleId: true } });
  if (!inv) throw new CrmError(404, 'Invoice not found');
  const key = cleanText(p.idempotencyKey, 80), again = async () => { const r = key ? await prisma.crmCreditNote.findFirst({ where: { orgId: a.orgId, idempotencyKey: key, invoiceId }, select: { id: true, number: true } }) : null; return r ? { ...r, repeated: true } : null; };
  const was = await again(); if (was) return was;
  try {
    const made = await prisma.$transaction(async (tx) => {
      const s = await lockSale(tx, a, inv.saleId), i = await tx.crmInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      if (i.status !== 'issued' || s.status !== 'confirmed') throw new CrmError(409, i.status === 'draft' ? 'Issue the invoice first. A draft can simply be changed.' : 'This invoice was cancelled.');
      const dp = currencyDp(s.currency), amount = parseDec(p.amount, dp);
      if (amount === null || amount <= ZERO) throw new CrmError(400, 'Enter an amount of more than zero.');
      const waiting = (await tx.crmPayment.findMany({ where: { saleId: s.id, kind: 'payment', status: 'recorded' }, select: { amount: true } })).reduce((t, w) => t + minor(w.amount, dp), ZERO), left = minor(s.outstanding, dp) - waiting;
      if (amount > left) throw new CrmError(409, left > ZERO ? `Only ${showMoney(decStr(left, dp), s.currency)} can be credited: the rest is paid${waiting > ZERO ? ' or waiting to be confirmed' : ''}. To give back money that was paid, record a refund.` : 'Nothing is left to pay on this invoice. To give back money that was paid, record a refund.');
      if (amount === minor(s.total, dp) - minor(s.credited, dp)) throw new CrmError(409, 'That is everything they owe, and nothing was paid. Cancel the sale instead.');
      const number = await nextNumber(tx, a.orgId, 'credit'), now = new Date(), tax = share(amount, minor(s.taxTotal, dp), minor(s.total, dp));
      const row = await tx.crmCreditNote.create({ data: { orgId: a.orgId, saleId: s.id, invoiceId, number, amount: decStr(amount, dp), tax: decStr(tax, dp), currency: s.currency, reason, snapshot: {}, idempotencyKey: key, issuedById: a.userId, issuedAt: now } });
      const after = await settle(tx, s.id), { snapshotOf } = await import('./invoices');
      const snap: DocSnapshot = { ...(await snapshotOf(tx, a.orgId, s.id)), number, issuedAt: now.toISOString(), credit: { amount: row.amount.toFixed(), tax: row.tax.toFixed(), reason, invoice: i.number!, creditedToDate: after.credited.toFixed(), paidToDate: after.paid.toFixed(), balance: after.outstanding.toFixed() } };
      await tx.crmCreditNote.update({ where: { id: row.id }, data: { snapshot: snap as unknown as Prisma.InputJsonValue } });
      await syncCommission(tx, s.id, `Credit note ${number} was issued`);
      await audit(tx, a, 'crm.credit.issued', { type: 'crm_credit', id: row.id, name: number }, { after: { amount: row.amount.toFixed(), currency: s.currency, invoice: i.number, sale: s.number, outstanding: after.outstanding.toFixed() }, meta: { reason } });
      if (s.contactId) await logInteraction(tx, { orgId: a.orgId, contactId: s.contactId, kind: 'system', summary: `Credit note ${number} issued on invoice ${i.number}`, actorId: a.userId, refType: 'sale', refId: s.id });
      await queueNotice(tx, s, { event: 'credit_issued', key: `credit:${row.id}`, ref: { type: 'credit', id: row.id }, href: `sales/${s.id}`, body: `Credit note ${number} takes ${noticeMoney(row.amount, s.currency)} off invoice ${i.number}. ${minor(after.outstanding, 3) > ZERO ? `${noticeMoney(after.outstanding, s.currency)} is left to pay.` : 'Nothing is left to pay.'}` });
      return { id: row.id, number };
    }, LONG);
    await sendAfter(inv.saleId);
    return made;
  } catch (e) { if ((e as { code?: string })?.code === 'P2002') { const r = await again(); if (r) return r; throw new CrmError(409, 'That credit note was already issued.'); } throw e; }
}

/** Issued by mistake. It stays on record as cancelled, and the customer owes the amount again. */
export async function cancelCredit(a: Actor, id: string, reasonIn: unknown) {
  need(a, 'invoices.manage'); need(a, 'payments.refund');
  const reason = cleanText(reasonIn, 300); if (!reason) throw new CrmError(400, 'Say why it is being cancelled.');
  const c = await prisma.crmCreditNote.findFirst({ where: { id, orgId: a.orgId, sale: saleScope(a) }, select: { saleId: true } });
  if (!c) throw new CrmError(404, 'Credit note not found');
  await prisma.$transaction(async (tx) => {
    const s = await lockSale(tx, a, c.saleId), row = await tx.crmCreditNote.findUniqueOrThrow({ where: { id } });
    if (row.status !== 'issued') throw new CrmError(409, 'This credit note was already cancelled.');
    if (s.status !== 'confirmed' || s.paymentStatus === 'refunded') throw new CrmError(409, s.status === 'confirmed' ? 'Everything paid on this sale was refunded, so its credit notes are fixed.' : 'This sale was cancelled, so its credit notes are fixed.');
    await tx.crmCreditNote.update({ where: { id }, data: { status: 'cancelled', cancelledById: a.userId, cancelledAt: new Date(), cancelReason: reason } });
    const after = await settle(tx, s.id);
    await syncCommission(tx, s.id, `Credit note ${row.number} was cancelled`);
    await audit(tx, a, 'crm.credit.cancelled', { type: 'crm_credit', id, name: row.number }, { before: { status: 'issued' }, after: { status: 'cancelled', outstanding: after.outstanding.toFixed() }, meta: { reason } });
    await queueNotice(tx, s, { event: 'sale_changed', key: `credit-off:${id}`, ref: { type: 'sale', id: s.id }, href: `sales/${s.id}`, body: `Credit note ${row.number} on purchase ${s.number} was cancelled. ${noticeMoney(after.outstanding, s.currency)} is left to pay.` });
  }, LONG);
  await sendAfter(c.saleId);
}

export async function getCredit(a: Actor, id: string) {
  need(a, 'sales.view');
  const c = await prisma.crmCreditNote.findFirst({ where: { id, orgId: a.orgId, sale: saleScope(a) }, include: { sale: { select: { number: true, customerName: true, customerEmail: true, status: true, paymentStatus: true } } } });
  if (!c) throw new CrmError(404, 'Credit note not found');
  const { sale, ...row } = c, { may } = await import('./route'), manage = may(a, 'invoices.manage');
  return { credit: { ...creditView(row), saleNumber: sale.number, customerName: sale.customerName, customerEmail: sale.customerEmail }, doc: c.snapshot as unknown as DocSnapshot, people: await names(a.orgId, [c.issuedById, c.cancelledById]), can: { send: manage, cancel: manage && may(a, 'payments.refund') && sale.status === 'confirmed' && sale.paymentStatus !== 'refunded' } };
}
