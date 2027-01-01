/** Sales figures, exports, and what the AI agents and connected AI apps are given, on a real disposable MySQL. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
const who = vi.hoisted(() => ({ id: '' })); vi.mock('@/lib/requireUser', () => { const g = async () => ({ ok: true, userId: who.id }); return { requireVerifiedUser: g, requireUser: g }; });
import { prisma } from '@/lib/prisma';
import { recordEnquiry, type Actor } from '@/lib/crm/core/service';
import { saveSettings } from '@/lib/crm/scheduling/config';
import { saveProduct } from '@/lib/crm/sales/catalogue';
import { cancelSale, createSale } from '@/lib/crm/sales/sales';
import { createInvoice } from '@/lib/crm/sales/invoices';
import { recordPayment, refundPayment, reversePayment } from '@/lib/crm/sales/payments';
import { saveSalesSettings } from '@/lib/crm/sales/settings';
import { exportSales, salesReport } from '@/lib/crm/sales/reports';
import { catalogueContext } from '@/lib/crm/sales/agentCatalogue';
import { APP, call, connect } from '../helpers/mcp';
import { as, makeOrg, makePeople, wipeOrgs } from '../helpers/crmSales';

const [O, R, S2, X] = ['rp_owner', 'rp_rep', 'rp_rep2', 'rp_other'];
let ORG = '', OTHER = '', owner: Actor, rep: Actor, c1 = '', tea = ''; const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
afterAll(() => wipeOrgs(['rp-main', 'rp-other'])); // an organization with sales cannot simply be deleted, so other suites must not inherit one
beforeAll(async () => {
  process.env.MCP_CONNECTIONS = '1'; process.env.NEXTAUTH_URL = APP; await wipeOrgs(['rp-main', 'rp-other']); await makePeople([O, R, S2, X]); ORG = await makeOrg('rp-main', { [O]: 'owner', [R]: 'agent', [S2]: 'agent' }); OTHER = await makeOrg('rp-other', { [X]: 'owner' }); owner = await as(ORG, O); rep = await as(ORG, R); await saveSettings(owner, { timezone: 'Africa/Lagos' });
  c1 = (await recordEnquiry(ORG, { name: '=cmd()', email: 'c1@rp.test', quiet: true })).contactId; tea = (await saveProduct(owner, null, { name: 'Green tea', price: '30', cost: '7.77', description: 'Loose leaf' })).id; await saveProduct(owner, null, { name: 'Old tea', price: '1', active: false });
  const sell = (salespersonId: string, unitPrice: string, o: object = {}) => createSale(owner, { contactId: c1, salespersonId, status: 'confirmed', items: [{ name: 'Work', quantity: 1, unitPrice }], ...o }), pay = (id: string, amount: string, o: object = {}) => recordPayment(owner, id, { amount, method: 'cash', confirm: true, confirmDuplicate: true, ...o });
  const a = await sell(R, '100'); await pay(a.id, '60'); // 40 owed
  const b = await sell(S2, '200'), pb = await pay(b.id, '200'); await refundPayment(owner, pb.id, { amount: '50', reason: 'x' }); // kept 150
  const c = await sell(R, '30', { items: [{ productId: tea, quantity: 1 }] }), pc = await pay(c.id, '30'); await reversePayment(owner, pc.id, 'bounced'); // 30 owed, nothing came in
  const gone = await sell(R, '999'); await cancelSale(owner, gone.id, 'x'); await createSale(owner, { contactId: c1, salespersonId: R, status: 'pending', items: [{ name: 'Maybe', quantity: 1, unitPrice: 500 }] }); await createSale(owner, { contactId: c1, items: [{ name: 'Draft', quantity: 1, unitPrice: 700 }] });
  const old = await sell(R, '80', { saleDate: ago(45) }); await pay(old.id, '80', { paidAt: ago(44) }); await recordPayment(owner, a.id, { amount: '10', method: 'card' }); // waiting
  const inv = await createInvoice(owner, a.id, { issue: true }); await prisma.crmInvoice.update({ where: { id: inv.id }, data: { dueAt: new Date(Date.now() - 864e5) } });
  const other = await as(OTHER, X); await createSale(other, { contactId: (await recordEnquiry(OTHER, { name: 'SECRET', email: 's@rp.test', quiet: true })).contactId, status: 'confirmed', items: [{ name: 'SECRET', quantity: 1, unitPrice: 5555 }] });
});

describe('the figures', () => {
  it('keep sold, collected, refunded and outstanding apart', async () => {
    const r = await salesReport(owner, { preset: '30d' }); expect(r.totals).toMatchObject({ sales: 3, sold: '330', collected: '260', payments: 2, refunded: '50', refunds: 1, net: '210.00', outstanding: '70', owing: 2, pending: 1, pendingValue: '500', drafts: 1, overdue: 1, overdueAmount: '40', waiting: 1, invoices: 1, average: '110.00' }); expect(r.totals.buyers).toBe(new Set((await prisma.crmSale.findMany({ where: { orgId: ORG, status: 'confirmed', saleDate: { gte: new Date(Date.now() - 30 * 86_400_000) } }, select: { contactId: true } })).map((x) => x.contactId)).size); expect(r.categories.every((c) => !!c.name)).toBe(true);
    expect(r.timezone).toBe('Africa/Lagos'); expect(JSON.stringify(r)).not.toContain('SECRET'); expect(r.products.map((p) => [p.name, p.sold])).toEqual([['Work', '300'], ['Green tea', '30']]); expect(r.methods).toEqual([{ method: 'Cash', count: 2, amount: '260' }]);
    expect(r.series.reduce((t, d) => t + Number(d.sold), 0)).toBe(330); expect(r.series.reduce((t, d) => t + Number(d.collected), 0)).toBe(260); expect(r.series).toHaveLength(30); expect(r.previous).toMatchObject({ sales: 1, sold: '80', collected: '80' });
  });
  it('compare people only for those who may', async () => {
    const r = await salesReport(owner, { preset: '30d' }); expect(r.people!.map((p) => [p.name, p.sales, p.sold, p.collected, p.refunded, p.outstanding])).toEqual([['rp_rep2', 1, '200', '200', '50', '0'], ['rp_rep', 2, '130', '60', '0', '70']]);
    const mine = await salesReport(rep, { preset: '30d' }); expect(mine.people).toBeNull(); expect(mine.seesAll).toBe(false); expect(mine.totals).toMatchObject({ sold: '130', collected: '60', refunded: '0' }); expect((await salesReport(rep, { preset: '30d', salesperson: S2 })).totals.sales).toBe(0); expect((await salesReport(owner, { preset: '30d', salesperson: S2 })).totals.sold).toBe('200');
  });
  it('every period works, and a long one is shown by month', async () => { for (const p of ['today', 'week', 'month', 'quarter', 'year', '7d', '90d', 'last_month']) { const r = await salesReport(owner, { preset: p }); expect(r.range.preset).toBe(p); expect(r.series.length).toBeGreaterThan(0); } const y = await salesReport(owner, { from: ago(200).slice(0, 10), to: ago(0).slice(0, 10) }); expect(y.series.length).toBeLessThanOrEqual(8); expect(y.totals.sold).toBe('410'); });
});
it('exports match the screen, cannot run formulas, and are logged', async () => {
  const s = await exportSales(owner, 'sales', { preset: '30d' }), rows = s.csv.trim().split(/\r?\n/); expect(rows).toHaveLength(7); expect(s.csv).not.toMatch(/(^|,)"?=cmd/m); expect(s.csv).toContain('cmd()'); expect(s.csv).not.toContain('SECRET'); for (const k of ['lines', 'payments', 'commission']) expect((await exportSales(owner, k, { preset: '30d' })).csv.length).toBeGreaterThan(20);
  await expect(exportSales(rep, 'sales', {})).rejects.toThrow(); await expect(exportSales(owner, 'users', {})).rejects.toThrow(/Unknown/); expect(await prisma.orgAuditLog.count({ where: { orgId: ORG, action: 'crm.sales.exported' } })).toBe(4);
});
describe('the AI agents', () => {
  const agent = async () => prisma.customAgent.create({ data: { userId: O, orgId: ORG, kind: 'assistant', name: 'Desk', status: 'active', publicKey: `rva_rp${Date.now()}aaaa`.slice(0, 24), config: { business: { name: 'x', about: 'y' } } } });
  it('the receptionist gets prices only when the business says so, and never the cost', async () => {
    const a = await agent(); expect(await catalogueContext(a, 'How much is green tea?')).toBeNull(); await saveSalesSettings(owner, { aiCatalogue: true }); const t = (await catalogueContext(a, 'How much is green tea?'))!; expect(t).toContain('Green tea: $30.00 per piece. Loose leaf'); expect(t).not.toMatch(/7\.77|Old tea|cost/);
    const was = process.env.CRM_SALES; process.env.CRM_SALES = '0'; expect(await catalogueContext(a, 'tea')).toBeNull(); if (was === undefined) delete process.env.CRM_SALES; else process.env.CRM_SALES = was;
  });
  it('a connected AI app reads what its person may read, and has no way to change money', async () => {
    who.id = O; const o = (await connect([ORG])).access, s = (await call(o, 'list_sales', { status: 'owing' })).data; expect(s.total).toBe(2); expect((await call(o, 'list_products', {})).data.products.map((p: { name: string }) => p.name)).toEqual(['Green tea']); expect(JSON.stringify((await call(o, 'list_products', {})).data)).not.toContain('7.77'); expect((await call(o, 'list_invoices', { status: 'overdue' })).data.total).toBe(1);
    const r = (await call(o, 'get_sales_report', { period: '30d' })).data; expect(r).toMatchObject({ sold: '330', collected: '260', refunded: '50', outstanding_now: '70' }); expect(r.people).toHaveLength(2); who.id = R; const m = (await connect([ORG])).access; expect((await call(m, 'get_sales_report', { period: '30d' })).data).toMatchObject({ sold: '130', people: null });
    const { allTools } = await import('@/lib/mcp/tools'); expect(allTools().filter((t) => /sale|payment|invoice|receipt|product/.test(t.name)).every((t) => t.level === 'read')).toBe(true);
  });
});
