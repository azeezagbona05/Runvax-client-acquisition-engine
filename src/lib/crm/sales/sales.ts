/**
 * Sales: what was sold, to whom, by whom and for how much. The server works out every amount; what the browser says a line comes to is ignored.
 * A sale is never deleted. What may change depends on what has already happened to it: once money has come in or an invoice has gone out, its lines are fixed.
 */
import { Prisma, type CrmSale } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { canSeeAll, CrmError, logInteraction, maySeeContact, mayAssignTo, teamOf, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { addLines, computeLine, currencyDp, decStr, DISCOUNT_TYPES, minor, parseDec, PRICE_DP, QTY_DP, RATE_DP, showQty, type LineMoney } from './money';
import { may, need } from './route';
import { nextNumber, rateOf, salesSettings } from './settings';
import { noticeMoney, queueNotice, sendAfter } from './customerNotices';

export type Tx = Prisma.TransactionClient;
const ZERO = BigInt(0);
export const SALE_STATUSES = ['draft', 'pending', 'confirmed', 'cancelled'] as const;
/** What people see: one word for where the sale is. */
export type SaleState = 'draft' | 'pending' | 'confirmed' | 'partially_paid' | 'paid' | 'refunded' | 'cancelled';
export const stateOf = (s: Pick<CrmSale, 'status' | 'paymentStatus'>): SaleState => (s.status !== 'confirmed' ? (s.status as SaleState) : s.paymentStatus === 'unpaid' ? 'confirmed' : (s.paymentStatus as SaleState));
export const stateWhere = (v: string): Prisma.CrmSaleWhereInput | null =>
  v === 'draft' || v === 'pending' || v === 'cancelled' ? { status: v } : v === 'confirmed' ? { status: 'confirmed', paymentStatus: 'unpaid' } : ['partially_paid', 'paid', 'refunded'].includes(v) ? { status: 'confirmed', paymentStatus: v } : v === 'owing' ? { status: 'confirmed', outstanding: { gt: 0 } } : null;

/** The one rule for which sales somebody sees. Use it for everything that hangs on a sale: payments, invoices, receipts, files and reports. */
export const saleScope = (a: Actor): Prisma.CrmSaleWhereInput => ({ orgId: a.orgId, ...(canSeeAll(a) ? {} : { OR: [{ salespersonId: { in: teamOf(a) } }, ...(a.access?.unassigned === false ? [] : [{ salespersonId: null }])] }) });

export const audit = (db: Tx | typeof prisma, a: Actor, action: string, target: { type: string; id: string; name: string }, more: { before?: unknown; after?: unknown; meta?: Prisma.InputJsonValue } = {}) =>
  auditOrg(db, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action, targetType: target.type, targetId: target.id, targetName: target.name, ...more });

/** Lock the sale before anything else is read, so two people acting on it at once wait for each other. */
export async function lockSale(tx: Tx, a: Actor, id: string): Promise<CrmSale> {
  await tx.$queryRaw`SELECT id FROM CrmSale WHERE id = ${id} AND orgId = ${a.orgId} FOR UPDATE`;
  const s = await tx.crmSale.findFirst({ where: { AND: [{ id }, saleScope(a)] } });
  if (!s) throw new CrmError(404, 'Sale not found');
  return s;
}

// ── Lines ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ItemInput { id?: unknown; productId?: unknown; name?: unknown; description?: unknown; unitId?: unknown; quantity?: unknown; unitPrice?: unknown; discountType?: unknown; discountValue?: unknown; taxRate?: unknown; taxInclusive?: unknown }
type ItemData = Omit<Prisma.CrmSaleItemCreateManyInput, 'saleId' | 'orgId'>;
export const MAX_LINES = 200;
const same = (x: unknown, y: unknown, dp: number) => parseDec(x, dp) !== null && parseDec(x, dp) === parseDec(String(y), dp);

