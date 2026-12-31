import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('72_crm_one_place_and_erase', () => {
  const sql = readFileSync('prisma/migrations/72_crm_one_place_and_erase/migration.sql', 'utf8').replace(/^--.*$/gm, '');
  it('adds two empty columns and one new table, and touches no existing row', () => {
    expect(sql.match(/ADD COLUMN[^,;]*/g)).toEqual(['ADD COLUMN `movedAt` DATETIME(3) NULL', 'ADD COLUMN `movedAt` DATETIME(3) NULL']);
    expect(sql.match(/CREATE TABLE `(\w+)`/g)).toEqual(['CREATE TABLE `CrmDoNotContact`']);
    expect(sql).not.toMatch(/\b(DROP|TRUNCATE|RENAME|MODIFY|CHANGE|INSERT)\b|^\s*(UPDATE|DELETE)\b/m);
  });
  it('has room for a hash and nowhere to put the detail itself', () => {
    expect(sql).toContain('`hash` CHAR(64) NOT NULL');
    expect(sql).not.toMatch(/`(email|phone|value|name|norm)`/);
  });
});
