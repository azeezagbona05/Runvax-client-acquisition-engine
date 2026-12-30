import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('69_crm_growth', () => {
  const sql = readFileSync('prisma/migrations/69_crm_growth/migration.sql', 'utf8');
  it('only adds: its own tables, columns that may be empty, and one index on a new empty column', () => {
    expect((sql.match(/CREATE TABLE `(\w+)`/g) ?? []).map((x) => x.slice(14, -1))).toEqual(['CrmSavedFilter', 'CrmImport']);
    for (const col of sql.match(/ADD COLUMN[^,;]*/g) ?? []) expect(col).toMatch(/ NULL$/);
    expect(sql.match(/CREATE UNIQUE INDEX[^;]*/g)).toEqual(['CREATE UNIQUE INDEX `CrmContactTask_previousId_key` ON `CrmContactTask`(`previousId`)']);
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE|RENAME)\b/m);
    expect(sql).not.toMatch(/\b(DROP|MODIFY|CHANGE) COLUMN\b/);
  });
});