/** Turns what was typed into lines with their own copy of the product. `had` are the lines already on the sale: they keep their earlier price and wording. */
async function buildItems(a: Actor, given: unknown, currency: string, had: Prisma.CrmSaleItemGetPayload<object>[] = []): Promise<{ items: ItemData[]; money: LineMoney[] }> {
  const list = (Array.isArray(given) ? given : []) as ItemInput[];
  if (list.length > MAX_LINES) throw new CrmError(400, `A sale can have up to ${MAX_LINES} lines.`);
  const dp = currencyDp(currency), s = await salesSettings(a.orgId), free = may(a, 'sales.discount');
  const ids = list.map((l) => (l.productId ? String(l.productId) : '')).filter(Boolean), unitIds = list.map((l) => (l.unitId ? String(l.unitId) : '')).filter(Boolean);
  const [products, units] = await Promise.all([
    prisma.crmProduct.findMany({ where: { orgId: a.orgId, id: { in: ids } }, include: { unit: true, category: true } }),
    prisma.crmUnit.findMany({ where: { orgId: a.orgId, id: { in: unitIds } } }),
  ]);
  const items: ItemData[] = [], money: LineMoney[] = [];
  list.forEach((l, i) => {
    const at = list.length > 1 ? `Line ${i + 1}: ` : '', bad = (m: string) => new CrmError(400, at + m);
    const old = l.id ? had.find((h) => h.id === String(l.id)) : undefined;
    if (l.id && !old) throw bad('that line is no longer on the sale.');
    const p = !old && l.productId ? products.find((x) => x.id === String(l.productId)) : undefined;
    if (!old && l.productId && !p) throw bad('that product is not there any more.');
    if (p && !p.active) throw bad(`${p.name} is switched off. Switch it on again to sell it.`);
    const typed = !old && !p;
    if (typed && !free) throw new CrmError(403, 'Your role sells products from the list. Ask a manager to add this one.');
    const unit = typed ? units.find((u) => u.id === String(l.unitId ?? '')) : undefined;
    if (typed && l.unitId && !unit) throw bad('choose what it is sold by.');
    const name = typed ? cleanText(l.name, 200) : old?.name ?? p!.name;
    if (!name) throw bad('give it a name.');
    const listPrice = old ? old.unitPrice.toString() : p ? p.price.toString() : undefined;
    const price = l.unitPrice === undefined || l.unitPrice === '' ? listPrice : l.unitPrice;
    if (listPrice !== undefined && !same(price, listPrice, PRICE_DP) && !free) throw new CrmError(403, 'Your role cannot change the price of a product.');
    const dv = l.discountValue === undefined && old ? old.discountValue?.toString() ?? '0' : l.discountValue, dt = l.discountType === undefined && old ? old.discountType : l.discountType;
    const discountType = DISCOUNT_TYPES.find((t) => t === dt) ?? null;
    const hasDiscount = !!discountType && !same(dv || '0', '0', 3);
    if (hasDiscount && !free && !(old && old.discountType === discountType && same(dv, old.discountValue ?? '0', 3))) throw new CrmError(403, 'Your role cannot give discounts.');
    const usualTax = old ? old.taxRate.toString() : (p?.taxRate ?? s.defaultTaxRate)?.toString() ?? '0';
    const taxRate = l.taxRate === undefined || l.taxRate === null || l.taxRate === '' ? usualTax : rateOf(l.taxRate)!;
    if (!same(taxRate, usualTax, RATE_DP) && !free) throw new CrmError(403, 'Your role cannot change the tax on a product.');
    const taxInclusive = old ? old.taxInclusive : p ? p.taxInclusive : l.taxInclusive === true;
    const unitDecimals = old ? old.unitDecimals : p ? p.unit.decimals : unit?.decimals ?? 0;
    const r = computeLine({ quantity: l.quantity, unitPrice: price, discountType: hasDiscount ? discountType : null, discountValue: dv, taxRate, taxInclusive }, dp, unitDecimals);
    if (!r.ok) throw bad(r.error);
    money.push(r.line);
    const m = (v: bigint) => decStr(v, dp);
    items.push({
      position: i, name, unitDecimals, taxRate, taxInclusive,
      productId: old ? old.productId : p?.id ?? null, sku: old ? old.sku : p?.sku ?? null, kind: old ? old.kind : p?.kind ?? 'product',
      description: l.description !== undefined ? cleanText(l.description, 1000) : old ? old.description : cleanText(p?.description, 1000),
      categoryId: old ? old.categoryId : p?.categoryId ?? null, categoryName: old ? old.categoryName : p?.category?.name ?? null,
      unitName: old ? old.unitName : p ? p.unit.name : unit?.name ?? 'Unit', unitCost: old ? old.unitCost : p?.cost ?? null,
      quantity: decStr(parseDec(l.quantity, QTY_DP)!, QTY_DP), unitPrice: decStr(parseDec(price, PRICE_DP)!, PRICE_DP),
      discountType: hasDiscount ? discountType : null, discountValue: hasDiscount ? decStr(parseDec(dv, 3)!, 3) : null,
      gross: m(r.line.gross), discount: m(r.line.discount), tax: m(r.line.tax), total: m(r.line.total),
    });
  });
  return { items, money };
}
const totals = (money: LineMoney[], dp: number) => { const t = addLines(money), m = (v: bigint) => decStr(v, dp); if (t.total.toString().length > 13 + dp) throw new CrmError(400, 'That sale is too large.'); return { subtotal: m(t.subtotal), discountTotal: m(t.discount), taxTotal: m(t.tax), taxIncluded: m(t.taxIncluded), total: m(t.total) }; };

