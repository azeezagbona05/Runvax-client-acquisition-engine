import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const DIRS = ['73_crm_catalogue', '74_crm_sales', '75_crm_commissions', '76_crm_portal'];
const read = (d: string, f: string) => readFileSync(`prisma/migrations/${d}/${f}`, 'utf8').replace(/^--.*$/gm, '');
const tables = (s: string, re: RegExp) => Array.from(s.matchAll(re), (m) => m[1]).sort();
describe.each(DIRS)('%s', (d) => {
  const up = read(d, 'migration.sql'), down = read(d, 'down.sql'), made = tables(up, /CREATE TABLE `(\w+)`/g);
  it('only adds new tables', () => {
    expect(made.length).toBeGreaterThan(0); expect(up).not.toMatch(/\b(DROP|TRUNCATE|RENAME|MODIFY|CHANGE|INSERT)\b|^\s*(UPDATE|DELETE)\b|ADD COLUMN/m);
    for (const t of tables(up, /ALTER TABLE `(\w+)`/g)) expect(made).toContain(t); // no existing table is altered
  });
  it('can be undone completely', () => { expect(tables(down, /DROP TABLE(?: IF EXISTS)? `(\w+)`/g)).toEqual(made); });
});
it('financial records hold on to their organization and sale', () => {
  const sql = read('74_crm_sales', 'migration.sql');
  for (const k of ['CrmSale_orgId', 'CrmPayment_orgId', 'CrmPayment_saleId', 'CrmInvoice_saleId', 'CrmReceipt_paymentId']) expect(sql).toMatch(new RegExp(`${k}_fkey[^;]*ON DELETE RESTRICT`));
  expect(sql).not.toMatch(/\b(FLOAT|DOUBLE)\b/);
});
it('the portal keeps only a hash of an invitation', () => { const sql = read('76_crm_portal', 'migration.sql'); expect(sql).toContain('`tokenHash` CHAR(64)'); expect(sql).not.toMatch(/`token`/); });
