/**
 * Sales figures, straight from the records. Six amounts are kept apart everywhere:
 *   sold        what confirmed sales in the period add up to (by the date of the sale)
 *   collected   confirmed payments in the period (by the day they were paid); a payment that was reversed never counted
 *   refunded    money given back in the period
 *   invoiced    invoices issued in the period that still stand (a cancelled one is replaced or void, so it is left out)
 *   credited    credit notes issued in the period: no longer owed, no money moved. Sold is shown before them
 *   outstanding what is still owed today on every confirmed sale, whenever it was made
 * Everybody gets figures for the sales they may see; comparing people needs "See the sales reports".
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { type Actor, CrmError, visibleContacts } from '../core/service';
import { toCsv } from '../core/normalize';
import { getSettings } from '../scheduling/service';
import { localKey, dayKeys, resolveRange, type Range } from '../metrics/range';
import { commissionScope } from './commission';
import { currencyDp, decStr, minor, sum } from './money';
import { may, need } from './route';
import { audit, names, saleScope, stateOf } from './sales';
import { methodsOf, salesSettings } from './settings';

type Q = { preset?: unknown; from?: unknown; to?: unknown; salesperson?: unknown };
const fixed = (v: Prisma.Decimal | null | undefined) => v?.toFixed() ?? '0';
const DONE = { status: 'confirmed' } as const;

export async function salesReport(a: Actor, q: Q) {
  need(a, 'sales.view');
  const team = may(a, 'reports.sales'), [cfg, s] = await Promise.all([getSettings(a.orgId), salesSettings(a.orgId)]), r = resolveRange(q, cfg.timezone), dp = currencyDp(s.currency);
  const person = typeof q.salesperson === 'string' && q.salesperson ? { salespersonId: q.salesperson === 'none' ? null : q.salesperson === 'me' ? a.userId : q.salesperson } : {};
  const mine: Prisma.CrmSaleWhereInput = { AND: [saleScope(a), person] }, win = { gte: r.from, lt: r.to }, before = { gte: r.prevFrom, lt: r.prevTo }, now = new Date();
  const sold = (w: typeof win): Prisma.CrmSaleWhereInput => ({ AND: [mine, DONE, { saleDate: w }] });
  const cash = (kind: string, w: typeof win): Prisma.CrmPaymentWhereInput => ({ orgId: a.orgId, kind, status: 'confirmed', paidAt: w, sale: mine });
  const unpaid: Prisma.CrmInvoiceWhereInput = { orgId: a.orgId, status: 'issued', sale: { AND: [mine, { paymentStatus: { in: ['unpaid', 'partially_paid'] } }] } }, people = visibleContacts(a), contact = { orgId: a.orgId, deletedAt: null, ...people };
  const [cur, prev, got, gotPrev, back, backPrev, owed, pending, drafts, days, cashDays, top, byUnit, byCat, bySeller, methods, invoices, overdue, overdueSum, receipts, waiting, customers, newCustomers, leads, newLeads, recent, products, buyers, credited] = await Promise.all([
    prisma.crmSale.aggregate({ where: sold(win), _count: true, _sum: { total: true, taxTotal: true, discountTotal: true } }), prisma.crmSale.aggregate({ where: sold(before), _count: true, _sum: { total: true } }),
    prisma.crmPayment.aggregate({ where: cash('payment', win), _count: true, _sum: { amount: true } }), prisma.crmPayment.aggregate({ where: cash('payment', before), _sum: { amount: true } }),
    prisma.crmPayment.aggregate({ where: cash('refund', win), _count: true, _sum: { amount: true } }), prisma.crmPayment.aggregate({ where: cash('refund', before), _sum: { amount: true } }),
    prisma.crmSale.aggregate({ where: { AND: [mine, DONE, { outstanding: { gt: 0 } }] }, _count: true, _sum: { outstanding: true } }), prisma.crmSale.aggregate({ where: { AND: [mine, { status: 'pending' }] }, _count: true, _sum: { total: true } }), prisma.crmSale.count({ where: { AND: [mine, { status: 'draft' }] } }),
    prisma.crmSale.findMany({ where: sold(win), select: { saleDate: true, total: true } }), prisma.crmPayment.findMany({ where: cash('payment', win), select: { paidAt: true, amount: true } }),
    prisma.crmSaleItem.groupBy({ by: ['productId', 'name'], where: { orgId: a.orgId, sale: sold(win) }, _sum: { total: true, quantity: true }, _count: true, orderBy: { _sum: { total: 'desc' } }, take: 20 }),
    prisma.crmSaleItem.groupBy({ by: ['unitName'], where: { orgId: a.orgId, sale: sold(win) }, _sum: { total: true, quantity: true }, orderBy: { _sum: { total: 'desc' } }, take: 30 }),
    prisma.crmSaleItem.groupBy({ by: ['categoryName'], where: { orgId: a.orgId, sale: sold(win) }, _sum: { total: true }, orderBy: { _sum: { total: 'desc' } }, take: 30 }),
    team ? prisma.crmSale.groupBy({ by: ['salespersonId'], where: sold(win), _count: true, _sum: { total: true, outstanding: true }, orderBy: { _sum: { total: 'desc' } }, take: 100 }) : [],
    prisma.crmPayment.groupBy({ by: ['method'], where: cash('payment', win), _sum: { amount: true }, _count: true, orderBy: { _sum: { amount: 'desc' } }, take: 30 }),
    prisma.crmInvoice.aggregate({ where: { orgId: a.orgId, status: 'issued', issuedAt: win, sale: mine }, _count: true, _sum: { total: true } }), prisma.crmInvoice.count({ where: { ...unpaid, dueAt: { lt: now } } }),
    prisma.crmSale.aggregate({ where: { AND: [mine, DONE, { outstanding: { gt: 0 } }, { invoices: { some: { status: 'issued', dueAt: { lt: now } } } }] }, _sum: { outstanding: true } }),
    prisma.crmReceipt.count({ where: { orgId: a.orgId, issuedAt: win, sale: mine } }), prisma.crmPayment.count({ where: { orgId: a.orgId, status: 'recorded', sale: mine } }),
    prisma.crmContact.count({ where: { ...contact, status: 'customer' } }), prisma.crmContact.count({ where: { ...contact, convertedAt: win } }), prisma.crmLead.count({ where: { orgId: a.orgId, deletedAt: null, status: { in: ['new', 'contacted', 'qualified'] }, contact } }), prisma.crmLead.count({ where: { orgId: a.orgId, deletedAt: null, createdAt: win, contact } }),
    prisma.crmSale.findMany({ where: mine, orderBy: { updatedAt: 'desc' }, take: 8, select: { id: true, number: true, customerName: true, total: true, status: true, paymentStatus: true, updatedAt: true } }), prisma.crmProduct.count({ where: { orgId: a.orgId, active: true } }),
    prisma.crmSale.groupBy({ by: ['contactId'], where: { AND: [sold(win), { contactId: { not: null } }] } }),
    prisma.crmCreditNote.aggregate({ where: { orgId: a.orgId, status: 'issued', issuedAt: win, sale: { AND: [mine, DONE] } }, _count: true, _sum: { amount: true } }),
  ]);
  const sellers = team ? await Promise.all(bySeller.map(async (x) => {
    const w: Prisma.CrmSaleWhereInput = { AND: [saleScope(a), { salespersonId: x.salespersonId }] };
    const [c, f, com] = await Promise.all([prisma.crmPayment.aggregate({ where: { ...cash('payment', win), sale: w }, _sum: { amount: true } }), prisma.crmPayment.aggregate({ where: { ...cash('refund', win), sale: w }, _sum: { amount: true } }), may(a, 'commissions.view') && x.salespersonId ? prisma.crmCommission.aggregate({ where: { AND: [commissionScope(a), { userId: x.salespersonId, earnedAt: win, status: { not: 'void' } }] }, _sum: { amount: true } }) : null]);
    return { userId: x.salespersonId, sales: x._count, sold: fixed(x._sum.total), outstanding: fixed(x._sum.outstanding), collected: fixed(c._sum.amount), refunded: fixed(f._sum.amount), commission: com ? fixed(com._sum.amount) : null };
  })) : null;
  const who = sellers ? await names(a.orgId, sellers.map((x) => x.userId)) : {};
  const labels = methodsOf(s);
  return {
    range: { preset: r.preset, from: r.fromKey, to: r.toKey, days: r.days }, timezone: cfg.timezone, currency: s.currency, seesAll: a.access?.scope === 'all', team, canExport: team,
    totals: {
      sales: cur._count, sold: fixed(cur._sum.total), tax: fixed(cur._sum.taxTotal), discounts: fixed(cur._sum.discountTotal), collected: fixed(got._sum.amount), payments: got._count, refunded: fixed(back._sum.amount), refunds: back._count,
      net: decStr(minor(got._sum.amount, dp) - minor(back._sum.amount, dp), dp), outstanding: fixed(owed._sum.outstanding), owing: owed._count, pending: pending._count, pendingValue: fixed(pending._sum.total), drafts,
      invoices: invoices._count, invoiced: fixed(invoices._sum.total), credits: credited._count, credited: fixed(credited._sum.amount), overdue, overdueAmount: fixed(overdueSum._sum.outstanding), receipts, waiting, buyers: buyers.length, customers, newCustomers, leads, newLeads, products,
      average: cur._count ? decStr(minor(cur._sum.total, dp) / BigInt(cur._count), dp) : null,
    },
    previous: { sales: prev._count, sold: fixed(prev._sum.total), collected: fixed(gotPrev._sum.amount), refunded: fixed(backPrev._sum.amount) },
    series: series(r, dp, days.map((d) => [d.saleDate, d.total]), cashDays.map((d) => [d.paidAt, d.amount])),
    products: top.map((t) => ({ productId: t.productId, name: t.name, quantity: fixed(t._sum.quantity), lines: t._count, sold: fixed(t._sum.total) })), units: byUnit.map((u) => ({ unit: u.unitName, quantity: fixed(u._sum.quantity), sold: fixed(u._sum.total) })),
    categories: byCat.map((c) => ({ name: c.categoryName || 'No category', sold: fixed(c._sum.total) })), methods: methods.map((m) => ({ method: labels.find((l) => l.key === m.method)?.label ?? m.method, count: m._count, amount: fixed(m._sum.amount) })),
    people: sellers?.map((x) => ({ ...x, name: x.userId ? who[x.userId] : 'Nobody' })) ?? null,
    recent: recent.map((x) => ({ id: x.id, number: x.number, customerName: x.customerName, total: x.total.toFixed(), state: stateOf(x), at: x.updatedAt })),
  };
}
/** One bar a day, or a month when there are more than three months, so a year stays readable. Empty ones are included. */
function series(r: Range, dp: number, sold: [Date, Prisma.Decimal][], cash: [Date, Prisma.Decimal][]) {
  const cut = r.days > 92 ? 7 : 10, keys = Array.from(new Set(dayKeys(r).map((k) => k.slice(0, cut))));
  const add = (rows: [Date, Prisma.Decimal][]) => { const m = new Map<string, bigint[]>(); for (const [d, v] of rows) { const k = localKey(d, r.tz).slice(0, cut); const at = m.get(k); if (at) at.push(minor(v, dp)); else m.set(k, [minor(v, dp)]); } return m; };
  const s = add(sold), c = add(cash);
  return keys.map((date) => ({ date, sold: decStr(sum(s.get(date) ?? []), dp), collected: decStr(sum(c.get(date) ?? []), dp) }));
}