// ── Who and when ─────────────────────────────────────────────────────────────────────────────────────────────────────

async function customer(a: Actor, contactId: unknown) {
  const c = contactId ? await prisma.crmContact.findFirst({ where: { id: String(contactId), orgId: a.orgId, deletedAt: null }, include: { companies: { where: { isPrimary: true }, include: { company: { select: { id: true, name: true, deletedAt: true } } }, take: 1 } } }) : null;
  if (!c || !(await maySeeContact(a, c.id))) throw new CrmError(400, 'Choose the customer.');
  const co = c.companies[0]?.company;
  return { contactId: c.id, customerName: (c.name || c.email || c.phone || 'Customer').slice(0, 200), customerEmail: c.email, customerPhone: c.phone, customerAddress: c.address, companyId: co && !co.deletedAt ? co.id : null, companyName: co && !co.deletedAt ? co.name : null, assigneeId: c.assigneeId };
}
async function salesperson(a: Actor, v: unknown): Promise<string | null> {
  if (!v) return null;
  const id = String(v);
  if (!mayAssignTo(a, id)) throw new CrmError(403, 'You can only record sales for yourself or your team.');
  if (!(await prisma.membership.count({ where: { orgId: a.orgId, userId: id, status: 'active' } }))) throw new CrmError(400, 'That person is not in this organization.');
  return id;
}
export function dateOf(v: unknown, what: string, o: { future?: boolean } = {}): Date {
  const d = new Date(String(v));
  if (isNaN(d.getTime()) || d.getFullYear() < 2000 || d.getTime() > Date.now() + (o.future ? 5 * 366 : 1) * 86_400_000) throw new CrmError(400, `Choose a real ${what}${o.future ? '' : ', not one in the future'}.`);
  return d;
}
/** The enquiry or opportunity it came from, if it belongs to the same customer. */
async function origin(a: Actor, contactId: string, p: { opportunityId?: unknown; leadId?: unknown }) {
  const [o, l] = await Promise.all([
    p.opportunityId ? prisma.crmOpportunity.findFirst({ where: { id: String(p.opportunityId), orgId: a.orgId, contactId, deletedAt: null }, select: { id: true, leadId: true } }) : null,
    p.leadId ? prisma.crmLead.findFirst({ where: { id: String(p.leadId), orgId: a.orgId, contactId, deletedAt: null }, select: { id: true } }) : null,
  ]);
  if ((p.opportunityId && !o) || (p.leadId && !l)) throw new CrmError(400, 'That enquiry or opportunity belongs to another customer.');
  return { opportunityId: o?.id ?? null, leadId: l?.id ?? o?.leadId ?? null };
}

export interface SaleInput { contactId?: unknown; salespersonId?: unknown; saleDate?: unknown; status?: unknown; notes?: unknown; customerNote?: unknown; items?: unknown; opportunityId?: unknown; leadId?: unknown; idempotencyKey?: unknown; /** With a confirmed sale: make and issue its invoice too. */ invoice?: unknown }

