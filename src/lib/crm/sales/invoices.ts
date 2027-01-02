/** Invoices. A draft has no number; issuing gives it one and fixes what it says. Paid, part paid and overdue are worked out from the sale, never typed in. */
import { Prisma, type CrmInvoice, type CrmSale } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CrmError, logInteraction, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { addDays, parseDateKey, wallOf, wallToInstant } from '../scheduling/time';
import { getSettings } from '../scheduling/service';
import { may, need } from './route';
import { audit, lockSale, names, plain, saleScope, type Tx } from './sales';
import { businessDetails, nextNumber, salesSettings } from './settings';
import type { DocSnapshot } from './docTypes';
import { noticeMoney, queueNotice, sendAfter } from './customerNotices';
import { minor } from './money';

export type InvoiceState = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'overdue' | 'refunded' | 'cancelled';
export function invoiceState(i: Pick<CrmInvoice, 'status' | 'dueAt'>, s: Pick<CrmSale, 'paymentStatus'>, now = new Date()): InvoiceState {
  if (i.status !== 'issued') return i.status as InvoiceState;
  if (s.paymentStatus === 'paid' || s.paymentStatus === 'refunded') return s.paymentStatus;
  if (i.dueAt && i.dueAt < now) return 'overdue';
  return s.paymentStatus === 'partially_paid' ? 'partially_paid' : 'issued';
}
const stateWhere = (v: string, now: Date): Prisma.CrmInvoiceWhereInput | null => {
  const open = { status: 'issued', sale: { paymentStatus: { in: ['unpaid', 'partially_paid'] } } };
  return v === 'draft' || v === 'cancelled' ? { status: v } : v === 'paid' || v === 'refunded' ? { status: 'issued', sale: { paymentStatus: v } } : v === 'overdue' ? { ...open, dueAt: { lt: now } }
    : v === 'partially_paid' ? { status: 'issued', sale: { paymentStatus: v }, OR: [{ dueAt: null }, { dueAt: { gte: now } }] } : v === 'issued' ? { status: 'issued', sale: { paymentStatus: 'unpaid' }, OR: [{ dueAt: null }, { dueAt: { gte: now } }] } : v === 'open' ? open : null;
};
export const invoiceView = (i: CrmInvoice, s: CrmSale) => { const { orgId: _o, snapshot: _s, activeKey: _a, overdueAt: _d, dueSoonAt: _n, ...x } = i; return { ...plain(x), state: invoiceState(i, s), paid: s.paid.toFixed(), credited: s.credited.toFixed(), refunded: s.refunded.toFixed(), outstanding: i.status === 'cancelled' ? '0' : s.outstanding.toFixed() }; };

/** Everything a document says about a sale, copied on the day it is made. */
export async function snapshotOf(db: Tx | typeof prisma, orgId: string, saleId: string): Promise<DocSnapshot> {
  const [s, biz, cfg] = await Promise.all([db.crmSale.findUniqueOrThrow({ where: { id: saleId }, include: { items: { orderBy: { position: 'asc' } } } }), businessDetails(orgId, db), getSettings(orgId)]);
  return {
    business: biz, customer: { name: s.customerName, company: s.companyName, email: s.customerEmail, phone: s.customerPhone, address: s.customerAddress },
    saleNumber: s.number, saleDate: s.saleDate.toISOString(), currency: s.currency, timezone: cfg.timezone, note: s.customerNote,
    lines: s.items.map((i) => ({ name: i.name, description: i.description, sku: i.sku, quantity: i.quantity.toFixed(), unit: i.unitName, unitPrice: i.unitPrice.toFixed(), discount: i.discount.toFixed(), taxRate: i.taxRate.toFixed(), taxInclusive: i.taxInclusive, total: i.total.toFixed() })),
    subtotal: s.subtotal.toFixed(), discountTotal: s.discountTotal.toFixed(), taxTotal: s.taxTotal.toFixed(), taxIncluded: s.taxIncluded.toFixed(), total: s.total.toFixed(),
  };
}

