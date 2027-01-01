/** Invoices. A draft has no number; issuing gives it one and fixes what it says. Paid, part paid and overdue are worked out from the sale, never typed in. */
import { Prisma, type CrmInvoice, type CrmSale } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CrmError, logInteraction, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { addDays, parseDateKey, wallOf, wallToInstant } from '../scheduling/time';
import { getSettings } from '../scheduling/service';
import { may, need } from './route';
import { audit, lockSale, plain, saleScope, type Tx } from './sales';
import { businessDetails, nextNumber, salesSettings } from './settings';
import type { DocSnapshot } from './docTypes';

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
export const invoiceView = (i: CrmInvoice, s: CrmSale) => { const { orgId: _o, snapshot: _s, activeKey: _a, overdueAt: _d, ...x } = i; return { ...plain(x), state: invoiceState(i, s), paid: s.paid.toFixed(), refunded: s.refunded.toFixed(), outstanding: i.status === 'cancelled' ? '0' : s.outstanding.toFixed() }; };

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
  return prisma.$transaction(async (tx) => {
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
}
async function issueIn(tx: Tx, a: Actor, inv: CrmInvoice, s: CrmSale, dueIn: unknown) {
  const now = new Date(), cfg = await salesSettings(a.orgId, tx), number = await nextNumber(tx, a.orgId, 'invoice');
  const dueAt = dueIn ? await dueOn(a.orgId, dueIn, now, 0) : inv.dueAt && inv.dueAt > now ? inv.dueAt : await dueOn(a.orgId, null, now, cfg.dueDays);
  const snap: DocSnapshot = { ...(await snapshotOf(tx, a.orgId, s.id)), number, issuedAt: now.toISOString(), dueAt: dueAt.toISOString() };
  const row = await tx.crmInvoice.update({ where: { id: inv.id }, data: { status: 'issued', number, issuedAt: now, dueAt, issuedById: a.userId, total: s.total, snapshot: snap as unknown as Prisma.InputJsonValue } });
  await audit(tx, a, 'crm.invoice.issued', { type: 'crm_invoice', id: inv.id, name: number }, { after: { sale: s.number, total: s.total.toFixed(), currency: s.currency, dueAt: dueAt.toISOString().slice(0, 10) } });
  if (s.contactId) await logInteraction(tx, { orgId: a.orgId, contactId: s.contactId, kind: 'system', summary: `Invoice ${number} issued for sale ${s.number}`, actorId: a.userId, refType: 'sale', refId: s.id });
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
  if (row && i.sale.contactId) void import('../portal/notices').then((m) => m.portalNotice(a.orgId, i.sale.contactId!, { body: `Invoice ${row.number} is ready.`, href: 'invoices', key: `inv:${id}` })).catch(() => null);
}
export async function setDue(a: Actor, id: string, dueAt: unknown) {
  need(a, 'invoices.manage');
  const i = await find(a, id);
  if (i.status === 'cancelled') throw new CrmError(409, 'This invoice was cancelled.');
  const at = await dueOn(a.orgId, dueAt || 'x', new Date(), 0);
  const snap = i.snapshot ? { ...(i.snapshot as object), dueAt: at.toISOString() } : undefined;
  await prisma.$transaction(async (tx) => {
    if ((await tx.crmInvoice.updateMany({ where: { id, status: { not: 'cancelled' } }, data: { dueAt: at, overdueAt: null, ...(snap ? { snapshot: snap as Prisma.InputJsonValue } : {}) } })).count !== 1) throw new CrmError(409, 'This invoice was cancelled.');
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
  return { invoice: { ...invoiceView(i as CrmInvoice, sale), saleNumber: sale.number, customerName: sale.customerName, contactId: sale.contactId }, doc: snap, can: { manage: may(a, 'invoices.manage'), record: may(a, 'payments.record') } };
}

/** The periodic pass: each invoice that has gone past its date is pointed out once, to the salesperson and to any automation listening. */
export async function sweepOverdue(now = new Date(), until = Infinity): Promise<number> {
  const rows = await prisma.crmInvoice.findMany({ where: { ...stateWhere('overdue', now)!, overdueAt: null }, orderBy: { dueAt: 'asc' }, take: 100, include: { sale: true } });
  let n = 0;
  for (const i of rows) {
    if (Date.now() > until) break;
    if ((await prisma.crmInvoice.updateMany({ where: { id: i.id, overdueAt: null }, data: { overdueAt: now } })).count !== 1) continue;
    n++;
    const to = [i.sale.salespersonId, i.createdById], key = `overdue:${i.id}:${i.dueAt!.getTime()}`;
    await (await import('../core/notify')).notify(i.orgId, to, { kind: 'sale', title: `Invoice ${i.number} is overdue`, body: i.sale.customerName, href: `/crm/invoices/${i.id}`, key });
    if (i.sale.contactId) {
      await (await import('../portal/notices')).portalNotice(i.orgId, i.sale.contactId, { body: `Invoice ${i.number} is past its due date.`, href: 'invoices', key });
      await (await import('../automation/engine')).fireTrigger(i.orgId, 'invoice_overdue', { contactId: i.sale.contactId, leadId: i.sale.leadId, opportunityId: i.sale.opportunityId, refKey: `overdue:${i.id}` });
    }
  }
  return n;
}