export async function createSale(a: Actor, p: SaleInput): Promise<{ id: string; number: string; repeated?: boolean; invoice?: { id: string; number: string | null } }> {
  if (p.invoice !== true) return recordSale(a, p);
  need(a, 'invoices.manage');
  if (p.status !== 'confirmed') throw new CrmError(400, 'Only a confirmed sale can be invoiced.');
  const s = await recordSale(a, p), { createInvoice } = await import('./invoices');
  return { ...s, invoice: await createInvoice(a, s.id, { issue: true }) }; // a repeated request finds both the sale and its invoice
}
async function recordSale(a: Actor, p: SaleInput): Promise<{ id: string; number: string; repeated?: boolean }> {
  need(a, 'sales.create');
  const key = cleanText(p.idempotencyKey, 80);
  const again = async () => (key ? prisma.crmSale.findFirst({ where: { orgId: a.orgId, idempotencyKey: key }, select: { id: true, number: true } }) : null);
  const was = await again(); if (was) return { ...was, repeated: true };
  const status = p.status === 'pending' || p.status === 'confirmed' ? p.status : 'draft';
  const c = await customer(a, p.contactId), from = await origin(a, c.contactId, p), cfg = await salesSettings(a.orgId);
  const { assigneeId, ...snap } = c;
  // Unless somebody is named, the sale belongs to whoever looks after the customer, when this person may say so; otherwise to themselves.
  const person = p.salespersonId !== undefined ? await salesperson(a, p.salespersonId) : assigneeId && mayAssignTo(a, assigneeId) ? assigneeId : a.userId;
  const { items, money } = await buildItems(a, p.items, cfg.currency);
  if (status !== 'draft' && !items.length) throw new CrmError(400, 'Add at least one product or service.');
  const t = totals(money, currencyDp(cfg.currency));
  try {
    const sale = await prisma.$transaction(async (tx) => {
      const number = await nextNumber(tx, a.orgId, 'sale');
      const row = await tx.crmSale.create({ data: {
        orgId: a.orgId, number, ...snap, ...from, salespersonId: person, saleDate: p.saleDate ? dateOf(p.saleDate, 'date') : new Date(), status, currency: cfg.currency, ...t, outstanding: t.total,
        paymentStatus: status === 'confirmed' && minor(t.total, 3) === ZERO ? 'paid' : 'unpaid', notes: cleanText(p.notes, 5000), customerNote: cleanText(p.customerNote, 1000), idempotencyKey: key, createdById: a.userId, updatedById: a.userId,
        ...(status === 'confirmed' ? { confirmedById: a.userId, confirmedAt: new Date() } : {}),
      } });
      if (items.length) await tx.crmSaleItem.createMany({ data: items.map((i) => ({ ...i, orgId: a.orgId, saleId: row.id })) });
      await audit(tx, a, 'crm.sale.created', { type: 'crm_sale', id: row.id, name: number }, { after: { status, total: t.total, currency: cfg.currency, lines: items.length, salespersonId: person } });
      if (status === 'confirmed') await onConfirmed(tx, a, row);
      return row;
    }, { timeout: 20_000 });
    if (status === 'confirmed') announce(a, sale);
    return { id: sale.id, number: sale.number };
  } catch (e) { if ((e as { code?: string })?.code === 'P2002') { const r = await again(); if (r) return { ...r, repeated: true }; } throw e; }
}

/** Everything that follows from a sale being agreed, in the same transaction. */
async function onConfirmed(tx: Tx, a: Actor, s: CrmSale) {
  if (s.contactId) {
    await tx.crmContact.updateMany({ where: { id: s.contactId, orgId: a.orgId, convertedAt: null }, data: { convertedAt: new Date() } });
    await tx.crmContact.updateMany({ where: { id: s.contactId, orgId: a.orgId }, data: { status: 'customer' } });
    await logInteraction(tx, { orgId: a.orgId, contactId: s.contactId, leadId: s.leadId, kind: 'system', summary: `Sale ${s.number} confirmed`, actorId: a.userId, refType: 'sale', refId: s.id });
  }
  await (await import('./commission')).earnForSale(tx, s.id);
}
/** Automations and notices, once it is saved. Neither can undo the sale. */
function announce(a: Actor, s: CrmSale) {
  if (s.contactId) void import('../automation/engine').then((m) => m.fireTrigger(a.orgId, 'sale_confirmed', { contactId: s.contactId!, leadId: s.leadId, opportunityId: s.opportunityId, refKey: `sale:${s.id}` })).catch(() => null);
  if (s.salespersonId && s.salespersonId !== a.userId) void import('../core/notify').then((m) => m.notify(a.orgId, [s.salespersonId], { kind: 'sale', title: `Sale ${s.number} was confirmed`, href: `/crm/sales/${s.id}`, key: `sale:${s.id}:confirmed`, actorId: a.userId })).catch(() => null);
}

