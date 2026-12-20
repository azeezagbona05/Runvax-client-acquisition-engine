import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const up = readFileSync('prisma/migrations/35_crm_automation/migration.sql', 'utf8');
const down = readFileSync('prisma/migrations/35_crm_automation/down.sql', 'utf8');
const TABLES = ['CrmAutomation', 'CrmAutomationStep', 'CrmAutomationRun', 'CrmAutomationSend'];

describe('migration 35_crm_automation is purely additive', () => {
  it('creates only the four automation tables and one nullable contact column', () => {
    expect(Array.from(up.matchAll(/CREATE TABLE `(\w+)`/g)).map((m) => m[1]).sort()).toEqual([...TABLES].sort());
    expect(up).not.toMatch(/DROP |TRUNCATE|DELETE FROM|UPDATE `|MODIFY|RENAME/i);
    for (const m of Array.from(up.matchAll(/ALTER TABLE `(\w+)`/g))) expect([...TABLES, 'CrmContact']).toContain(m[1]);
    expect(up).toMatch(/ALTER TABLE `CrmContact` ADD COLUMN `emailOptOutAt` DATETIME\(3\) NULL/);
  });
  it('scopes every table to an organization, and a person can be in a given automation once per trigger reference', () => {
    for (const t of TABLES) expect(up.split(`CREATE TABLE \`${t}\``)[1].split(');')[0]).toContain('`orgId` VARCHAR(191) NOT NULL');
    expect(up).toContain('UNIQUE INDEX `CrmAutomationRun_automationId_contactId_refKey_key`');
    expect(up).toContain('UNIQUE INDEX `CrmAutomationSend_runId_stepPosition_key`');
  });
  it('rollback drops exactly those tables and that column', () => {
    expect(Array.from(down.matchAll(/DROP TABLE IF EXISTS `(\w+)`/g)).map((m) => m[1]).sort()).toEqual([...TABLES].sort());
    expect(down).toContain('DROP COLUMN `emailOptOutAt`');
  });
});
