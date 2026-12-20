import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('43_crm_pipeline', () => {
  const sql = readFileSync('prisma/migrations/43_crm_pipeline/migration.sql', 'utf8');
  it('adds its own tables and one task column', () => {
    expect(sql.match(/CREATE TABLE `(\w+)`/g)).toEqual(['CREATE TABLE `CrmPipeline`', 'CREATE TABLE `CrmStage`', 'CREATE TABLE `CrmOpportunity`']);
    expect(sql.match(/ALTER TABLE `CrmContactTask`[^;]*/g)).toEqual(['ALTER TABLE `CrmContactTask` ADD COLUMN `opportunityId` VARCHAR(40) NULL']);
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE|RENAME)\b/m);
  });
});