/** Why the lines cannot change now, or null when they can. */
async function fixed(db: Tx | typeof prisma, s: CrmSale): Promise<string | null> {
  if (s.status === 'cancelled') return 'This sale was cancelled.';
  if (await db.crmPayment.count({ where: { saleId: s.id, kind: { in: ['payment', 'refund'] }, status: { in: ['recorded', 'confirmed'] } } })) return 'Money has been recorded on this sale, so what was sold is fixed. To take something off, issue a credit note on the invoice. To add something, record another sale.';
  if (await db.crmInvoice.count({ where: { saleId: s.id, status: 'issued' } })) return 'An invoice has been issued for this sale. Revise the invoice to change what was sold.';
  if (await db.crmCreditNote.count({ where: { saleId: s.id, status: 'issued' } })) return 'A credit note has been issued on this sale, so what was sold is fixed.';
  return null;
}

export async function updateSale(a: Actor, id: string, p: SaleInput) {
  need(a, 'sales.create');
  const seen = await prisma.crmSale.findFirst({ where: { AND: [{ id }, saleScope(a)] }, include: { items: true } });
  if (!seen) throw new CrmError(404, 'Sale not found');
  const d: Prisma.CrmSaleUncheckedUpdateInput = {};
  if (p.notes !== undefined) d.notes = cleanText(p.notes, 5000);
  if (p.customerNote !== undefined) d.customerNote = cleanText(p.customerNote, 1000);
  if (p.salespersonId !== undefined && (p.salespersonId || null) !== seen.salespersonId) d.salespersonId = await salesperson(a, p.salespersonId);
  const core = p.contactId !== undefined || p.saleDate !== undefined || p.items !== undefined;
  if (p.contactId !== undefined && p.contactId !== seen.contactId) { const { assigneeId: _, ...c } = await customer(a, p.contactId); Object.assign(d, c, { opportunityId: null, leadId: null }); }
  if (p.saleDate !== undefined) d.saleDate = dateOf(p.saleDate, 'date');
  const built = p.items !== undefined ? await buildItems(a, p.items, seen.currency, seen.items) : null;
  if (built && !built.items.length && seen.status !== 'draft') throw new CrmError(400, 'Add at least one product or service.');
  await prisma.$transaction(async (tx) => {
    const s = await lockSale(tx, a, id);
    if (s.status === 'cancelled') throw new CrmError(409, 'This sale was cancelled.');
    if (core) { const why = await fixed(tx, s); if (why) throw new CrmError(409, why); }
    if (d.salespersonId !== undefined && s.status === 'confirmed' && (await tx.crmCommission.count({ where: { saleId: id, status: { in: ['approved', 'paid'] } } }))) throw new CrmError(409, 'Commission on this sale has been approved, so the salesperson is fixed.');
    if (s.updatedAt.getTime() !== seen.updatedAt.getTime() && built) throw new CrmError(409, 'Somebody else changed this sale just now. Open it again to see what it says.');
    const t = built ? totals(built.money, currencyDp(s.currency)) : null;
    const row = await tx.crmSale.update({ where: { id }, data: { ...d, ...(t ? { ...t, outstanding: t.total } : {}), updatedById: a.userId } });
    if (built) { await tx.crmSaleItem.deleteMany({ where: { saleId: id } }); await tx.crmSaleItem.createMany({ data: built.items.map((i) => ({ ...i, orgId: a.orgId, saleId: id })) }); await settle(tx, id); }
    if (s.status === 'confirmed' && (built || d.salespersonId !== undefined)) await (await import('./commission')).redoForSale(tx, id);
    const look = (x: CrmSale) => ({ total: x.total.toString(), salespersonId: x.salespersonId, customer: x.contactId, saleDate: x.saleDate.toISOString().slice(0, 10) });
    await audit(tx, a, 'crm.sale.updated', { type: 'crm_sale', id, name: s.number }, { before: look(s), after: look(row), meta: { linesChanged: !!built } });
    if (s.status === 'confirmed' && (built || p.saleDate !== undefined)) await queueNotice(tx, { ...s, contactId: row.contactId }, { event: 'sale_changed', key: `sale-changed:${id}:${row.updatedAt.getTime()}`, ref: { type: 'sale', id }, href: `sales/${id}`, body: `Your purchase ${s.number} was changed. It comes to ${noticeMoney(row.total, s.currency)}.` });
  }, { timeout: 20_000 });
  if (seen.status === 'confirmed') await sendAfter(id);
}