/** The end of that day, where the business is. */
async function dueOn(orgId: string, v: unknown, from: Date, days: number): Promise<Date> {
  const tz = (await getSettings(orgId)).timezone, w = wallOf(from, tz);
  const d = v ? parseDateKey(String(v).slice(0, 10)) : addDays(w.y, w.m, w.d, days);
  if (!d) throw new CrmError(400, 'Choose a real due date.');
  const at = wallToInstant(d.y, d.m, d.d, 24 * 60 - 1, tz);
  if (at < from) throw new CrmError(400, 'The due date cannot be in the past.');
  if (at.getTime() > from.getTime() + 5 * 366 * 86_400_000) throw new CrmError(400, 'Choose a due date in the next five years.');
  return at;
}

/** Makes the sale's invoice, and issues it straight away when asked to. A sale has one live invoice; a second press opens the same one. */
export async function createInvoice(a: Actor, saleId: string, p: { issue?: unknown; dueAt?: unknown } = {}): Promise<{ id: string; number: string | null }> {
  need(a, 'invoices.manage');
  const made = await prisma.$transaction(async (tx) => {
    const s = await lockSale(tx, a, saleId);
    if (s.status !== 'confirmed') throw new CrmError(409, s.status === 'cancelled' ? 'This sale was cancelled.' : 'Confirm the sale before invoicing it.');
    let inv = await tx.crmInvoice.findUnique({ where: { activeKey: saleId } });
    if (!inv) {
      inv = await tx.crmInvoice.create({ data: { orgId: a.orgId, saleId, activeKey: saleId, total: s.total, currency: s.currency, createdById: a.userId, dueAt: p.dueAt ? await dueOn(a.orgId, p.dueAt, new Date(), 0) : null } });
      await audit(tx, a, 'crm.invoice.created', { type: 'crm_invoice', id: inv.id, name: `Invoice for ${s.number}` });
    }
    if (p.issue === true && inv.status === 'draft') inv = await issueIn(tx, a, inv, s, p.dueAt);
    return { id: inv.id, number: inv.number };
  }, { timeout: 20_000 });
  await sendAfter(saleId);
  return made;
}
async function issueIn(tx: Tx, a: Actor, inv: CrmInvoice, s: CrmSale, dueIn: unknown) {
  const now = new Date(), cfg = await salesSettings(a.orgId, tx), number = await nextNumber(tx, a.orgId, 'invoice');
  const dueAt = dueIn ? await dueOn(a.orgId, dueIn, now, 0) : inv.dueAt && inv.dueAt > now ? inv.dueAt : await dueOn(a.orgId, null, now, cfg.dueDays);
  const old = inv.replacesId ? await tx.crmInvoice.findFirst({ where: { id: inv.replacesId, orgId: a.orgId }, select: { number: true } }) : null;
  const snap: DocSnapshot = { ...(await snapshotOf(tx, a.orgId, s.id)), number, issuedAt: now.toISOString(), dueAt: dueAt.toISOString(), replaces: old?.number ?? null };
  const row = await tx.crmInvoice.update({ where: { id: inv.id }, data: { status: 'issued', number, issuedAt: now, dueAt, issuedById: a.userId, total: s.total, snapshot: snap as unknown as Prisma.InputJsonValue } });
  await audit(tx, a, 'crm.invoice.issued', { type: 'crm_invoice', id: inv.id, name: number }, { after: { sale: s.number, total: s.total.toFixed(), currency: s.currency, dueAt: dueAt.toISOString().slice(0, 10) } });
  if (s.contactId) await logInteraction(tx, { orgId: a.orgId, contactId: s.contactId, kind: 'system', summary: `Invoice ${number} issued for sale ${s.number}`, actorId: a.userId, refType: 'sale', refId: s.id });
  await queueNotice(tx, s, { event: 'invoice_issued', key: `inv:${inv.id}`, ref: { type: 'invoice', id: inv.id }, href: 'invoices', body: `Invoice ${number} for ${noticeMoney(s.total, s.currency)} is ready.${old?.number ? ` It replaces invoice ${old.number}.` : ''}${minor(s.outstanding, 3) > BigInt(0) ? ` ${s.outstanding.equals(s.total) ? 'It' : noticeMoney(s.outstanding, s.currency)} is due by ${await dayText(a.orgId, dueAt)}.` : ''}` });
  return row;
}
async function find(a: Actor, id: string) {
  const i = await prisma.crmInvoice.findFirst({ where: { id, orgId: a.orgId, sale: saleScope(a) }, include: { sale: true } });
  if (!i) throw new CrmError(404, 'Invoice not found');
  return i;
}
export async function issueInvoice(a: Actor, id: string, dueAt?: unknown) {
  need(a, 'invoices.manage');
  const i = await find(a, id);
  const row = await prisma.$transaction(async (tx) => {
    const s = await lockSale(tx, a, i.saleId), inv = await tx.crmInvoice.findUniqueOrThrow({ where: { id } });
    if (inv.status === 'issued') return null;
    if (inv.status !== 'draft' || s.status !== 'confirmed') throw new CrmError(409, 'This invoice was cancelled.');
    return issueIn(tx, a, inv, s, dueAt);
  }, { timeout: 20_000 });
  if (row) await sendAfter(i.saleId);
}
/** The date it has to be paid by now. What the invoice said on the day it was issued stays as it was; the new date is shown beside it. */
export async function setDue(a: Actor, id: string, dueAt: unknown) {
  need(a, 'invoices.manage');
  const i = await find(a, id);
  if (i.status === 'cancelled') throw new CrmError(409, 'This invoice was cancelled.');
  const at = await dueOn(a.orgId, dueAt || 'x', new Date(), 0);
  await prisma.$transaction(async (tx) => {
    if ((await tx.crmInvoice.updateMany({ where: { id, status: { not: 'cancelled' } }, data: { dueAt: at, overdueAt: null, dueSoonAt: null } })).count !== 1) throw new CrmError(409, 'This invoice was cancelled.');
    await audit(tx, a, 'crm.invoice.due_changed', { type: 'crm_invoice', id, name: i.number ?? 'Draft invoice' }, { before: { dueAt: i.dueAt?.toISOString() ?? null }, after: { dueAt: at.toISOString() } });
  });
}
/** The number stays used and the document stays readable, marked as cancelled. Payments belong to the sale, so they are not touched. */
export async function cancelInvoice(a: Actor, id: string, reasonIn: unknown) {
  need(a, 'invoices.manage');
  const reason = cleanText(reasonIn, 300); if (!reason) throw new CrmError(400, 'Say why it is being cancelled.');
  const i = await find(a, id);
  await prisma.$transaction(async (tx) => {
    await lockSale(tx, a, i.saleId);
    if ((await tx.crmInvoice.updateMany({ where: { id, status: { not: 'cancelled' } }, data: { status: 'cancelled', activeKey: null, cancelledById: a.userId, cancelledAt: new Date(), cancelReason: reason } })).count !== 1) throw new CrmError(409, 'This invoice was already cancelled.');
    await audit(tx, a, 'crm.invoice.cancelled', { type: 'crm_invoice', id, name: i.number ?? 'Draft invoice' }, { before: { status: i.status }, after: { status: 'cancelled' }, meta: { reason } });
  });
}

