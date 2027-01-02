/** Products, sales, payments, invoices, receipts and commission on a real disposable MySQL. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string; attachments?: { filename: string; content: Buffer }[] }[], fail: false }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<object>()), createTransporter: () => ({ sendMail: async (m: never) => { if (mail.fail) throw new Error('down'); mail.sent.push(m); return {}; } }) }));
import { prisma } from '@/lib/prisma';
import { recordEnquiry, type Actor } from '@/lib/crm/core/service';
import { deleteCategory, listProducts, listUnits, saveCategory, saveProduct, saveUnit } from '@/lib/crm/sales/catalogue';
import { cancelSale, createSale, getSale, listSales, setSaleStatus, updateSale } from '@/lib/crm/sales/sales';
import { confirmPayment, recordPayment, refundPayment, rejectPayment, reversePayment, listPayments } from '@/lib/crm/sales/payments';
import { cancelInvoice, createInvoice, getInvoice, issueInvoice, listInvoices, setDue, sweepOverdue } from '@/lib/crm/sales/invoices';
import { listReceipts, makeReceipt } from '@/lib/crm/sales/receipts';
import { sendDocument, staffPdf } from '@/lib/crm/sales/documents';
import { getSalesSettings, saveSalesSettings } from '@/lib/crm/sales/settings';
import { decideCommissions, listCommissions, saveRule } from '@/lib/crm/sales/commission';
import { changeMember } from '@/lib/crm/sales/team';
import { removeFile, uploadFile } from '@/lib/crm/sales/files';
import { as, makeOrg, makePeople, until, wipeOrgs } from '../helpers/crmSales';

const [O, M, R, F, X] = ['sl_owner', 'sl_manager', 'sl_rep', 'sl_fin', 'sl_other'];
let ORG = '', OTHER = '', CUST = '', owner: Actor, manager: Actor, rep: Actor, fin: Actor, outsider: Actor; const unit: Record<string, string> = {}, prod: Record<string, string> = {};
const money = async (id: string) => { const s = (await getSale(owner, id)).sale; return [s.paid, s.refunded, s.outstanding, s.state]; };
const sell = async (items: object[], extra: object = {}, a = owner) => (await createSale(a, { contactId: CUST, items, status: 'confirmed', ...extra })).id;
const pay = (saleId: string, amount: string, extra: object = {}) => recordPayment(owner, saleId, { amount, method: 'cash', confirm: true, confirmDuplicate: true, ...extra });

afterAll(() => wipeOrgs(['sl-main', 'sl-other'])); // an organization with sales cannot simply be deleted, so other suites must not inherit one
beforeAll(async () => {
  process.env.SMTP_HOST = 'test'; process.env.SMTP_FROM = 'RUNVAX <no-reply@runvax.test>';
  await wipeOrgs(['sl-main', 'sl-other']); await makePeople([O, M, R, F, X]);
  ORG = await makeOrg('sl-main', { [O]: 'owner', [M]: 'manager', [R]: 'agent', [F]: 'agent' }); OTHER = await makeOrg('sl-other', { [X]: 'owner' });
  owner = await as(ORG, O); await changeMember(owner, F, { choice: 'finance' });
  manager = await as(ORG, M); rep = await as(ORG, R); fin = await as(ORG, F); outsider = await as(OTHER, X);
  CUST = (await recordEnquiry(ORG, { name: 'Ada Buyer', email: 'ada@sl.test', quiet: true })).contactId; await prisma.crmContact.update({ where: { id: CUST }, data: { assigneeId: R } });
  await saveSalesSettings(owner, { currency: 'ngn', businessName: 'Bright Farms', taxLabel: 'VAT' });
  for (const u of await listUnits(ORG)) unit[u.name] = u.id;
});

describe('products and units', () => {
  it('come with ordinary units, and accept the organization\'s own', async () => {
    expect(Object.keys(unit).length).toBeGreaterThan(8);
    const crate = await saveUnit(owner, null, { name: 'Crate of 24', decimals: 0 }); unit.crate = crate.id;
    const bulk = await saveUnit(owner, null, { name: 'Bulk kilo', decimals: 3 }); unit.bulk = bulk.id;
    await expect(saveUnit(owner, null, { name: 'crate OF 24' })).rejects.toThrow(/already have/); await expect(saveUnit(owner, null, { name: 'x', decimals: 9 })).rejects.toThrow(/0 to 4/); await expect(saveUnit(outsider, crate.id, { name: 'mine' })).rejects.toThrow(/not found/);
  });
  it('keep one code each, hide the cost, and belong to one organization', async () => {
    const cat = await saveCategory(owner, null, 'Grains'); prod.cat = cat.id;
    prod.rice = (await saveProduct(owner, null, { name: 'Rice', sku: 'R-1', unitId: unit.bulk, price: '1,250.5', cost: '900', categoryId: cat.id })).id;
    prod.visit = (await saveProduct(owner, null, { name: 'Farm visit', kind: 'service', price: '10000', taxRate: '7.5' })).id;
    await expect(saveProduct(owner, null, { name: 'Other rice', sku: 'r-1', price: 1 })).rejects.toThrow(/SKU/);
    await saveProduct(outsider, null, { name: 'Their rice', sku: 'R-1', price: 1 }); // another organization's codes are its own
    await expect(saveProduct(owner, null, { name: 'x', price: '-1' })).rejects.toThrow(/zero or more/); await expect(saveProduct(owner, null, { name: 'x', price: '1', unitId: 'made-up' })).rejects.toThrow(/sold by/); await expect(saveProduct(rep, null, { name: 'x', price: '1' })).rejects.toThrow(/role|manager/i);
    expect((await listProducts(owner, { q: 'R-1' })).products[0]).toMatchObject({ name: 'Rice', price: '1250.5', cost: '900' });
    const seen = (await listProducts(rep, {})).products; expect(seen).toHaveLength(2); expect(JSON.stringify(seen)).not.toMatch(/"cost"|"900"/); await expect(saveProduct(manager, prod.rice, { cost: '1' })).rejects.toThrow();
  });
});

describe('a sale', () => {
  let id = '';
  it('copies products, prices, units and the customer, and gets the next number', async () => {
    const made = await createSale(rep, { contactId: CUST, items: [{ productId: prod.rice, quantity: '2.5' }, { productId: prod.visit, quantity: 1 }], idempotencyKey: 'k1' }); id = made.id;
    expect(made.number).toBe('SAL-00001'); expect(await createSale(rep, { contactId: CUST, items: [], idempotencyKey: 'k1' })).toEqual({ id, number: 'SAL-00001', repeated: true });
    const s = (await getSale(rep, id)).sale; expect(s).toMatchObject({ customerName: 'Ada Buyer', currency: 'NGN', subtotal: '13126.25', taxTotal: '750', total: '13876.25', outstanding: '13876.25', state: 'draft', salespersonId: R, createdById: R });
    expect(s.items.map((i) => [i.name, i.quantity, i.unitName, i.unitPrice, i.total])).toEqual([['Rice', '2.5', 'Bulk kilo', '1250.5', '3126.25'], ['Farm visit', '1', 'Session', '10000', '10750']]);
    expect(JSON.stringify(await getSale(rep, id))).not.toMatch(/unitCost/); expect(JSON.stringify(await getSale(owner, id))).toMatch(/"unitCost":"900"/);
  });
  it('keeps its price when the product changes, and its category name when that is removed', async () => {
    await saveProduct(owner, prod.rice, { price: '2000', name: 'Rice (new crop)' });
    const was = (await getSale(rep, id)).sale; await updateSale(rep, id, { items: was.items.map((i) => ({ id: i.id, quantity: i.quantity })) });
    expect((await getSale(rep, id)).sale).toMatchObject({ total: '13876.25' }); await deleteCategory(owner, prod.cat); expect((await getSale(owner, id)).sale.items[0]).toMatchObject({ name: 'Rice', categoryName: 'Grains' });
  });
  it('a salesperson cannot discount, reprice, or type in a line; a manager can', async () => {
    const rice = (o: object) => createSale(rep, { contactId: CUST, items: [{ productId: prod.rice, quantity: 1, ...o }] });
    await expect(rice({ unitPrice: '1' })).rejects.toThrow(/price/); await expect(rice({ discountType: 'percent', discountValue: 5 })).rejects.toThrow(/discount/); await expect(rice({ taxRate: '3' })).rejects.toThrow(/tax/); await expect(createSale(rep, { contactId: CUST, items: [{ name: 'Anything', quantity: 1, unitPrice: 1 }] })).rejects.toThrow(/from the list/);
    const m = await createSale(manager, { contactId: CUST, items: [{ productId: prod.rice, quantity: 1, discountType: 'percent', discountValue: 10 }, { name: 'Delivery', unitId: unit.crate, quantity: 1, unitPrice: '500' }] }); expect((await getSale(manager, m.id)).sale).toMatchObject({ discountTotal: '200', total: '2300' });
    await expect(createSale(owner, { contactId: CUST, items: [{ unitId: unit.crate, name: 'Crate', quantity: '1.5', unitPrice: 1 }] })).rejects.toThrow(/whole number/);
  });
  it('refuses other organizations\' customers, products and people', async () => {
    const theirs = (await recordEnquiry(OTHER, { name: 'Zed', email: 'z@sl.test', quiet: true })).contactId, p = (await listProducts(outsider, {})).products[0].id;
    await expect(createSale(owner, { contactId: theirs, items: [] })).rejects.toThrow(/customer/); await expect(createSale(owner, { contactId: CUST, items: [{ productId: p, quantity: 1 }] })).rejects.toThrow(/not there/); await expect(createSale(owner, { contactId: CUST, salespersonId: X, items: [] })).rejects.toThrow(/not in this organization/);
    await expect(getSale(outsider, id)).rejects.toThrow(/not found/); await expect(setSaleStatus(outsider, id, 'confirmed')).rejects.toThrow(/not found/); await expect(recordPayment(outsider, id, { amount: 1, method: 'cash' })).rejects.toThrow(/not found/);
  });
  it('being confirmed makes the person a customer; an empty one cannot be', async () => {
    const empty = await createSale(owner, { contactId: CUST, items: [] }); await expect(setSaleStatus(owner, empty.id, 'confirmed')).rejects.toThrow(/at least one/);
    await expect(recordPayment(owner, id, { amount: '1', method: 'cash' })).rejects.toThrow(/Confirm the sale/); await setSaleStatus(rep, id, 'pending'); await setSaleStatus(rep, id, 'confirmed');
    expect(await prisma.crmContact.findUnique({ where: { id: CUST }, select: { status: true, convertedAt: true } })).toMatchObject({ status: 'customer', convertedAt: expect.any(Date) });
    await expect(setSaleStatus(rep, id, 'draft')).rejects.toThrow(/only be cancelled/);
  });
  it('numbers stay unique and without gaps when many are saved at once', async () => {
    const before = (await getSalesSettings(owner)).nextSale, made = await Promise.all(Array.from({ length: 8 }, () => createSale(owner, { contactId: CUST, items: [] })));
    expect(made.map((m) => Number(m.number.slice(4))).sort((a, b) => a - b)).toEqual(Array.from({ length: 8 }, (_, i) => before + i));
  });
});

describe('money', () => {
  it('counts only once it is confirmed, and instalments settle the sale exactly', async () => {
    const id = await sell([{ name: 'Plan', quantity: 3, unitPrice: '33.33' }]); // 99.99
    const p = await recordPayment(fin, id, { amount: '40', method: 'bank_transfer', reference: 'TRX 001' }); expect(p.status).toBe('recorded'); expect(await money(id)).toEqual(['0', '0', '99.99', 'confirmed']); expect((await listReceipts(owner, { q: p.number })).total).toBe(0);
    await expect(recordPayment(fin, id, { amount: '60', method: 'cash' })).rejects.toThrow(/left to pay \(₦59.99\)/); // what is waiting is counted too
    await confirmPayment(fin, p.id); await confirmPayment(fin, p.id); expect(await money(id)).toEqual(['40', '0', '59.99', 'partially_paid']);
    await pay(id, '59.99'); expect(await money(id)).toEqual(['99.99', '0', '0', 'paid']); await expect(pay(id, '0.01')).rejects.toThrow(/already paid/);
    expect(await prisma.crmReceipt.count({ where: { saleId: id } })).toBe(2);
  });
  it('a salesperson cannot record or confirm, and finance cannot sell', async () => {
    const id = await sell([{ name: 'A', quantity: 1, unitPrice: '10' }]);
    await expect(recordPayment(rep, id, { amount: '1', method: 'cash' })).rejects.toThrow(); await expect(recordPayment(manager, id, { amount: '1', method: 'cash' })).rejects.toThrow(); await expect(createSale(fin, { contactId: CUST, items: [] })).rejects.toThrow();
  });
  it('catches the same payment entered twice, in every way it happens', async () => {
    const id = await sell([{ name: 'B', quantity: 1, unitPrice: '100' }]), p = { amount: '20', method: 'bank_transfer', reference: 'ab-77' };
    await recordPayment(owner, id, { ...p, idempotencyKey: 'pk' }); expect(await recordPayment(owner, id, { ...p, idempotencyKey: 'pk' })).toMatchObject({ repeated: true });
    await expect(recordPayment(owner, id, { ...p, reference: 'AB 77' })).rejects.toThrow(/already used/); await expect(recordPayment(owner, id, { ...p, reference: '' })).rejects.toMatchObject({ code: 'possible_duplicate' });
    expect((await recordPayment(owner, id, { ...p, reference: '', confirmDuplicate: true })).status).toBe('recorded'); expect(await prisma.crmPayment.count({ where: { saleId: id } })).toBe(2);
    await expect(recordPayment(owner, id, { amount: '1.234', method: 'cash' })).rejects.toThrow(/2 decimal/); await expect(recordPayment(owner, id, { amount: '-5', method: 'cash' })).rejects.toThrow(/more than zero/); await expect(recordPayment(owner, id, { amount: '5', method: 'barter' })).rejects.toThrow(/how it was paid/);
  });
  it('two people paying the last of it at the same moment: one wins', async () => {
    const id = await sell([{ name: 'C', quantity: 1, unitPrice: '50' }]), r = await Promise.allSettled([pay(id, '50'), pay(id, '50'), pay(id, '50')]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1); expect(await money(id)).toEqual(['50', '0', '0', 'paid']);
  });
  it('refunds keep the original and never exceed it', async () => {
    const id = await sell([{ name: 'D', quantity: 1, unitPrice: '100' }]), p = await pay(id, '100');
    await expect(refundPayment(owner, p.id, { amount: '30' })).rejects.toThrow(/Say why/); await refundPayment(fin, p.id, { amount: '30', reason: 'Damaged' }); expect(await money(id)).toEqual(['100', '30', '0', 'paid']);
    await expect(refundPayment(owner, p.id, { amount: '70.01', reason: 'x' })).rejects.toThrow(/Only ₦70.00/); await expect(reversePayment(owner, p.id, 'x')).rejects.toThrow(/Reverse the refund first/); await expect(cancelSale(owner, id, 'x')).rejects.toThrow(/Refund or reverse/);
    await refundPayment(owner, p.id, { reason: 'All back' }); expect(await money(id)).toEqual(['100', '100', '0', 'refunded']); await expect(pay(id, '1')).rejects.toThrow(/refunded/);
    expect((await prisma.crmPayment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('confirmed'); expect((await prisma.crmReceipt.findMany({ where: { saleId: id }, orderBy: { issuedAt: 'asc' } })).map((r) => r.kind)).toEqual(['receipt', 'refund', 'refund']);
  });
  it('a reversal makes the sale owe again and leaves both records', async () => {
    const id = await sell([{ name: 'E', quantity: 1, unitPrice: '80' }]), p = await pay(id, '80', { method: 'cheque', reference: 'CH1' });
    await reversePayment(fin, p.id, 'Cheque bounced'); expect(await money(id)).toEqual(['0', '0', '80', 'confirmed']); await expect(reversePayment(owner, p.id, 'x')).rejects.toThrow(/already reversed/);
    expect((await prisma.crmPayment.findMany({ where: { saleId: id }, orderBy: { createdAt: 'asc' } })).map((x) => [x.kind, x.status])).toEqual([['payment', 'reversed'], ['reversal', 'confirmed']]);
    await pay(id, '80', { method: 'cheque', reference: 'CH1' }); expect(await money(id)).toEqual(['80', '0', '0', 'paid']); // the bounced cheque's reference is free again
  });
  it('a rejected payment never counts; a paid sale\'s lines are fixed', async () => {
    const id = await sell([{ name: 'F', quantity: 1, unitPrice: '10' }]), p = await recordPayment(owner, id, { amount: '10', method: 'cash' });
    await expect(cancelSale(owner, id, 'x')).rejects.toThrow(/waiting/); await expect(updateSale(owner, id, { items: [] })).rejects.toThrow(); await rejectPayment(owner, p.id, 'Never arrived'); expect(await money(id)).toEqual(['0', '0', '10', 'confirmed']); await expect(confirmPayment(owner, p.id)).rejects.toThrow(/no longer/);
    await updateSale(owner, id, { items: [{ name: 'F2', quantity: 2, unitPrice: '10' }] }); expect((await getSale(owner, id)).sale.total).toBe('20');
    await pay(id, '5'); await expect(updateSale(owner, id, { items: [{ name: 'F3', quantity: 1, unitPrice: '1' }] })).rejects.toThrow(/fixed/); await updateSale(owner, id, { notes: 'Call first' }); expect((await getSale(owner, id)).sale.notes).toBe('Call first');
  });
  it('the list shows who did what, and only this organization\'s', async () => { const l = await listPayments(fin, { status: 'confirmed', limit: 200 }); expect(l.total).toBeGreaterThan(5); expect(Object.values(l.people)).toContain('sl_fin'); expect((await listPayments(outsider, {})).total).toBe(0); });
});

describe('invoices and receipts', () => {
  let sale = '', inv = '';
  it('an invoice gets its number when it is issued, once per sale', async () => {
    sale = await sell([{ productId: prod.rice, quantity: 2 }]); const [a, b] = await Promise.all([createInvoice(manager, sale), createInvoice(manager, sale)]); expect(a.id).toBe(b.id); expect(a.number).toBeNull(); inv = a.id;
    await expect(sendDocument(owner, 'invoice', inv, {})).rejects.toThrow(/Issue the invoice/); await issueInvoice(manager, inv); await issueInvoice(manager, inv);
    const i = await getInvoice(owner, inv); expect(i.invoice).toMatchObject({ number: 'INV-00001', state: 'issued', total: '4000', outstanding: '4000' }); expect(i.doc).toMatchObject({ business: { name: 'Bright Farms' }, customer: { name: 'Ada Buyer' } });
    expect(Math.round((+i.invoice.dueAt! - Date.now()) / 864e5)).toBeGreaterThanOrEqual(13); await expect(createInvoice(rep, sale)).rejects.toThrow(); await expect(getInvoice(outsider, inv)).rejects.toThrow(/not found/); await expect(updateSale(owner, sale, { items: [] })).rejects.toThrow(/invoice has been issued|Add at least/);
  });
  it('keeps saying what it said when the business changes its details', async () => { await saveSalesSettings(owner, { businessName: 'Renamed Ltd' }); expect((await getInvoice(owner, inv)).doc.business.name).toBe('Bright Farms'); await saveSalesSettings(owner, { businessName: 'Bright Farms' }); });
  it('is a real PDF, sent to the customer with the file attached', async () => {
    const pdf = Buffer.from((await staffPdf(rep, 'invoice', inv)).data); expect(pdf.subarray(0, 5).toString()).toBe('%PDF-'); expect(pdf.length).toBeGreaterThan(3000); await expect(staffPdf(outsider, 'invoice', inv)).rejects.toThrow(/not found/);
    mail.sent = []; expect(await sendDocument(fin, 'invoice', inv, { via: 'email' })).toEqual({ sentTo: 'ada@sl.test' }); expect(mail.sent[0]).toMatchObject({ to: 'ada@sl.test', subject: 'Invoice INV-00001 from Bright Farms' }); expect(mail.sent[0].attachments![0].filename).toBe('INV-00001.pdf'); expect(mail.sent[0].html).toContain('₦4,000.00');
    mail.fail = true; await expect(sendDocument(fin, 'invoice', inv, {})).rejects.toThrow(/could not be sent/); mail.fail = false; await expect(sendDocument(fin, 'invoice', inv, { via: 'whatsapp' })).rejects.toThrow(/no open WhatsApp/); await expect(sendDocument(rep, 'invoice', inv, {})).rejects.toThrow();
  });
  it('goes overdue, is pointed out once, and is reminded at most once a day', async () => {
    await prisma.crmInvoice.update({ where: { id: inv }, data: { dueAt: new Date(Date.now() - 864e5) } }); expect((await listInvoices(owner, { state: 'overdue' })).invoices.map((i) => i.id)).toEqual([inv]);
    expect(await sweepOverdue()).toBe(1); expect(await sweepOverdue()).toBe(0); expect(await until(() => prisma.crmNotification.findFirst({ where: { orgId: ORG, href: { contains: inv } } }))).toBeTruthy();
    mail.sent = []; await sendDocument(fin, 'invoice', inv, { reminder: true }); expect(mail.sent[0].subject).toMatch(/^Reminder: invoice INV-00001/); expect(mail.sent[0].html).toMatch(/was due on/); await expect(sendDocument(fin, 'invoice', inv, { reminder: true })).rejects.toThrow(/less than a day/);
    await setDue(manager, inv, new Date(Date.now() + 5 * 864e5).toISOString()); expect((await getInvoice(owner, inv)).invoice.state).toBe('issued');
    await pay(sale, '1000'); expect((await getInvoice(owner, inv)).invoice).toMatchObject({ state: 'partially_paid', outstanding: '3000' }); await pay(sale, '3000'); expect((await getInvoice(owner, inv)).invoice.state).toBe('paid'); await expect(sendDocument(fin, 'invoice', inv, { reminder: true })).rejects.toThrow(/nothing left/);
  });
  it('a cancelled invoice keeps its number, and the sale can have a new one', async () => {
    const s = await sell([{ name: 'G', quantity: 1, unitPrice: '5' }]), a = await createInvoice(owner, s, { issue: true }); await expect(cancelInvoice(owner, a.id, '')).rejects.toThrow(/Say why/); await cancelInvoice(owner, a.id, 'Wrong name'); const b = await createInvoice(owner, s, { issue: true }); expect(b.number).not.toBe(a.number); expect((await getInvoice(owner, a.id)).invoice).toMatchObject({ number: a.number, state: 'cancelled' });
    await cancelSale(owner, s, 'Changed their mind'); expect((await getInvoice(owner, b.id)).invoice.state).toBe('cancelled'); expect(await money(s)).toEqual(['0', '0', '0', 'cancelled']);
  });
  it('one receipt per payment, even when asked for together', async () => {
    await saveSalesSettings(owner, { autoReceipt: false }); const s = await sell([{ name: 'H', quantity: 1, unitPrice: '12' }]), p = await pay(s, '5'); expect(await prisma.crmReceipt.count({ where: { paymentId: p.id } })).toBe(0);
    const r = await Promise.all([makeReceipt(fin, p.id), makeReceipt(fin, p.id)]); expect(r[0]).toEqual(r[1]); await expect(makeReceipt(manager, p.id)).rejects.toThrow(); await saveSalesSettings(owner, { autoReceipt: true });
    const l = (await listReceipts(fin, { q: r[0].number })).receipts[0]; expect(l).toMatchObject({ amount: '5', balance: '7', inFull: false }); mail.sent = []; await sendDocument(fin, 'receipt', r[0].id, {}); expect(mail.sent[0].attachments).toHaveLength(1);
    const waiting = await recordPayment(owner, s, { amount: '1', method: 'cash' }); await expect(makeReceipt(fin, waiting.id)).rejects.toThrow(/Confirm the payment first/);
  });
  it('no two documents share a number', async () => { for (const t of ['CrmReceipt', 'CrmInvoice', 'CrmPayment', 'CrmSale']) expect(await prisma.$queryRawUnsafe(`SELECT number FROM ${t} WHERE orgId = ? AND number IS NOT NULL GROUP BY number HAVING COUNT(*) > 1`, ORG)).toEqual([]); });
});

describe('settings and files', () => {
  it('only an administrator changes them, numbers only go up, and the currency stays once used', async () => {
    await expect(saveSalesSettings(manager, { footer: 'x' })).rejects.toThrow(/administrator/); await expect(saveSalesSettings(owner, { nextSale: 1 })).rejects.toThrow(/only go up/); await expect(saveSalesSettings(owner, { currency: 'USD' })).rejects.toThrow(/cannot change/); await expect(saveSalesSettings(owner, { invoicePrefix: 'bad prefix!' })).rejects.toThrow(/prefix/);
    await saveSalesSettings(owner, { salePrefix: '2027/', nextSale: 500, numberPadding: 3 }); expect((await createSale(owner, { contactId: CUST, items: [] })).number).toBe('2027/500'); await saveSalesSettings(owner, { salePrefix: 'SAL-', numberPadding: 5 });
  });
  it('files are checked by what is in them, and proof of payment is kept', async () => {
    const s = await sell([{ name: 'I', quantity: 1, unitPrice: '1' }]), p = await pay(s, '1'), png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    await expect(uploadFile(owner, { kind: 'sale', name: 'x.png', bytes: Buffer.from('<script>alert(1)</script>'), saleId: s })).rejects.toThrow(/Use a PDF/); await expect(uploadFile(outsider, { kind: 'sale', name: 'x.png', bytes: png, saleId: s })).rejects.toThrow(/not found/);
    const proof = await uploadFile(fin, { kind: 'payment', name: 'proof.png', bytes: png, paymentId: p.id }); await expect(removeFile(owner, proof.id)).rejects.toThrow(/kept/); const f = await uploadFile(owner, { kind: 'sale', name: 'order.png', bytes: png, saleId: s }); await removeFile(owner, f.id); expect(await prisma.crmFileBlob.count({ where: { fileId: f.id } })).toBe(0);
  });
});

describe('commission', () => {
  const lines = (saleId: string) => prisma.crmCommission.findMany({ where: { saleId }, orderBy: { key: 'asc' } }).then((r) => r.map((x) => [x.amount.toFixed(), x.status]));
  it('follows the money, explains itself, and is fixed by the rule in force when sold', async () => {
    await expect(saveRule(manager, null, { name: 'x', basis: 'sale', value: 5 })).rejects.toThrow(); const r = await saveRule(owner, null, { name: 'Collected 10%', basis: 'collected', value: '10' });
    const id = await sell([{ name: 'J', quantity: 1, unitPrice: '200' }], { salespersonId: R }); expect(await lines(id)).toEqual([]); const p = await pay(id, '50'); expect(await lines(id)).toEqual([['5', 'earned']]);
    await saveRule(owner, r.id, { value: '50' }); await pay(id, '150'); expect(await lines(id)).toEqual([['5', 'earned'], ['15', 'earned']]); await refundPayment(owner, p.id, { reason: 'Part back' }); expect((await lines(id)).at(-1)).toEqual(['-5', 'earned']);
    const mine = await listCommissions(rep, {}); expect(mine.sums).toMatchObject({ earned: '15' }); expect(mine.commissions[0].calc).toMatchObject({ name: 'Collected 10%', value: '10', base: '200.00' }); expect(mine.seesOthers).toBe(false); await saveRule(owner, r.id, { active: false });
  });
  it('approval and payment are separate, and nobody below administrator approves their own', async () => {
    const all = (await listCommissions(owner, {})).commissions, ids = all.map((c) => c.id); await expect(decideCommissions(rep, ids, 'approve')).rejects.toThrow(); await expect(decideCommissions(owner, ids, 'pay')).rejects.toThrow(/changed/); await expect(decideCommissions(outsider, ids, 'approve')).rejects.toThrow(/not there/);
    expect(await decideCommissions(owner, ids, 'approve')).toBe(ids.length); expect(await decideCommissions(owner, ids, 'pay', 'January')).toBe(ids.length); expect((await listCommissions(rep, {})).sums).toEqual({ earned: '0', approved: '0', paid: '15' }); await expect(decideCommissions(owner, ids, 'unapprove')).rejects.toThrow(/changed/);
    const sale = all[0].saleId; await expect(updateSale(owner, sale, { salespersonId: M })).rejects.toThrow(/approved/);
  });
  it('a product rule beats the general one, and another salesperson starts again', async () => {
    await saveRule(owner, null, { name: 'General', basis: 'sale', value: '1', earnedOn: 'confirmed' }); await saveRule(owner, null, { name: 'Rice bonus', basis: 'fixed', value: '100', earnedOn: 'confirmed', productId: prod.rice });
    const id = await sell([{ productId: prod.rice, quantity: 1 }, { name: 'K', quantity: 1, unitPrice: '1000' }], { salespersonId: R }); expect((await lines(id)).map((l) => l[0]).sort()).toEqual(['10', '100']);
    await updateSale(owner, id, { salespersonId: M }); const rows = await prisma.crmCommission.findMany({ where: { saleId: id } }); expect(rows.filter((x) => x.userId === R).every((x) => x.status === 'void')).toBe(true); expect(rows.filter((x) => x.userId === M && x.status === 'earned')).toHaveLength(2);
    await cancelSale(owner, id, 'Gone'); expect((await prisma.crmCommission.findMany({ where: { saleId: id, userId: M } })).reduce((t, x) => t + Number(x.amount), 0)).toBe(0);
  });
  it('every money action is in the audit log', async () => { const a = new Set((await prisma.orgAuditLog.findMany({ where: { orgId: ORG }, select: { action: true } })).map((x) => x.action)); for (const k of ['crm.sale.created', 'crm.sale.status', 'crm.sale.cancelled', 'crm.payment.recorded', 'crm.payment.confirmed', 'crm.payment.rejected', 'crm.payment.refunded', 'crm.payment.reversed', 'crm.invoice.issued', 'crm.invoice.sent', 'crm.receipt.issued', 'crm.sales.settings', 'crm.commission.approved', 'crm.commission.paid', 'crm.product.updated']) expect(a, k).toContain(k); expect((await listSales(owner, {})).total).toBeGreaterThan(20); });
});