const NEXT: Record<string, string[]> = { draft: ['pending', 'confirmed'], pending: ['draft', 'confirmed'], confirmed: [], cancelled: [] };
export async function setSaleStatus(a: Actor, id: string, to: unknown) {
  need(a, 'sales.create');
  const s = await prisma.$transaction(async (tx) => {
    const was = await lockSale(tx, a, id);
    if (was.status === to) return null;
    if (!NEXT[was.status]?.includes(String(to))) throw new CrmError(409, was.status === 'confirmed' ? 'A confirmed sale can only be cancelled.' : was.status === 'cancelled' ? 'This sale was cancelled.' : 'Unknown status.');
    if (to !== 'draft' && !(await tx.crmSaleItem.count({ where: { saleId: id } }))) throw new CrmError(400, 'Add at least one product or service.');
    const row = await tx.crmSale.update({ where: { id }, data: { status: String(to), updatedById: a.userId, ...(to === 'confirmed' ? { confirmedById: a.userId, confirmedAt: new Date(), paymentStatus: minor(was.total, 3) === ZERO ? 'paid' : 'unpaid' } : {}) } });
    await audit(tx, a, 'crm.sale.status', { type: 'crm_sale', id, name: was.number }, { before: { status: was.status }, after: { status: to } });
    if (to === 'confirmed') await onConfirmed(tx, a, row);
    return row;
  }, { timeout: 20_000 });
  if (s?.status === 'confirmed') announce(a, s);
}

/** Cancelling keeps the sale and everything on it. Money that came in has to go back (or be corrected) first. */
export async function cancelSale(a: Actor, id: string, reasonIn: unknown) {
  need(a, 'sales.cancel');
  const reason = cleanText(reasonIn, 300);
  if (!reason) throw new CrmError(400, 'Say why it is being cancelled.');
  await prisma.$transaction(async (tx) => {
    const s = await lockSale(tx, a, id);
    if (s.status === 'cancelled') throw new CrmError(409, 'This sale was already cancelled.');
    if (minor(s.paid, 3) > minor(s.refunded, 3)) throw new CrmError(409, 'Refund or reverse the money received on this sale before cancelling it.');
    if (await tx.crmPayment.count({ where: { saleId: id, status: 'recorded' } })) throw new CrmError(409, 'A payment on this sale is waiting to be checked. Confirm or reject it first.');
    const now = new Date();
    await tx.crmSale.update({ where: { id }, data: { status: 'cancelled', cancelledById: a.userId, cancelledAt: now, cancelReason: reason, updatedById: a.userId, outstanding: 0 } });
    await tx.crmInvoice.updateMany({ where: { saleId: id, status: { not: 'cancelled' } }, data: { status: 'cancelled', activeKey: null, cancelledById: a.userId, cancelledAt: now, cancelReason: reason } });
    await (await import('./commission')).takeBackForSale(tx, id, 'The sale was cancelled');
    await audit(tx, a, 'crm.sale.cancelled', { type: 'crm_sale', id, name: s.number }, { before: { status: s.status }, after: { status: 'cancelled' }, meta: { reason } });
    if (s.contactId) await logInteraction(tx, { orgId: a.orgId, contactId: s.contactId, kind: 'system', summary: `Sale ${s.number} cancelled`, actorId: a.userId, refType: 'sale', refId: id });
    if (s.status === 'confirmed') await queueNotice(tx, s, { event: 'sale_changed', key: `sale-cancelled:${id}`, ref: { type: 'sale', id }, href: `sales/${id}`, body: `Your purchase ${s.number} was cancelled.` });
  }, { timeout: 20_000 });
  await sendAfter(id);
}