/**
 * Corrects an issued invoice without rewriting it. The old one is cancelled and keeps its number; a new draft takes its place and says which one it replaces.
 * The customer's name and address are read again, since those are the usual reason. Payments and credit notes belong to the sale and carry over.
 */
export async function reviseInvoice(a: Actor, id: string, reasonIn: unknown): Promise<{ id: string }> {
  need(a, 'invoices.manage');
  const reason = cleanText(reasonIn, 300); if (!reason) throw new CrmError(400, 'Say what needs correcting.');
  const i = await find(a, id);
  return prisma.$transaction(async (tx) => {
    const s = await lockSale(tx, a, i.saleId), inv = await tx.crmInvoice.findUniqueOrThrow({ where: { id } });
    if (inv.status !== 'issued' || s.status !== 'confirmed') throw new CrmError(409, inv.status === 'draft' ? 'This is still a draft. Change the sale and issue it.' : 'This invoice was cancelled.');
    await tx.crmInvoice.update({ where: { id }, data: { status: 'cancelled', activeKey: null, cancelledById: a.userId, cancelledAt: new Date(), cancelReason: reason } });
    const c = s.contactId ? await tx.crmContact.findFirst({ where: { id: s.contactId, orgId: a.orgId, deletedAt: null }, select: { name: true, email: true, phone: true, address: true } }) : null;
    if (c) await tx.crmSale.update({ where: { id: s.id }, data: { customerName: (c.name || c.email || c.phone || s.customerName).slice(0, 200), customerEmail: c.email, customerPhone: c.phone, customerAddress: c.address, updatedById: a.userId } });
    const made = await tx.crmInvoice.create({ data: { orgId: a.orgId, saleId: s.id, activeKey: s.id, total: s.total, currency: s.currency, createdById: a.userId, dueAt: inv.dueAt && inv.dueAt > new Date() ? inv.dueAt : null, replacesId: id } });
    await audit(tx, a, 'crm.invoice.revised', { type: 'crm_invoice', id, name: inv.number! }, { before: { status: 'issued' }, after: { status: 'cancelled' }, meta: { reason } });
    await audit(tx, a, 'crm.invoice.created', { type: 'crm_invoice', id: made.id, name: `Correction of ${inv.number}` });
    return { id: made.id };
  }, { timeout: 20_000 });
}
const dayText = async (orgId: string, d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: (await getSettings(orgId)).timezone, day: 'numeric', month: 'long', year: 'numeric' }).format(d);

