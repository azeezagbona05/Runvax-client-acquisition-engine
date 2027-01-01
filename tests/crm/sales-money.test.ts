import { describe, expect, it } from 'vitest';
import { addLines, computeLine, currencyDp, decStr, minor, parseDec, showMoney, showQty } from '@/lib/crm/sales/money';
import { dueFor, pickRule } from '@/lib/crm/sales/commission';
import { ALL_PERMISSIONS, BUILT_IN, ROLE_DEFAULTS, within, type Permission } from '@/lib/crm/sales/permissions';
import { unitPrice } from '@/lib/crm/sales/unitPrice';

const line = (o: Partial<Parameters<typeof computeLine>[0]>, dp = 2, q = 4) => { const r = computeLine({ quantity: '1', unitPrice: '10', ...o }, dp, q); if (!r.ok) throw new Error(r.error); return r.line; };
const shown = (l: ReturnType<typeof line>, dp = 2) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, decStr(v, dp)]));

describe('money', () => {
  it('reads what people type and refuses what it cannot keep exactly', () => {
    expect(parseDec('1,234.50', 2)).toBe(BigInt(123450)); expect(parseDec('.5', 2)).toBe(BigInt(50)); expect(parseDec(' 7 ', 0)).toBe(BigInt(7)); expect(parseDec('1.500', 2)).toBe(BigInt(150));
    for (const bad of ['', '.', 'abc', '1e5', '1.234', '12,34', '--1', 'Infinity', '99999999999999', null, undefined, {}, [], NaN]) expect(parseDec(bad, 2), String(bad)).toBeNull();
  });
  it('adds without drift', () => {
    expect(decStr(minor('0.1', 2) + minor('0.2', 2), 2)).toBe('0.30');
    const ten = Array.from({ length: 3 }, () => line({ unitPrice: '0.1' })); expect(decStr(addLines(ten).total, 2)).toBe('0.30');
    expect(showMoney('9007199254740.993', 'USD')).toBe('$9,007,199,254,740.99');
  });
  it('follows each currency', () => {
    expect([currencyDp('USD'), currencyDp('NGN'), currencyDp('JPY'), currencyDp('KWD')]).toEqual([2, 2, 0, 3]);
    expect(decStr(line({ quantity: '3', unitPrice: '33.3' }, 0).total, 0)).toBe('100'); expect(showMoney('1234.5', 'NGN')).toBe('₦1,234.50'); expect(showMoney('-5', 'USD')).toBe('-$5.00');
  });
  it('works out a line: discount first, then tax, added or already inside', () => {
    expect(shown(line({ quantity: '2.5', unitPrice: '4', discountType: 'percent', discountValue: '10', taxRate: '7.5' }))).toEqual({ gross: '10.00', discount: '1.00', tax: '0.68', taxIncluded: '0.00', total: '9.68' });
    expect(shown(line({ unitPrice: '107.5', taxRate: '7.5', taxInclusive: true }))).toEqual({ gross: '107.50', discount: '0.00', tax: '7.50', taxIncluded: '7.50', total: '107.50' });
    const t = addLines([line({ unitPrice: '19.99', quantity: '3', taxRate: '7.5' }), line({ unitPrice: '107.5', taxRate: '7.5', taxInclusive: true }), line({ unitPrice: '5', discountType: 'amount', discountValue: '5' })]);
    expect(t.subtotal - t.discount + t.tax - t.taxIncluded).toBe(t.total);
  });
  it('refuses lines that make no sense', () => {
    const bad = (o: object, q = 4) => { const r = computeLine({ quantity: '1', unitPrice: '10', ...o }, 2, q); return r.ok ? 'ok' : r.error; };
    expect(bad({ quantity: '0' })).toMatch(/more than zero/); expect(bad({ quantity: '-1' })).toMatch(/more than zero/); expect(bad({ quantity: '1.5' }, 0)).toMatch(/whole number/); expect(bad({ quantity: '1.55' }, 1)).toMatch(/1 decimal/);
    expect(bad({ unitPrice: '-1' })).toMatch(/zero or more/); expect(bad({ discountType: 'percent', discountValue: '101' })).toMatch(/100 percent/); expect(bad({ discountType: 'amount', discountValue: '10.01' })).toMatch(/more than the line/); expect(bad({ taxRate: '-1' })).toMatch(/tax rate/);
  });
  it('shows small unit prices in full', () => { expect(unitPrice('0.0125', 'USD')).toBe('USD 0.0125'); expect(unitPrice('12.5000', 'USD')).toBe('$12.50'); expect(showQty('2.5000')).toBe('2.5'); expect(showQty('100')).toBe('100'); });
});

