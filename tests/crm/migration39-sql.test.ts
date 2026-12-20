import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('39_crm_tasks', () => {
  const sql = readFileSync('prisma/migrations/39_crm_tasks/migration.sql', 'utf8');
  it('only adds its own table', () => {
    expect(sql.match(/CREATE TABLE `(\w+)`/g)).toEqual(['CREATE TABLE `CrmContactTask`']);
    expect(sql.match(/ALTER TABLE `(\w+)`/g)!.every((m) => m.includes('CrmContactTask'))).toBe(true);
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE|RENAME)\b/m);
  });
});
