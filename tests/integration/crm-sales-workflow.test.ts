/**
 * The whole way from a customer to a receipt in their portal, through the real web addresses: customer, products, sale, invoice, payments, receipts, reports.
 * Then what may go wrong: the same request twice, refunds, people without permission, other customers, and messages that fail half way.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string; attachments?: { filename: string; content: Buffer }[] }[], error: null as object | null }));
const st = vi.hoisted(() => ({ uid: '', org: '' }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<object>()), createTransporter: () => ({ sendMail: async (m: never) => { if (mail.error) throw Object.assign(new Error('mail'), mail.error); mail.sent.push(m); return {}; } }) }));
vi.mock('@/lib/requireUser', () => { const g = async () => (st.uid ? { ok: true, userId: st.uid } : { ok: false, response: new Response('{"error":"Unauthorized"}', { status: 401 }) }); return { requireVerifiedUser: g, requireUser: g }; });
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { type Actor } from '@/lib/crm/core/service';
import { listUnits } from '@/lib/crm/sales/catalogue';
import { cancelSale, createSale, getSale, updateSale } from '@/lib/crm/sales/sales';
import { confirmPayment, recordPayment, rejectPayment, reversePayment } from '@/lib/crm/sales/payments';
import { cancelInvoice, getInvoice, issueInvoice, listInvoices, reviseInvoice, setDue, sweepDueSoon, sweepOverdue } from '@/lib/crm/sales/invoices';
import { cancelCredit, getCredit, issueCredit } from '@/lib/crm/sales/credits';
import { sendNotices } from '@/lib/crm/sales/customerNotices';
import { NOTICE_EVENTS, type NoticeEvent } from '@/lib/crm/sales/noticeSettings';
import { saleActivity } from '@/lib/crm/sales/activity';
import { salesReport } from '@/lib/crm/sales/reports';
import { saveRule } from '@/lib/crm/sales/commission';
import { getSalesSettings, saveSalesSettings } from '@/lib/crm/sales/settings';
import { uploadFile } from '@/lib/crm/sales/files';
import { recordEnquiry } from '@/lib/crm/core/service';
import * as contacts from '@/app/api/crm-core/contacts/route';
import * as products from '@/app/api/crm-core/products/route';
import * as product from '@/app/api/crm-core/products/[id]/route';
import * as catalogue from '@/app/api/crm-core/catalogue/route';
import * as sales from '@/app/api/crm-core/sales/route';
import * as sale1 from '@/app/api/crm-core/sales/[id]/route';
import * as pays from '@/app/api/crm-core/sales/[id]/payments/route';
import * as pay1 from '@/app/api/crm-core/payments/[id]/route';
import * as inv1 from '@/app/api/crm-core/invoices/[id]/route';
import * as invPdf from '@/app/api/crm-core/invoices/[id]/pdf/route';
import * as rcps from '@/app/api/crm-core/receipts/route';
import * as rcp1 from '@/app/api/crm-core/receipts/[id]/route';
import * as rcpPdf from '@/app/api/crm-core/receipts/[id]/pdf/route';
import * as cred1 from '@/app/api/crm-core/credit-notes/[id]/route';
import * as credPdf from '@/app/api/crm-core/credit-notes/[id]/pdf/route';
import * as act from '@/app/api/crm-core/sales/[id]/activity/route';
import * as report from '@/app/api/crm-core/sales-reports/route';
import * as home from '@/app/api/portal/[access]/route';
import * as part from '@/app/api/portal/[access]/[section]/route';
import * as one from '@/app/api/portal/[access]/[section]/[id]/route';
import { as, makeOrg, makePeople, wipeOrgs } from '../helpers/crmSales';

const [O, R, V, X, ADA, BOB] = ['wf_owner', 'wf_rep', 'wf_view', 'wf_other', 'wf_ada', 'wf_bob'], SLUGS = ['wf-main', 'wf-other', 'wf-n'];
let ORG = '', OTHER = '', owner: Actor, outsider: Actor, ada = '', bob = '', inAda = '', inBob = '';
/* eslint-disable @typescript-eslint/no-explicit-any */
type Mod = Record<string, any>;
const call = async (mod: Mod, method: string, body?: object, id = '', q = '') => {
  const r: Response = await mod[method](new NextRequest(`http://x/api${q}`, { method, headers: { 'content-type': 'application/json', 'x-org-id': st.org, cookie: `rvx_org=${st.org}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: { id } });
  const type = r.headers.get('content-type') ?? ''; return { status: r.status, j: (type.includes('json') ? await r.json() : null) as any, bytes: type.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
};
const ok = async (...a: Parameters<typeof call>) => { const r = await call(...a); expect(r.status, JSON.stringify(r.j)).toBeLessThan(300); return r.j ?? r.bytes; };
const me = (uid: string, org = ORG) => { st.uid = uid; st.org = org; };
const portal = async (uid: string, access: string, section?: string, id?: string, q = '') => {
  st.uid = uid; const req = new NextRequest(`http://x/api${q}`), r: Response = id ? await one.GET(req, { params: { access, section: section!, id } }) : section ? await part.GET(req, { params: { access, section } }) : await home.GET(req, { params: { access } });
  const json = (r.headers.get('content-type') ?? '').includes('json'); return { status: r.status, j: (json ? await r.json() : null) as any, pdf: json ? null : Buffer.from(await r.arrayBuffer()) };
};
const isPdf = (b: Buffer | null) => b?.subarray(0, 5).toString() === '%PDF-';
const access = async (orgId: string, contactId: string, userId: string) => (await prisma.crmPortalAccess.create({ data: { orgId, contactId, userId } })).id;
const figures = (s: any) => [s.total, s.paid, s.credited, s.outstanding, s.state];

afterAll(() => wipeOrgs(SLUGS)); // an organization with sales cannot simply be deleted, so other suites must not inherit one
beforeEach(() => { mail.sent = []; mail.error = null; });
beforeAll(async () => {
  process.env.SMTP_HOST = 'test'; process.env.SMTP_FROM = 'RUNVAX <no-reply@runvax.test>';
  await wipeOrgs(SLUGS); await makePeople([O, R, V, X, ADA, BOB]);
  ORG = await makeOrg('wf-main', { [O]: 'owner', [R]: 'agent', [V]: 'viewer' }); OTHER = await makeOrg('wf-other', { [X]: 'owner' }); owner = await as(ORG, O); outsider = await as(OTHER, X);
  await saveSalesSettings(owner, { currency: 'NGN', businessName: 'Delta Homes', paymentInstructions: 'GTBank 0123456789', terms: 'Titles pass when everything is paid.' });
});

describe('from a customer to a receipt in their portal', () => {
  const unit: Record<string, string> = {}, prod: Record<string, string> = {}, r: Record<string, string> = {};
  it('1-2. a customer, and products sold in different units, one of them the business\'s own', async () => {
    me(O); ada = (await ok(contacts, 'POST', { name: 'Ada Obi', email: 'ada@wf.test', phone: '+2348030000001' })).id; await prisma.crmContact.update({ where: { id: ada }, data: { address: '4 Marina Road', assigneeId: R } });
    unit.acre = (await ok(catalogue, 'POST', { what: 'unit', name: 'Acre block', decimals: 2 })).id; for (const u of await listUnits(ORG)) unit[u.name] = u.id;
    prod.land = (await ok(products, 'POST', { name: 'Plot of land', unitId: unit.acre, price: '4500000', cost: '3100000' })).id; prod.survey = (await ok(products, 'POST', { name: 'Survey', kind: 'service', price: '500000', taxRate: '0' })).id;
  });
  it('3-4. a salesperson records a sale of several products and invoices it in one step, when allowed', async () => {
    me(R); const b = { contactId: ada, status: 'confirmed', items: [{ productId: prod.land, quantity: '2' }, { productId: prod.survey, quantity: 2 }] };
    expect((await call(sales, 'POST', { ...b, invoice: true })).status).toBe(403); expect(await prisma.crmSale.count({ where: { orgId: ORG } })).toBe(0); // the invoice was refused, so nothing was half made
    me(O); const made = await ok(sales, 'POST', { ...b, salespersonId: R, invoice: true, idempotencyKey: 'deal-1' }); r.sale = made.id; r.inv = made.invoice.id; expect(made.invoice.number).toBe('INV-00001');
    const again = await call(sales, 'POST', { ...b, salespersonId: R, invoice: true, idempotencyKey: 'deal-1' }); expect(again.status).toBe(200); expect(again.j).toMatchObject({ id: r.sale, repeated: true }); expect(await prisma.crmInvoice.count({ where: { orgId: ORG } })).toBe(1);
    const i = await ok(inv1, 'GET', undefined, r.inv); expect(i.invoice).toMatchObject({ state: 'issued', total: '10000000', outstanding: '10000000' }); expect(i.doc).toMatchObject({ customer: { name: 'Ada Obi', address: '4 Marina Road' }, business: { name: 'Delta Homes', paymentInstructions: 'GTBank 0123456789', terms: 'Titles pass when everything is paid.' } });
    expect(i.doc.lines.map((l: any) => [l.name, l.quantity, l.unit, l.total])).toEqual([['Plot of land', '2', 'Acre block', '9000000'], ['Survey', '2', 'Session', '1000000']]); expect(isPdf(await ok(invPdf, 'GET', undefined, r.inv))).toBe(true);
  });
  it('5. the invoice goes to the customer with the file attached', async () => {
    await ok(inv1, 'PATCH', { action: 'send', via: 'email' }, r.inv); expect(mail.sent).toHaveLength(1); expect(mail.sent[0]).toMatchObject({ to: 'ada@wf.test', subject: 'Invoice INV-00001 from Delta Homes' }); expect(mail.sent[0].attachments![0].filename).toBe('INV-00001.pdf'); expect((await ok(inv1, 'GET', undefined, r.inv)).invoice.sentTo).toBe('ada@wf.test');
  });
  it('6-11. three instalments make three receipts, each for its own amount, and the invoice follows', async () => {
    inAda = await access(ORG, ada, ADA); me(O); const want = [['3000000', '0', '7000000', 'partially_paid'], ['2000000', '3000000', '5000000', 'partially_paid'], ['5000000', '5000000', '0', 'paid']] as const;
    for (let i = 0; i < want.length; i++) {
      const [amount, before, left, state] = want[i], key = `inst-${i}`, p = await ok(pays, 'POST', { amount, method: 'bank_transfer', reference: `TRF/${i}01`, confirm: true, idempotencyKey: key }, r.sale); expect(p.status).toBe('confirmed');
      expect(await ok(pays, 'POST', { amount, method: 'bank_transfer', reference: `TRF/${i}01`, confirm: true, idempotencyKey: key }, r.sale)).toMatchObject({ id: p.id, repeated: true }); // 14. sent twice
      const l = (await ok(rcps, 'GET', undefined, '', `?saleId=${r.sale}`)).receipts; expect(l).toHaveLength(i + 1); expect(l[0]).toMatchObject({ amount, balance: left, invoice: 'INV-00001' }); r[`rcp${i}`] = l[0].id;
      const d = (await ok(rcp1, 'GET', undefined, l[0].id)).doc; expect(d).toMatchObject({ saleNumber: 'SAL-00001', total: '10000000', payment: { number: p.number, amount, paidBefore: before, balance: left, invoice: 'INV-00001', inFull: left === '0' } }); expect(isPdf(await ok(rcpPdf, 'GET', undefined, l[0].id))).toBe(true);
      expect((await ok(inv1, 'GET', undefined, r.inv)).invoice).toMatchObject({ state, outstanding: left });
    }
    const first = (await ok(rcp1, 'GET', undefined, r.rcp0)).doc.payment; expect([first.amount, first.balance]).toEqual(['3000000', '7000000']); // what it said on the day stays
    expect((await call(pays, 'POST', { amount: '1', method: 'cash', confirm: true }, r.sale)).status).toBe(409); expect((await ok(rcps, 'GET', undefined, '', '?q=INV-00001')).total).toBe(3);
  });
  it('12-13. the customer finds all of it in the portal and downloads it', async () => {
    const h = (await portal(ADA, inAda)).j; expect(h.totals).toMatchObject({ purchases: 1, total: '10000000', paid: '10000000', outstanding: '0' }); expect(h.activity.map((a: any) => a.what)).toEqual(expect.arrayContaining(['Purchase SAL-00001', 'Invoice INV-00001', 'Payment received, receipt RCP-00003'])); expect(h.notices.length).toBeGreaterThan(0);
    const sec = Object.fromEntries(await Promise.all(['sales', 'invoices', 'receipts', 'payments'].map(async (s) => [s, (await portal(ADA, inAda, s)).j.rows])));
    expect(sec.sales[0]).toMatchObject({ state: 'paid', paid: '10000000' }); expect(sec.invoices[0]).toMatchObject({ number: 'INV-00001', state: 'paid' }); expect(sec.receipts.map((x: any) => [x.amount, x.saleNumber, x.invoiceNumber])).toEqual([['5000000', 'SAL-00001', 'INV-00001'], ['2000000', 'SAL-00001', 'INV-00001'], ['3000000', 'SAL-00001', 'INV-00001']]); expect(sec.payments.map((x: any) => x.status)).toEqual(['confirmed', 'confirmed', 'confirmed']);
    for (const [s, id] of [['invoices', r.inv], ['receipts', r.rcp0], ['receipts', r.rcp1], ['receipts', r.rcp2]]) { const d = await portal(ADA, inAda, s, id); expect(d.status).toBe(200); expect(isPdf(d.pdf)).toBe(true); }
    const o = (await portal(ADA, inAda, 'sales', r.sale)).j; expect([o.invoices.length, o.payments.length, o.sale.items.length]).toEqual([1, 3, 2]); expect(JSON.stringify(o)).not.toMatch(/3100000|unitCost|salesperson|recordedBy/);
  });
  it('15. a refund and a reversal are records of their own, with their own papers', async () => {
    me(O); const ps = await prisma.crmPayment.findMany({ where: { saleId: r.sale, kind: 'payment' }, orderBy: { createdAt: 'asc' } }), before = await prisma.crmReceipt.findUniqueOrThrow({ where: { id: r.rcp1 } });
    await ok(pay1, 'PATCH', { action: 'reverse', reason: 'The transfer was recalled' }, ps[2].id); expect((await ok(inv1, 'GET', undefined, r.inv)).invoice).toMatchObject({ state: 'partially_paid', outstanding: '5000000' });
    await ok(pay1, 'PATCH', { action: 'refund', amount: '500000', reason: 'One survey was not done' }, ps[1].id); const s = (await ok(sale1, 'GET', undefined, r.sale)).sale; expect([s.paid, s.refunded, s.outstanding]).toEqual(['5000000', '500000', '5000000']);
    const l = (await ok(rcps, 'GET', undefined, '', `?saleId=${r.sale}`)).receipts; expect(l.map((x: any) => x.kind).sort()).toEqual(['receipt', 'receipt', 'receipt', 'refund', 'reversal']); expect(await prisma.crmReceipt.findUniqueOrThrow({ where: { id: r.rcp1 } })).toEqual(before); // the original is never rewritten
    expect((await portal(ADA, inAda, 'payments')).j.rows.map((x: any) => `${x.kind} ${x.status}`).sort()).toEqual(['payment confirmed', 'payment confirmed', 'payment reversed', 'refund confirmed', 'reversal confirmed']);
  });
  it('16. a member without the permission, another organization and somebody signed out change nothing', async () => {
    me(O); const before = JSON.stringify(await ok(sale1, 'GET', undefined, r.sale)), p = (await prisma.crmPayment.findFirstOrThrow({ where: { saleId: r.sale } })).id;
    for (const [uid, org, code] of [[V, ORG, [403]], [R, ORG, [403]], [X, OTHER, [404]], [X, ORG, [403, 404]], ['', ORG, [401]]] as const) {
      me(uid, org); const all = [await call(pays, 'POST', { amount: '1', method: 'cash', confirm: true }, r.sale), await call(pay1, 'PATCH', { action: 'reverse', reason: 'x' }, p), await call(inv1, 'PATCH', { action: 'cancel', reason: 'x' }, r.inv), await call(inv1, 'PATCH', { action: 'revise', reason: 'x' }, r.inv), await call(inv1, 'PATCH', { action: 'credit', amount: 1, reason: 'x' }, r.inv)];
      for (const x of all) expect(code as readonly number[], `${uid} in ${org === ORG ? 'main' : 'other'}`).toContain(x.status);
    }
    for (const [m, id] of [[inv1, r.inv], [invPdf, r.inv], [rcp1, r.rcp0], [rcpPdf, r.rcp0], [sale1, r.sale], [act, r.sale]] as [Mod, string][]) { me(X, OTHER); expect((await call(m, 'GET', undefined, id)).status).toBe(404); me(X, ORG); expect([403, 404]).toContain((await call(m, 'GET', undefined, id)).status); }
    me(O); expect(JSON.stringify(await ok(sale1, 'GET', undefined, r.sale))).toBe(before);
  });
  it('17. another customer of the same business opens none of it', async () => {
    bob = (await recordEnquiry(ORG, { name: 'Bob', email: 'bob@wf.test', quiet: true })).contactId; inBob = await access(ORG, bob, BOB); const cn = await prisma.crmCreditNote.findFirst({ where: { orgId: ORG } });
    for (const s of ['sales', 'invoices', 'receipts', 'payments']) expect((await portal(BOB, inBob, s)).j.rows).toEqual([]);
    for (const [s, id] of [['sales', r.sale], ['invoices', r.inv], ['receipts', r.rcp0], ['credits', cn?.id ?? 'x']]) { expect((await portal(BOB, inBob, s, id)).status).toBe(404); expect((await portal(BOB, inAda, s, id)).status).toBe(404); expect((await portal(O, inAda, s, id)).status).toBe(404); expect((await portal('', inAda, s, id)).status).toBe(401); }
  });
  it('18. a new price, unit name and business name leave every earlier record as it was', async () => {
    me(O); const was = [await ok(inv1, 'GET', undefined, r.inv), await ok(rcp1, 'GET', undefined, r.rcp0), (await ok(sale1, 'GET', undefined, r.sale)).sale.items];
    await ok(product, 'PATCH', { price: '9900000', name: 'Plot (2028 prices)' }, prod.land); await ok(catalogue, 'POST', { what: 'unit', id: unit.acre, name: 'Acre (renamed)' }); await saveSalesSettings(owner, { businessName: 'Delta Homes Ltd', terms: 'New terms' });
    expect([await ok(inv1, 'GET', undefined, r.inv), await ok(rcp1, 'GET', undefined, r.rcp0), (await ok(sale1, 'GET', undefined, r.sale)).sale.items]).toEqual(was); await saveSalesSettings(owner, { businessName: 'Delta Homes', terms: 'Titles pass when everything is paid.' });
  });
  it('the reports keep sold, invoiced, collected and refunded apart, and the activity tells the story', async () => {
    me(O); const t = (await ok(report, 'GET')).totals; expect(t).toMatchObject({ sales: 1, sold: '10000000', invoices: 1, invoiced: '10000000', collected: '5000000', refunded: '500000', outstanding: '5000000', receipts: 5, credits: 0 });
    for (const k of ['sales', 'lines', 'invoices', 'payments', 'receipts']) expect((await (await import('@/lib/crm/sales/reports')).exportSales(owner, k, {})).csv, k).toContain('SAL-00001');
    const a = (await ok(act, 'GET', undefined, r.sale)).rows as { what: string; name: string; who: string; amount: string }[]; expect(a.filter((x) => /receipt/i.test(x.what))).toHaveLength(5); expect(a.some((x) => x.who === 'wf_owner')).toBe(true); expect(a.length).toBeGreaterThan(10);
    const only = (await ok(act, 'GET', undefined, r.sale, `?invoice=${r.inv}`)).rows; expect(only.length).toBeGreaterThan(1); expect(only.length).toBeLessThan(a.length); expect((await call(act, 'GET', undefined, r.sale, '?invoice=made-up')).status).toBe(404);
  });
});

const sell = async (amount: string, extra: object = {}) => { const s = await createSale(owner, { contactId: ada, status: 'confirmed', items: [{ name: 'Thing', quantity: 1, unitPrice: amount }], invoice: true, ...extra }); return { id: s.id, inv: s.invoice!.id, number: s.invoice!.number! }; };
const pay = (id: string, amount: string, extra: object = {}) => recordPayment(owner, id, { amount, method: 'cash', confirm: true, confirmDuplicate: true, ...extra });
const view = async (id: string) => figures((await getSale(owner, id)).sale);

describe('correcting an issued invoice', () => {
  it('a credit note lowers what is owed, leaves the invoice as it was, and covers only what is unpaid', async () => {
    const s = await sell('1000', { taxRate: '0' }), was = (await getInvoice(owner, s.inv)).doc; await pay(s.id, '300');
    await expect(issueCredit(owner, s.inv, { amount: '701', reason: 'x' })).rejects.toThrow(/Only ₦700.00/); await expect(issueCredit(owner, s.inv, { amount: '10' })).rejects.toThrow(/what the credit note is for/); await expect(issueCredit(owner, s.inv, { amount: '-1', reason: 'x' })).rejects.toThrow(/more than zero/);
    await expect(issueCredit(await as(ORG, R), s.inv, { amount: '1', reason: 'x' })).rejects.toThrow(); await expect(issueCredit(outsider, s.inv, { amount: '1', reason: 'x' })).rejects.toThrow(/not found/);
    const [a, b] = await Promise.all([issueCredit(owner, s.inv, { amount: '200', reason: 'Late delivery', idempotencyKey: 'cn1' }), issueCredit(owner, s.inv, { amount: '200', reason: 'Late delivery', idempotencyKey: 'cn1' })]); expect(a.id).toBe(b.id); expect(a.number).toBe('CRN-00001');
    expect(await view(s.id)).toEqual(['1000', '300', '200', '500', 'partially_paid']); const i = await getInvoice(owner, s.inv); expect(i.doc).toEqual(was); expect(i.invoice).toMatchObject({ credited: '200', outstanding: '500' }); expect(i.credits).toHaveLength(1);
    const c = await getCredit(owner, a.id); expect(c.doc.credit).toMatchObject({ amount: '200', reason: 'Late delivery', invoice: s.number, creditedToDate: '200', paidToDate: '300', balance: '500' }); me(O); expect(isPdf(await ok(credPdf, 'GET', undefined, a.id))).toBe(true);
    await ok(cred1, 'PATCH', { action: 'send', via: 'email' }, a.id); expect(mail.sent[0].attachments![0].filename).toBe('CRN-00001.pdf'); expect((await portal(ADA, inAda, 'credits', a.id)).status).toBe(200); expect((await portal(BOB, inBob, 'credits', a.id)).status).toBe(404);
    await expect(updateSale(owner, s.id, { items: [{ name: 'Z', quantity: 1, unitPrice: 1 }] })).rejects.toThrow(); await pay(s.id, '500'); expect(await view(s.id)).toEqual(['1000', '800', '200', '0', 'paid']); await expect(issueCredit(owner, s.inv, { amount: '1', reason: 'x' })).rejects.toThrow(/record a refund/);
    await cancelCredit(owner, a.id, 'Agreed otherwise'); expect(await view(s.id)).toEqual(['1000', '800', '0', '200', 'partially_paid']); await expect(cancelCredit(owner, a.id, 'x')).rejects.toThrow(/already/); expect((await getCredit(owner, a.id)).doc.credit!.amount).toBe('200');
  });
  it('money waiting to be checked cannot be credited away, nor can the whole of an unpaid sale', async () => {
    const s = await sell('100'); await expect(issueCredit(owner, s.inv, { amount: '100', reason: 'x' })).rejects.toThrow(/Cancel the sale instead/); const p = await recordPayment(owner, s.id, { amount: '80', method: 'cash' }); await expect(issueCredit(owner, s.inv, { amount: '21', reason: 'x' })).rejects.toThrow(/waiting to be confirmed/);
    const c = await issueCredit(owner, s.inv, { amount: '20', reason: 'Goodwill' }); await confirmPayment(owner, p.id); expect(await view(s.id)).toEqual(['100', '80', '20', '0', 'paid']); await reversePayment(owner, p.id, 'Wrong sale'); expect(await view(s.id)).toEqual(['100', '0', '20', '80', 'confirmed']); await cancelCredit(owner, c.id, 'x');
  });
  it('a correction replaces the invoice, reads the customer again, and keeps the payments', async () => {
    const s = await sell('400'); await pay(s.id, '100'); await prisma.crmContact.update({ where: { id: ada }, data: { name: 'Ada Obi-Cole', address: '9 New Street' } });
    await expect(reviseInvoice(owner, s.inv, '')).rejects.toThrow(/Say what/); const d = await reviseInvoice(owner, s.inv, 'Married name'); await expect(reviseInvoice(owner, s.inv, 'again')).rejects.toThrow(/cancelled/); await expect(reviseInvoice(owner, d.id, 'x')).rejects.toThrow(/still a draft/);
    await issueInvoice(owner, d.id); const old = await getInvoice(owner, s.inv), now = await getInvoice(owner, d.id); expect(old.invoice).toMatchObject({ state: 'cancelled', number: s.number, cancelReason: 'Married name' }); expect(old.doc.customer.name).toBe('Ada Obi'); expect(old.replacedBy?.id).toBe(d.id);
    expect(now.doc).toMatchObject({ customer: { name: 'Ada Obi-Cole', address: '9 New Street' }, replaces: s.number }); expect(now.replaces?.id).toBe(s.inv); expect(now.invoice).toMatchObject({ state: 'partially_paid', outstanding: '300' }); expect(now.invoice.number).not.toBe(s.number);
    await prisma.crmContact.update({ where: { id: ada }, data: { name: 'Ada Obi' } }); expect((await salesReport(owner, {})).totals.invoices).toBe((await listInvoices(owner, { limit: 200 })).invoices.filter((i) => i.issuedAt && i.state !== 'cancelled').length);
  });
  it('a later due date is shown beside the one on the paper, which does not change', async () => {
    const s = await sell('50'), was = (await getInvoice(owner, s.inv)).doc.dueAt; await setDue(owner, s.inv, new Date(Date.now() + 40 * 864e5).toISOString()); const i = await getInvoice(owner, s.inv); expect(i.doc.dueAt).toBe(was); expect(new Date(i.invoice.dueAt!).toISOString()).not.toBe(was); await cancelSale(owner, s.id, 'x');
  });
  it('commission follows a credit note down and back up', async () => {
    const rule = await saveRule(owner, null, { name: 'Ten', basis: 'sale', value: '10', earnedOn: 'confirmed' }), s = await sell('1000', { salespersonId: R }), sum = async () => (await prisma.crmCommission.findMany({ where: { saleId: s.id, status: { not: 'void' } } })).reduce((t, x) => t + Number(x.amount), 0);
    expect(await sum()).toBe(100); const c = await issueCredit(owner, s.inv, { amount: '400', reason: 'Less work' }); expect(await sum()).toBe(60); await cancelCredit(owner, c.id, 'x'); expect(await sum()).toBe(100); await saveRule(owner, rule.id, { active: false });
  });
});

describe('telling the customer', () => {
  let N = '', own: Actor, cid = '', acc = '';
  const on = (ch: Partial<Record<'portal' | 'email' | 'whatsapp' | 'telegram', boolean>>, only?: NoticeEvent[]) => Object.fromEntries(Object.keys(NOTICE_EVENTS).map((e) => [e, !only || only.includes(e as NoticeEvent) ? ch : { portal: false }]));
  const deal = async (amount = '100', extra: object = {}) => { const s = await createSale(own, { contactId: cid, status: 'confirmed', items: [{ name: 'Thing', quantity: 1, unitPrice: amount }], invoice: true, ...extra }); return { id: s.id, inv: s.invoice!.id }; };
  const paid = (id: string, amount: string, extra: object = {}) => recordPayment(own, id, { amount, method: 'cash', confirm: true, confirmDuplicate: true, ...extra });
  const rows = (saleId: string) => prisma.crmCustomerNotice.findMany({ where: { orgId: N, saleId }, orderBy: [{ createdAt: 'asc' }, { channel: 'asc' }] });
  const later = (ms: number) => prisma.crmCustomerNotice.updateMany({ where: { orgId: N, status: 'queued' }, data: { nextAt: new Date(Date.now() - ms) } });
  beforeAll(async () => { N = await makeOrg('wf-n', { [O]: 'owner' }); own = await as(N, O); cid = (await recordEnquiry(N, { name: 'Chi', email: 'chi@wf.test', quiet: true })).contactId; acc = await access(N, cid, BOB); });

  it('by default nothing is sent anywhere; it only shows in the portal', async () => {
    const s = await deal(); await paid(s.id, '40'); expect(mail.sent).toEqual([]); expect(await rows(s.id)).toEqual([]); const n = (await portal(BOB, acc)).j.notices.map((x: any) => x.body); expect(n).toHaveLength(2); expect(n.join()).toMatch(/Your receipt is RCP-00001.*60\.00 is left to pay/); expect(n.join()).toMatch(/Invoice INV-00001 for .*100\.00 is ready/); expect((await getSalesSettings(own)).channels).toMatchObject({ whatsapp: false, telegram: false });
  });
  it('one payment brings one email, with its receipt, however often the request is repeated', async () => {
    await saveSalesSettings(own, { customerNotices: on({ email: true }) }); const s = await deal(); expect(mail.sent.map((m) => [m.to, m.attachments?.[0].filename])).toEqual([['chi@wf.test', 'INV-00002.pdf']]); mail.sent = [];
    await paid(s.id, '40', { idempotencyKey: 'n1' }); await paid(s.id, '40', { idempotencyKey: 'n1' }); await sendNotices({ saleId: s.id }); await sendNotices(); expect(mail.sent).toHaveLength(1); expect(mail.sent[0].attachments![0].filename).toBe('RCP-00002.pdf'); expect(mail.sent[0].html).toContain('60.00');
    const l = await rows(s.id); expect(l.map((x) => [x.event, x.status, x.sentTo])).toEqual([['invoice_issued', 'sent', 'chi@wf.test'], ['payment_confirmed', 'sent', 'chi@wf.test']]); expect((await prisma.crmReceipt.findFirstOrThrow({ where: { saleId: s.id } })).sentTo).toBe('chi@wf.test'); expect((await saleActivity(own, s.id)).rows.some((x) => /Told the customer by email/.test(x.what))).toBe(true);
  });
  it('a payment being checked, a refund, a credit note and a cancelled sale each say so once', async () => {
    const s = await deal(); mail.sent = []; const p = await recordPayment(own, s.id, { amount: '50', method: 'cash' }); expect(mail.sent[0].html).toMatch(/checking that it arrived/); expect(mail.sent[0].attachments).toEqual([]);
    await confirmPayment(own, p.id); await issueCredit(own, s.inv, { amount: '20', reason: 'x' }); await reversePayment(own, p.id, 'x'); expect((await rows(s.id)).map((x) => x.event)).toEqual(['invoice_issued', 'payment_recorded', 'payment_confirmed', 'credit_issued', 'payment_returned']);
    const q = await recordPayment(own, s.id, { amount: '10', method: 'cash' }); await rejectPayment(own, q.id, 'x'); await cancelSale(own, s.id, 'x'); expect((await rows(s.id)).at(-1)).toMatchObject({ event: 'sale_changed', status: 'sent' }); expect(new Set(mail.sent.map((m) => m.html)).size).toBe(mail.sent.length);
  });
  it('a mail service that is down is tried again later; the payment stands either way', async () => {
    mail.error = { code: 'ECONNREFUSED' }; const s = await deal(); await paid(s.id, '100'); expect(figures((await getSale(own, s.id)).sale)).toEqual(['100', '100', '0', '0', 'paid']); expect((await rows(s.id)).map((x) => [x.status, x.attempts])).toEqual([['queued', 1], ['queued', 1]]); expect(await sendNotices()).toBe(0); // not yet
    mail.error = null; await later(1000); await Promise.all([sendNotices(), sendNotices(), sendNotices()]); expect(mail.sent).toHaveLength(2); expect((await rows(s.id)).every((x) => x.status === 'sent')).toBe(true);
  });
  it('gives up after four tries, and never repeats one that may have gone', async () => {
    mail.error = { code: 'ECONNREFUSED' }; const s = await deal(); for (let i = 0; i < 5; i++) { await later(1000); await sendNotices(); } expect((await rows(s.id))[0]).toMatchObject({ status: 'failed', attempts: 4 });
    mail.error = { code: 'ESOCKET' }; const t = await deal(); mail.error = null; await later(1000); await sendNotices(); expect((await rows(t.id))[0]).toMatchObject({ status: 'unsure', attempts: 1 }); expect(mail.sent).toEqual([]);
    mail.error = { responseCode: 550 }; const u = await deal(); expect((await rows(u.id))[0].status).toBe('failed'); mail.error = null; const v = await deal(); mail.sent = []; await prisma.$executeRaw`UPDATE CrmCustomerNotice SET status = 'sending', updatedAt = ${new Date(Date.now() - 36e5)} WHERE saleId = ${v.id}`; await sendNotices(); expect((await rows(v.id))[0].status).toBe('unsure'); expect(mail.sent).toEqual([]);
  });
  it('is not sent when it stopped being true, when they opted out, or where they never wrote', async () => {
    mail.error = { code: 'ECONNREFUSED' }; const s = await deal(); await cancelInvoice(own, s.inv, 'x'); mail.error = null; await later(1000); await sendNotices(); expect((await rows(s.id))[0]).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/no longer true/) });
    await saveSalesSettings(own, { customerNotices: on({ whatsapp: true, telegram: true }) }); const w = await deal(); expect((await rows(w.id)).map((x) => x.status)).toEqual(['skipped', 'skipped']);
    await saveSalesSettings(own, { customerNotices: on({ email: true }) }); me(O, N); await ok(await import('@/app/api/crm-core/contacts/[id]/optout/route'), 'POST', { optedOut: true }, cid); mail.sent = [];
    const o = await deal(); expect((await rows(o.id))[0]).toMatchObject({ status: 'skipped', reason: 'They asked not to be emailed.' }); expect(mail.sent).toEqual([]);
  });
  it('nearly due and overdue come once for each due date, and never for a paid invoice', async () => {
    cid = (await recordEnquiry(N, { name: 'Dan', email: 'dan@wf.test', quiet: true })).contactId; await saveSalesSettings(own, { customerNotices: on({ email: true }, ['invoice_due_soon', 'invoice_overdue']), dueSoonDays: 3 });
    const s = await deal(), t = await deal(), at = (id: string, ms: number) => prisma.crmInvoice.update({ where: { id }, data: { dueAt: new Date(Date.now() + ms), issuedAt: new Date(Date.now() - 5 * 864e5) } }); await paid(t.id, '100'); await at(s.inv, 2 * 864e5); await at(t.inv, 2 * 864e5); expect(mail.sent).toEqual([]);
    expect(await sweepDueSoon()).toBe(1); expect(await sweepDueSoon()).toBe(0); await sendNotices(); expect(mail.sent.map((m) => m.to)).toEqual(['dan@wf.test']); expect(mail.sent[0].html).toMatch(/is due by/); await at(s.inv, -864e5); await sweepOverdue(); await sweepOverdue(); await sendNotices(); expect(mail.sent).toHaveLength(2); expect(mail.sent[1].html).toMatch(/was due on/);
    await setDue(own, s.inv, new Date(Date.now() + 864e5).toISOString()); expect(await sweepDueSoon()).toBe(1); await sendNotices(); expect(mail.sent).toHaveLength(3); await saveSalesSettings(own, { dueSoonDays: 0 }); await setDue(own, s.inv, new Date(Date.now() + 2 * 864e5).toISOString()); expect(await sweepDueSoon()).toBe(0);
  });
});

describe('the catalogue in the portal', () => {
  it('is closed until the business opens it, and leaves out what was hidden', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), file = (await uploadFile(owner, { kind: 'product', name: 'p.png', bytes: png })).id; me(O); const p = (await ok(products, 'POST', { name: 'Shown lamp', price: '70', cost: '33.33', imageFileId: file })).id, hidden = (await ok(products, 'POST', { name: 'Hidden lamp', price: '70', inPortal: false, imageFileId: file })).id;
    expect((await portal(ADA, inAda, 'products')).status).toBe(404); expect((await portal(ADA, inAda, 'products', p)).status).toBe(404); await saveSalesSettings(owner, { portalCatalogue: true }); const l = (await portal(ADA, inAda, 'products', undefined, '?q=lamp')).j; expect(l.rows.map((x: any) => x.name)).toEqual(['Shown lamp']); expect(JSON.stringify(l)).not.toMatch(/33\.33|cost|sku/i);
    expect((await portal(ADA, inAda, 'products', p)).status).toBe(200); expect((await portal(ADA, inAda, 'products', hidden)).status).toBe(404); const theirs = await prisma.crmProduct.findFirst({ where: { orgId: OTHER } }); expect((await portal(ADA, inAda, 'products', theirs?.id ?? 'none')).status).toBe(404); await saveSalesSettings(owner, { portalCatalogue: false }); expect((await portal(ADA, inAda, 'products')).status).toBe(404);
  });
});

it('every figure on every sale adds up', async () => {
  const s = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) n FROM CrmSale s WHERE s.status = 'confirmed' AND s.paymentStatus <> 'refunded' AND (
    s.paid <> (SELECT COALESCE(SUM(p.amount),0) FROM CrmPayment p WHERE p.saleId = s.id AND p.kind = 'payment' AND p.status = 'confirmed') OR s.credited <> (SELECT COALESCE(SUM(c.amount),0) FROM CrmCreditNote c WHERE c.saleId = s.id AND c.status = 'issued') OR s.outstanding <> GREATEST(0, s.total - s.credited - s.paid))`;
  expect(Number(s[0].n)).toBe(0); expect(await prisma.$queryRaw`SELECT orgId, number FROM CrmCreditNote GROUP BY orgId, number HAVING COUNT(*) > 1`).toEqual([]); expect(await prisma.crmReceipt.count({ where: { payment: { status: 'recorded' } } })).toBe(0);
});