export async function listInvoices(a: Actor, f: { q?: string; state?: string; contactId?: string; from?: string; to?: string; limit?: number; offset?: number }) {
  need(a, 'sales.view');
  const now = new Date(), d = (v?: string) => { const x = v ? new Date(v) : null; return x && !isNaN(x.getTime()) ? x : null; }, from = d(f.from), to = d(f.to), q = f.q?.trim(), st = f.state ? stateWhere(f.state, now) : null;
  const mine: Prisma.CrmInvoiceWhereInput = { orgId: a.orgId, sale: saleScope(a) };
  const where: Prisma.CrmInvoiceWhereInput = { AND: [mine, ...(st ? [st] : []), ...(f.contactId ? [{ sale: { contactId: f.contactId } }] : []), ...(from ? [{ issuedAt: { gte: from } }] : []), ...(to ? [{ issuedAt: { lt: to } }] : []), ...(q ? [{ OR: [{ number: { contains: q } }, { sale: { number: { contains: q } } }, { sale: { customerName: { contains: q } } }, { sale: { companyName: { contains: q } } }] }] : [])] };
  const [total, rows, overdue, s] = await Promise.all([
    prisma.crmInvoice.count({ where }), prisma.crmInvoice.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: Math.min(200, f.limit || 50), skip: f.offset ?? 0, include: { sale: true } }),
    prisma.crmInvoice.count({ where: { AND: [mine, stateWhere('overdue', now)!] } }), salesSettings(a.orgId),
  ]);
  return { total, overdue, currency: s.currency, can: { manage: may(a, 'invoices.manage') }, invoices: rows.map(({ sale, ...i }) => ({ ...invoiceView(i as CrmInvoice, sale), saleNumber: sale.number, customerName: sale.customerName, contactId: sale.contactId })) };
}
export async function getInvoice(a: Actor, id: string) {
  need(a, 'sales.view');
  const { sale, ...i } = await find(a, id);
  const snap = (i.snapshot as unknown as DocSnapshot | null) ?? (await snapshotOf(prisma, a.orgId, sale.id));
  const { creditView } = await import('./credits');
  const [replaces, replacedBy, credits] = await Promise.all([
    i.replacesId ? prisma.crmInvoice.findFirst({ where: { id: i.replacesId, orgId: a.orgId }, select: { id: true, number: true } }) : null, prisma.crmInvoice.findFirst({ where: { replacesId: id, orgId: a.orgId }, select: { id: true, number: true } }),
    prisma.crmCreditNote.findMany({ where: { orgId: a.orgId, saleId: sale.id }, orderBy: { issuedAt: 'asc' } }),
  ]);
  return {
    invoice: { ...invoiceView(i as CrmInvoice, sale), saleNumber: sale.number, customerName: sale.customerName, customerEmail: sale.customerEmail, contactId: sale.contactId }, doc: snap, replaces, replacedBy, credits: credits.map(creditView),
    people: await names(a.orgId, [i.createdById, i.issuedById, i.cancelledById]), can: { manage: may(a, 'invoices.manage'), record: may(a, 'payments.record'), credit: may(a, 'invoices.manage') && may(a, 'payments.refund') },
  };
}

