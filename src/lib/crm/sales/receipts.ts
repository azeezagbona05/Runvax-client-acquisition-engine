/** Receipts. One for each confirmed payment, refund or reversal, fixed the moment it is made. The database allows only one per payment. */
import { Prisma, type CrmReceipt } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { CrmError, type Actor } from '../core/service';
import { may, need } from './route';
import { lockSale, plain, saleScope, type Tx } from './sales';
import { noticeMoney, queueNotice, sendAfter } from './customerNotices';
import { nextNumber, salesSettings } from './settings';
import type { DocSnapshot } from './docTypes';

export const receiptView = (r: CrmReceipt) => { const { orgId: _o, snapshot, ...x } = r, p = (snapshot as unknown as DocSnapshot).payment; return { ...plain(x), balance: p?.balance ?? '0', method: p?.method ?? '', invoice: p?.invoice ?? null, inFull: !!p?.inFull }; };

/** Call it while the sale is locked. Asking twice gives the same receipt. */
export async function issueReceipt(tx: Tx, orgId: string, paymentId: string, by: string | null): Promise<CrmReceipt> {
  const had = await tx.crmReceipt.findUnique({ where: { paymentId } });
  if (had) return had;
  const p = await tx.crmPayment.findFirstOrThrow({ where: { id: paymentId, orgId } }), s = await tx.crmSale.findUniqueOrThrow({ where: { id: p.saleId } });
  if (p.status !== 'confirmed') throw new CrmError(409, p.status === 'recorded' ? 'Confirm the payment first. A receipt says the money arrived.' : 'This payment does not count, so it cannot have a receipt.');
  const [of, inv] = await Promise.all([p.ofPaymentId ? tx.crmPayment.findUnique({ where: { id: p.ofPaymentId }, include: { receipt: { select: { number: true } } } }) : null, tx.crmInvoice.findFirst({ where: { saleId: s.id, status: 'issued' }, select: { number: true } })]);
  const { snapshotOf } = await import('./invoices');
  const number = await nextNumber(tx, orgId, 'receipt'), now = new Date(), kind = p.kind === 'payment' ? 'receipt' : (p.kind as 'refund' | 'reversal');
  const snap: DocSnapshot = {
    ...(await snapshotOf(tx, orgId, s.id)), number, issuedAt: now.toISOString(),
    payment: { kind, number: p.number, amount: p.amount.toFixed(), method: p.methodLabel, reference: p.reference, paidAt: p.paidAt.toISOString(), of: of?.number ?? null, ofReceipt: of?.receipt?.number ?? null, reason: kind === 'receipt' ? null : p.notes, invoice: inv?.number ?? null, ...(kind === 'receipt' ? { paidBefore: s.paid.minus(p.amount).toFixed() } : {}), credited: s.credited.toFixed(), paidToDate: s.paid.toFixed(), refundedToDate: s.refunded.toFixed(), balance: s.outstanding.toFixed(), inFull: s.paymentStatus === 'paid' },
  };
  const row = await tx.crmReceipt.create({ data: { orgId, saleId: s.id, paymentId, number, kind, amount: p.amount, currency: p.currency, snapshot: snap as unknown as Prisma.InputJsonValue, issuedById: by, issuedAt: now } });
  await auditOrg(tx, { orgId, actorType: by ? 'user' : 'system', actorId: by, actorLabel: by ? null : 'RUNVAX', action: 'crm.receipt.issued', targetType: 'crm_receipt', targetId: row.id, targetName: number, after: { amount: row.amount.toFixed(), currency: row.currency, payment: p.number }, dedupeKey: `receipt:${paymentId}` });
  return row;
}

/** By hand, for organizations that do not want them made automatically. */
export async function makeReceipt(a: Actor, paymentId: string): Promise<{ id: string; number: string }> {
  need(a, 'receipts.issue');
  const p = await prisma.crmPayment.findFirst({ where: { id: paymentId, orgId: a.orgId, sale: saleScope(a) }, select: { saleId: true } });
  if (!p) throw new CrmError(404, 'Payment not found');
  const made = await prisma.$transaction(async (tx) => {
    const s = await lockSale(tx, a, p.saleId);
    const had = await tx.crmReceipt.findUnique({ where: { paymentId } }); if (had) return { id: had.id, number: had.number };
    const r = await issueReceipt(tx, a.orgId, paymentId, a.userId);
    await queueNotice(tx, s, { event: 'receipt_issued', key: `receipt:${r.id}`, ref: { type: 'receipt', id: r.id }, href: 'receipts', body: `Your receipt ${r.number} for ${noticeMoney(r.amount, r.currency)} is ready.` });
    return { id: r.id, number: r.number };
  }, { timeout: 20_000 });
  await sendAfter(p.saleId);
  return made;
}

export async function listReceipts(a: Actor, f: { q?: string; kind?: string; contactId?: string; saleId?: string; from?: string; to?: string; limit?: number; offset?: number }) {
  need(a, 'sales.view');
  const d = (v?: string) => { const x = v ? new Date(v) : null; return x && !isNaN(x.getTime()) ? x : null; }, from = d(f.from), to = d(f.to), q = f.q?.trim();
  const where: Prisma.CrmReceiptWhereInput = { AND: [{ orgId: a.orgId, sale: saleScope(a) }, ...(f.kind ? [{ kind: f.kind }] : []), ...(f.contactId ? [{ sale: { contactId: f.contactId } }] : []), ...(f.saleId ? [{ saleId: f.saleId }] : []), ...(from ? [{ issuedAt: { gte: from } }] : []), ...(to ? [{ issuedAt: { lt: to } }] : []), ...(q ? [{ OR: [{ number: { contains: q } }, { payment: { number: { contains: q } } }, { payment: { reference: { contains: q } } }, { sale: { number: { contains: q } } }, { sale: { customerName: { contains: q } } }, { sale: { invoices: { some: { number: { contains: q } } } } }] }] : [])] };
  const [total, rows, s] = await Promise.all([prisma.crmReceipt.count({ where }), prisma.crmReceipt.findMany({ where, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }], take: Math.min(200, f.limit || 50), skip: f.offset ?? 0, include: { sale: { select: { number: true, customerName: true, contactId: true } } } }), salesSettings(a.orgId)]);
  return { total, currency: s.currency, can: { send: may(a, 'receipts.issue') }, receipts: rows.map(({ sale, ...r }) => ({ ...receiptView(r as CrmReceipt), saleNumber: sale.number, customerName: sale.customerName, contactId: sale.contactId })) };
}
export async function getReceipt(a: Actor, id: string) {
  need(a, 'sales.view');
  const r = await prisma.crmReceipt.findFirst({ where: { id, orgId: a.orgId, sale: saleScope(a) }, include: { sale: { select: { number: true, customerName: true, contactId: true } } } });
  if (!r) throw new CrmError(404, 'Receipt not found');
  const { sale, ...x } = r;
  return { receipt: { ...receiptView(x as CrmReceipt), saleNumber: sale.number, customerName: sale.customerName, contactId: sale.contactId }, doc: r.snapshot as unknown as DocSnapshot, can: { send: may(a, 'receipts.issue') } };
}