describe('commission', () => {
  const at = (n: number) => new Date(2027, 0, n), rule = (o: object) => ({ userId: null, productId: null, categoryId: null, createdAt: at(1), ...o }) as Parameters<typeof pickRule>[0][number];
  it('uses the most particular rule', () => {
    const general = rule({}), cat = rule({ categoryId: 'c' }), prod = rule({ productId: 'p' }), mine = rule({ userId: 'u' }), newer = rule({ createdAt: at(2) }), all = [general, cat, prod, mine];
    const l = { productId: 'p', categoryId: 'c' };
    expect(pickRule(all, 'u', l)).toBe(mine); expect(pickRule(all, 'x', l)).toBe(prod); expect(pickRule(all, 'x', { productId: 'q', categoryId: 'c' })).toBe(cat); expect(pickRule(all, 'x', { productId: null, categoryId: null })).toBe(general);
    expect(pickRule([general, newer], 'x', l)).toBe(newer); expect(pickRule([mine], 'x', l)).toBeNull();
  });
  const b = BigInt, sale = (paid: number, refunded = 0, status = 'confirmed') => ({ status, total: b(10000), paid: b(paid), refunded: b(refunded) });
  const due = (basis: string, value: string, earnedOn: string, s: ReturnType<typeof sale>) => Number(dueFor({ basis, value, earnedOn, base: '100.00' }, s, 2));
  it('a deposit does not earn the whole commission unless the rule says so', () => {
    expect(due('sale', '10', 'paid', sale(2500))).toBe(0); expect(due('sale', '10', 'paid', sale(10000))).toBe(1000); expect(due('sale', '10', 'confirmed', sale(0))).toBe(1000);
    expect(due('collected', '10', 'paid', sale(2500))).toBe(250); expect(due('fixed', '30', 'paid', sale(9999))).toBe(0); expect(due('fixed', '30', 'paid', sale(10000))).toBe(3000);
  });
  it('goes down again with a refund or a cancelled sale', () => {
    expect(due('collected', '10', 'paid', sale(10000, 4000))).toBe(600); expect(due('sale', '10', 'paid', sale(10000, 4000))).toBe(600); expect(due('fixed', '30', 'paid', sale(10000, 10000))).toBe(0); expect(due('sale', '10', 'confirmed', sale(10000, 10000))).toBe(0);
    expect(due('sale', '10', 'confirmed', sale(0, 0, 'cancelled'))).toBe(0);
  });
});

describe('permissions', () => {
  it('a salesperson cannot confirm money, see cost or manage products; finance cannot sell', () => {
    for (const p of ['payments.record', 'payments.confirm', 'payments.refund', 'products.cost', 'products.manage', 'commissions.view', 'reports.sales', 'sales.discount'] as const) expect(ROLE_DEFAULTS.agent.perms).not.toContain(p);
    expect(ROLE_DEFAULTS.agent.scope).toBe('own'); expect(ROLE_DEFAULTS.manager.perms).not.toContain('payments.confirm');
    const fin = BUILT_IN.find((r) => r.key === 'finance')!; expect(fin.base).toBe('viewer'); expect(fin.perms).toContain('payments.confirm'); expect(fin.perms).not.toContain('sales.create'); expect(fin.perms).not.toContain('commissions.manage');
  });
  it('nobody hands out more than they hold', () => { const m = new Set<Permission>(ROLE_DEFAULTS.manager.perms); expect(within(['sales.view'] as Permission[], m)).toBe(true); expect(within(['payments.confirm'] as Permission[], m)).toBe(false); expect(within(ALL_PERMISSIONS, new Set(ALL_PERMISSIONS))).toBe(true); });
});
