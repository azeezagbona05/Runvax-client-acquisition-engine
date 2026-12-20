import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const up = readFileSync('prisma/migrations/30_crm_core/migration.sql', 'utf8');
const down = readFileSync('prisma/migrations/30_crm_core/down.sql', 'utf8');
const NEW = ['CrmProfile', 'CrmCompany', 'CrmContact', 'CrmContactCompany', 'CrmLead', 'CrmInteraction', 'CrmDuplicate', 'CrmCustomField'];

describe('migration 30_crm_core is purely additive', () => {
  it('only creates the eight new tables', () => {
    const created = Array.from(up.matchAll(/CREATE TABLE `(\w+)`/g)).map((m) => m[1]).sort();
    expect(created).toEqual([...NEW].sort());
  });
  it('alters nothing but its own new tables (foreign keys), drops nothing', () => {
    for (const m of Array.from(up.matchAll(/ALTER TABLE `(\w+)`/g))) expect(NEW).toContain(m[1]);
    expect(up).not.toMatch(/DROP |TRUNCATE|DELETE FROM|UPDATE `/i);
  });
  it('every table is scoped to an organization with a cascading foreign key', () => {
    for (const t of NEW.filter((n) => n !== 'CrmContactCompany')) {
      expect(up).toMatch(new RegExp(`CREATE TABLE \`${t}\` \\([^;]*\`orgId\` VARCHAR\\(191\\) NOT NULL`));
      expect(up).toContain(`ADD CONSTRAINT \`${t}_orgId_fkey\` FOREIGN KEY (\`orgId\`) REFERENCES \`Organization\`(\`id\`) ON DELETE CASCADE`);
    }
  });
  it('rollback drops only the new tables', () => {
    const dropped = Array.from(down.matchAll(/DROP TABLE IF EXISTS `(\w+)`/g)).map((m) => m[1]).sort();
    expect(dropped).toEqual([...NEW].sort());
  });
});
