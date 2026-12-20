import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('40_crm_profile_fields', () => {
  it('only adds two optional columns', () => {
    const sql = readFileSync('prisma/migrations/40_crm_profile_fields/migration.sql', 'utf8');
    const statements = sql.split(';').map((x) => x.replace(/--.*$/gm, '').trim()).filter(Boolean);
    expect(statements).toEqual([
      'ALTER TABLE `CrmCompany` ADD COLUMN `assigneeId` VARCHAR(40) NULL',
      'ALTER TABLE `CrmContact` ADD COLUMN `address` VARCHAR(400) NULL',
    ]);
  });
});
