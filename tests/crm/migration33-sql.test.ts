import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const up = readFileSync('prisma/migrations/33_crm_scheduling/migration.sql', 'utf8');
const down = readFileSync('prisma/migrations/33_crm_scheduling/down.sql', 'utf8');
const TABLES = ['CrmSchedulingSettings', 'CrmLocation', 'CrmService', 'CrmStaff', 'CrmStaffService', 'CrmAvailabilityRule', 'CrmBlockedTime', 'CrmAppointment', 'CrmBookingAttempt'];

describe('migration 33_crm_scheduling is purely additive', () => {
  it('creates only scheduling tables and alters only those', () => {
    expect(Array.from(up.matchAll(/CREATE TABLE `(\w+)`/g)).map((m) => m[1]).sort()).toEqual([...TABLES].sort());
    for (const m of Array.from(up.matchAll(/ALTER TABLE `(\w+)`/g))) expect(TABLES).toContain(m[1]);
    expect(up).not.toMatch(/DROP |TRUNCATE|DELETE FROM|UPDATE `/i);
  });
  it('scopes every table to an organization and keeps the double-booking backstop', () => {
    for (const t of TABLES) {
      const block = up.split(`CREATE TABLE \`${t}\``)[1].split(');')[0];
      expect(block).toContain('`orgId` VARCHAR(191) NOT NULL');
    }
    expect(up).toMatch(/UNIQUE INDEX `CrmAppointment_slotKey_key`/);
    expect(up).toMatch(/UNIQUE INDEX `CrmBookingAttempt_orgId_chatId_key`/);
  });
  it('rollback drops exactly those tables', () => {
    expect(Array.from(down.matchAll(/DROP TABLE IF EXISTS `(\w+)`/g)).map((m) => m[1]).sort()).toEqual([...TABLES].sort());
  });
});