/** The periodic pass: each invoice that has gone past its date is pointed out once, to the salesperson and to any automation listening. */
export async function sweepOverdue(now = new Date(), until = Infinity): Promise<number> {
  const rows = await prisma.crmInvoice.findMany({ where: { ...stateWhere('overdue', now)!, overdueAt: null }, orderBy: { dueAt: 'asc' }, take: 100, include: { sale: true } });
  let n = 0;
  for (const i of rows) {
    if (Date.now() > until) break;
    const mine = await prisma.$transaction(async (tx) => {
      if ((await tx.crmInvoice.updateMany({ where: { id: i.id, overdueAt: null }, data: { overdueAt: now } })).count !== 1) return false;
      await queueNotice(tx, i.sale, { event: 'invoice_overdue', key: `overdue:${i.id}:${i.dueAt!.getTime()}`, ref: { type: 'invoice', id: i.id }, href: 'invoices', body: `Invoice ${i.number} was due on ${await dayText(i.orgId, i.dueAt!)}. ${noticeMoney(i.sale.outstanding, i.currency)} is left to pay.` });
      return true;
    });
    if (!mine) continue;
    n++;
    const to = [i.sale.salespersonId, i.createdById], key = `overdue:${i.id}:${i.dueAt!.getTime()}`;
    await (await import('../core/notify')).notify(i.orgId, to, { kind: 'sale', title: `Invoice ${i.number} is overdue`, body: i.sale.customerName, href: `/crm/invoices/${i.id}`, key });
    if (i.sale.contactId) await (await import('../automation/engine')).fireTrigger(i.orgId, 'invoice_overdue', { contactId: i.sale.contactId, leadId: i.sale.leadId, opportunityId: i.sale.opportunityId, refKey: `overdue:${i.id}` });
  }
  return n;
}
/** Tells customers a few days ahead, each organization by its own number of days. Once for each due date, and not within a day of sending the invoice itself. */
export async function sweepDueSoon(now = new Date(), until = Infinity): Promise<number> {
  const ids = (await prisma.$queryRaw<{ id: string }[]>`SELECT i.id FROM CrmInvoice i JOIN CrmSale s ON s.id = i.saleId JOIN CrmSalesSettings c ON c.orgId = i.orgId
    WHERE i.status = 'issued' AND i.dueSoonAt IS NULL AND i.dueAt > ${now} AND c.dueSoonDays > 0 AND i.dueAt <= DATE_ADD(${now}, INTERVAL c.dueSoonDays DAY)
      AND i.issuedAt <= ${new Date(now.getTime() - 86_400_000)} AND s.paymentStatus IN ('unpaid', 'partially_paid') ORDER BY i.dueAt LIMIT 100`).map((r) => r.id);
  let n = 0;
  for (const id of ids) {
    if (Date.now() > until) break;
    const i = await prisma.crmInvoice.findUniqueOrThrow({ where: { id }, include: { sale: true } });
    if (await prisma.$transaction(async (tx) => {
      if ((await tx.crmInvoice.updateMany({ where: { id, dueSoonAt: null }, data: { dueSoonAt: now } })).count !== 1) return false;
      await queueNotice(tx, i.sale, { event: 'invoice_due_soon', key: `due-soon:${id}:${i.dueAt!.getTime()}`, ref: { type: 'invoice', id }, href: 'invoices', body: `Invoice ${i.number} is due by ${await dayText(i.orgId, i.dueAt!)}. ${noticeMoney(i.sale.outstanding, i.currency)} is left to pay.` });
      return true;
    })) n++;
  }
  return n;
}