/** Works out paid, credited, refunded and outstanding again from the payments and credit notes themselves. The only place those four are written. Call it while the sale is locked. */
export async function settle(tx: Tx, saleId: string): Promise<CrmSale> {
  const s = await tx.crmSale.findUniqueOrThrow({ where: { id: saleId } });
  const [rows, notes] = await Promise.all([tx.crmPayment.findMany({ where: { saleId, status: 'confirmed', kind: { in: ['payment', 'refund'] } }, select: { kind: true, amount: true } }), tx.crmCreditNote.findMany({ where: { saleId, status: 'issued' }, select: { amount: true } })]);
  const add = (kind: string) => rows.filter((r) => r.kind === kind).reduce((t, r) => t + minor(r.amount, 3), ZERO);
  const credited = notes.reduce((t, n) => t + minor(n.amount, 3), ZERO), due = minor(s.total, 3) - credited, paid = add('payment'), refunded = add('refund');
  // A refund gives back part of the sale, so it is not owed again. When everything was given back there is nothing left to pay.
  const allBack = paid > ZERO && refunded >= paid, owing = allBack || s.status === 'cancelled' || paid >= due ? ZERO : due - paid;
  const paymentStatus = allBack ? 'refunded' : paid >= due && (paid > ZERO || s.status === 'confirmed') ? 'paid' : paid > ZERO ? 'partially_paid' : 'unpaid';
  return tx.crmSale.update({ where: { id: saleId }, data: { paid: decStr(paid, 3), credited: decStr(credited, 3), refunded: decStr(refunded, 3), outstanding: decStr(owing, 3), paymentStatus } });
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const money = ['subtotal', 'discountTotal', 'taxTotal', 'taxIncluded', 'total', 'paid', 'credited', 'refunded', 'outstanding'] as const;
export const plain = <T extends object>(r: T): { [K in keyof T]: T[K] extends Prisma.Decimal ? string : T[K] extends Prisma.Decimal | null ? string | null : T[K] } =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Prisma.Decimal.isDecimal(v) ? v.toFixed() : v])) as never;

export interface SaleFilter { q?: string; status?: string; salesperson?: string; contactId?: string; opportunityId?: string; productId?: string; from?: string; to?: string; sort?: string; limit?: number; offset?: number }
export function saleWhere(a: Actor, f: SaleFilter): Prisma.CrmSaleWhereInput {
  const and: Prisma.CrmSaleWhereInput[] = [saleScope(a)], q = f.q?.trim(), st = f.status ? stateWhere(f.status) : null, day = (v: string | undefined) => { const d = v ? new Date(v) : null; return d && !isNaN(d.getTime()) ? d : null; };
  if (q) and.push({ OR: [{ number: { contains: q } }, { customerName: { contains: q } }, { customerEmail: { contains: q } }, { companyName: { contains: q } }, { items: { some: { name: { contains: q } } } }] });
  if (st) and.push(st);
  if (f.salesperson) and.push({ salespersonId: f.salesperson === 'none' ? null : f.salesperson === 'me' ? a.userId : f.salesperson });
  if (f.contactId) and.push({ contactId: f.contactId });
  if (f.opportunityId) and.push({ opportunityId: f.opportunityId });
  if (f.productId) and.push({ items: { some: { productId: f.productId } } });
  const from = day(f.from), to = day(f.to);
  if (from) and.push({ saleDate: { gte: from } });
  if (to) and.push({ saleDate: { lt: to } });
  return { AND: and };
}
const SORT: Record<string, Prisma.CrmSaleOrderByWithRelationInput> = { newest: { saleDate: 'desc' }, oldest: { saleDate: 'asc' }, largest: { total: 'desc' }, owing: { outstanding: 'desc' } };