export const SALES_EXPORTS = ['sales', 'lines', 'invoices', 'payments', 'receipts', 'commission'] as const;
const CAP = 20_000;
export async function exportSales(a: Actor, what: string, q: Q): Promise<{ csv: string; filename: string }> {
  need(a, 'reports.sales');
  if (!(SALES_EXPORTS as readonly string[]).includes(what)) throw new CrmError(400, 'Unknown report.');
  const tz = (await getSettings(a.orgId)).timezone, r = resolveRange(q, tz), win = { gte: r.from, lt: r.to }, day = (d: Date | null) => (d ? localKey(d, tz) : ''), name = `${what}-${r.fromKey}_to_${r.toKey}.csv`;
  const big = (n: number) => { if (n > CAP) throw new CrmError(409, `That is more than ${CAP.toLocaleString('en')} rows. Choose a shorter period.`); };
  let csv: string, count: number;
  if (what === 'payments') {
    const where: Prisma.CrmPaymentWhereInput = { orgId: a.orgId, paidAt: win, sale: saleScope(a) }; big(count = await prisma.crmPayment.count({ where }));
    const rows = await prisma.crmPayment.findMany({ where, orderBy: { paidAt: 'asc' }, include: { sale: { select: { number: true, customerName: true } }, receipt: { select: { number: true } } } });
    csv = toCsv(['date', 'number', 'kind', 'status', 'sale', 'customer', 'method', 'reference', 'amount', 'currency', 'receipt'], rows.map((p) => [day(p.paidAt), p.number, p.kind, p.status, p.sale.number, p.sale.customerName, p.methodLabel, p.reference, p.amount.toFixed(), p.currency, p.receipt?.number]));
  } else if (what === 'invoices') {
    const where: Prisma.CrmInvoiceWhereInput = { orgId: a.orgId, issuedAt: win, sale: saleScope(a) }; big(count = await prisma.crmInvoice.count({ where }));
    const rows = await prisma.crmInvoice.findMany({ where, orderBy: { issuedAt: 'asc' }, include: { sale: true } }), { invoiceState } = await import('./invoices');
    csv = toCsv(['issued', 'number', 'sale', 'customer', 'due', 'status', 'total', 'paid on the sale', 'credited on the sale', 'left to pay', 'currency'], rows.map((i) => [day(i.issuedAt), i.number, i.sale.number, i.sale.customerName, day(i.dueAt), invoiceState(i, i.sale), i.total.toFixed(), i.sale.paid.toFixed(), i.sale.credited.toFixed(), i.status === 'issued' ? i.sale.outstanding.toFixed() : '0', i.currency]));
  } else if (what === 'receipts') {
    const where: Prisma.CrmReceiptWhereInput = { orgId: a.orgId, issuedAt: win, sale: saleScope(a) }; big(count = await prisma.crmReceipt.count({ where }));
    const rows = await prisma.crmReceipt.findMany({ where, orderBy: { issuedAt: 'asc' }, include: { sale: { select: { number: true, customerName: true } }, payment: { select: { number: true, methodLabel: true, reference: true, status: true } } } });
    csv = toCsv(['issued', 'number', 'kind', 'payment', 'payment status', 'sale', 'customer', 'method', 'reference', 'amount', 'currency'], rows.map((r) => [day(r.issuedAt), r.number, r.kind, r.payment.number, r.payment.status, r.sale.number, r.sale.customerName, r.payment.methodLabel, r.payment.reference, r.amount.toFixed(), r.currency]));
  } else if (what === 'commission') {
    if (!may(a, 'commissions.view')) need(a, 'commissions.manage');
    const where: Prisma.CrmCommissionWhereInput = { AND: [commissionScope(a), { earnedAt: win }] }; big(count = await prisma.crmCommission.count({ where }));
    const rows = await prisma.crmCommission.findMany({ where, orderBy: { earnedAt: 'asc' } }), who = await names(a.orgId, rows.map((x) => x.userId)), sales = new Map<string, string>();
    for (let i = 0; i < rows.length; i += 1000) for (const s of await prisma.crmSale.findMany({ where: { orgId: a.orgId, id: { in: rows.slice(i, i + 1000).map((x) => x.saleId) } }, select: { id: true, number: true } })) sales.set(s.id, s.number);
    csv = toCsv(['earned', 'person', 'sale', 'rule', 'reason', 'amount', 'currency', 'status', 'paid on'], rows.map((c) => { const k = c.calc as { name?: string; why?: string }; return [day(c.earnedAt), who[c.userId], sales.get(c.saleId), k.name, k.why, c.amount.toFixed(), c.currency, c.status, day(c.paidAt)]; }));
  } else {
    const where: Prisma.CrmSaleWhereInput = { AND: [saleScope(a), { saleDate: win }] };
    if (what === 'sales') {
      big(count = await prisma.crmSale.count({ where }));
      const rows = await prisma.crmSale.findMany({ where, orderBy: { saleDate: 'asc' } }), who = await names(a.orgId, rows.map((x) => x.salespersonId));
      csv = toCsv(['date', 'number', 'customer', 'company', 'email', 'salesperson', 'status', 'subtotal', 'discount', 'tax', 'total', 'credited', 'paid', 'refunded', 'outstanding', 'currency'], rows.map((s) => [day(s.saleDate), s.number, s.customerName, s.companyName, s.customerEmail, s.salespersonId ? who[s.salespersonId] : '', stateOf(s), ...[s.subtotal, s.discountTotal, s.taxTotal, s.total, s.credited, s.paid, s.refunded, s.outstanding].map((v) => v.toFixed()), s.currency]));
    } else {
      const lines: Prisma.CrmSaleItemWhereInput = { orgId: a.orgId, sale: where }; big(count = await prisma.crmSaleItem.count({ where: lines }));
      const rows = await prisma.crmSaleItem.findMany({ where: lines, include: { sale: { select: { number: true, saleDate: true, customerName: true, currency: true, status: true, paymentStatus: true } } }, orderBy: [{ sale: { saleDate: 'asc' } }, { position: 'asc' }] }), cost = may(a, 'products.cost');
      csv = toCsv(['date', 'sale', 'status', 'customer', 'product', 'sku', 'category', 'quantity', 'unit', 'price', 'discount', 'tax', 'total', 'currency', ...(cost ? ['cost each'] : [])], rows.map((i) => [day(i.sale.saleDate), i.sale.number, stateOf(i.sale), i.sale.customerName, i.name, i.sku, i.categoryName, i.quantity.toFixed(), i.unitName, i.unitPrice.toFixed(), i.discount.toFixed(), i.tax.toFixed(), i.total.toFixed(), i.sale.currency, ...(cost ? [i.unitCost?.toFixed() ?? ''] : [])]));
    }
  }
  await audit(prisma, a, 'crm.sales.exported', { type: 'report', id: what, name }, { meta: { rows: count, from: r.fromKey, to: r.toKey } });
  return { csv, filename: name };
}