export async function listSales(a: Actor, f: SaleFilter) {
  need(a, 'sales.view');
  const where = saleWhere(a, f);
  const [total, rows, sum, cfg] = await Promise.all([
    prisma.crmSale.count({ where }),
    prisma.crmSale.findMany({ where, orderBy: [SORT[f.sort ?? ''] ?? SORT.newest, { id: 'desc' }], take: Math.min(200, f.limit || 50), skip: f.offset ?? 0, include: { items: { select: { name: true, quantity: true, unitName: true }, orderBy: { position: 'asc' }, take: 3 }, _count: { select: { items: true } } } }),
    prisma.crmSale.aggregate({ where: { AND: [where, { status: 'confirmed' }] }, _sum: { total: true, outstanding: true } }), salesSettings(a.orgId),
  ]);
  return {
    total, currency: cfg.currency, value: sum._sum.total?.toFixed() ?? '0', owing: sum._sum.outstanding?.toFixed() ?? '0', can: capabilities(a), people: await names(a.orgId, rows.map((r) => r.salespersonId)),
    sales: rows.map((r) => ({ id: r.id, number: r.number, contactId: r.contactId, customerName: r.customerName, companyName: r.companyName, salespersonId: r.salespersonId, saleDate: r.saleDate, state: stateOf(r), currency: r.currency, total: r.total.toFixed(), paid: r.paid.toFixed(), outstanding: r.outstanding.toFixed(), lines: r._count.items, what: r.items.map((i) => `${showQty(i.quantity.toFixed())} × ${i.name}`).join(', ') + (r._count.items > 3 ? ` and ${r._count.items - 3} more` : '') })),
  };
}
/** So a screen shows only what will work. The server checks each one again. */
export const capabilities = (a: Actor) => ({ create: may(a, 'sales.create'), discount: may(a, 'sales.discount'), cancel: may(a, 'sales.cancel'), record: may(a, 'payments.record'), confirm: may(a, 'payments.confirm'), refund: may(a, 'payments.refund'), invoice: may(a, 'invoices.manage'), receipt: may(a, 'receipts.issue'), cost: may(a, 'products.cost'), share: may(a, 'portal.manage'), everyone: canSeeAll(a) });

export async function getSale(a: Actor, id: string) {
  need(a, 'sales.view');
  const s = await prisma.crmSale.findFirst({ where: { AND: [{ id }, saleScope(a)] }, include: { items: { orderBy: { position: 'asc' } }, payments: { orderBy: [{ createdAt: 'asc' }] }, invoices: { orderBy: { createdAt: 'desc' } }, receipts: { orderBy: { issuedAt: 'asc' } }, creditNotes: { orderBy: { issuedAt: 'asc' } } } });
  if (!s) throw new CrmError(404, 'Sale not found');
  const { invoiceView } = await import('./invoices'), { receiptView } = await import('./receipts'), { creditView } = await import('./credits');
  const { items, payments, invoices, receipts, creditNotes, orgId: _o, idempotencyKey: _k, commissionPlan: _c, ...x } = s;
  const cost = may(a, 'products.cost'), lock = await fixed(prisma, s);
  const people = await names(a.orgId, [s.createdById, s.updatedById, s.confirmedById, s.cancelledById, s.salespersonId, ...payments.flatMap((p) => [p.recordedById, p.confirmedById, p.rejectedById])]);
  return {
    sale: { ...plain(x), taxLabel: (await salesSettings(a.orgId)).taxLabel, state: stateOf(s), items: items.map(({ orgId: _i, unitCost, ...i }) => ({ ...plain({ ...i }), ...(cost ? { unitCost: unitCost?.toFixed() ?? null } : {}) })) },
    payments: payments.map(({ orgId: _p, externalKey: _e, idempotencyKey: _q, ...p }) => plain(p)), invoices: invoices.map((i) => invoiceView(i, s)), receipts: receipts.map(receiptView), credits: creditNotes.map(creditView),
    people, can: { ...capabilities(a), edit: may(a, 'sales.create') && s.status !== 'cancelled', editLines: may(a, 'sales.create') && !lock }, fixedBecause: lock, contactOpen: !!s.contactId && (await maySeeContact(a, s.contactId)),
  };
}
/** Who did what, by name. Only people who are or were in this organization's records are asked for. */
export async function names(orgId: string, ids: (string | null)[]): Promise<Record<string, string>> {
  const want = Array.from(new Set(ids.filter((x): x is string => !!x)));
  if (!want.length) return {};
  const here = await prisma.membership.findMany({ where: { orgId, userId: { in: want } }, select: { userId: true, user: { select: { name: true, email: true } } } });
  return Object.fromEntries(want.map((id) => { const m = here.find((x) => x.userId === id); return [id, m ? m.user.name || m.user.email || 'Team member' : 'Former member']; }));
}
export const MONEY_FIELDS = money;
