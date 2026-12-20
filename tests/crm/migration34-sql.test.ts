import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const up = readFileSync('prisma/migrations/34_crm_gcal/migration.sql', 'utf8');
const down = readFileSync('prisma/migrations/34_crm_gcal/down.sql', 'utf8');

describe('migration 34_crm_gcal is purely additive', () => {
  it('only adds nullable or defaulted columns and one index, to the scheduling tables', () => {
    expect(up).not.toMatch(/CREATE TABLE|DROP |TRUNCATE|DELETE FROM|UPDATE `|MODIFY|RENAME/i);
    for (const m of Array.from(up.matchAll(/ALTER TABLE `(\w+)`/g))) expect(['CrmSchedulingSettings', 'CrmStaff', 'CrmAppointment']).toContain(m[1]);
    const cols = Array.from(up.matchAll(/ADD COLUMN `(\w+)` ([^,;]+)/g));
    expect(cols.map((c) => c[1]).sort()).toEqual(['gcalCalendarId', 'gcalCalendarId', 'gcalInvite', 'gcalSync', 'gcalSyncState', 'gcalSyncedAt']);
    for (const c of cols) expect(c[2]).toMatch(/NULL|DEFAULT/);
    expect(up.match(/CREATE INDEX/g)).toHaveLength(1);
  });
  it('rollback drops exactly those columns and that index', () => {
    expect(Array.from(down.matchAll(/DROP COLUMN `(\w+)`/g)).map((m) => m[1]).sort()).toEqual(['gcalCalendarId', 'gcalCalendarId', 'gcalInvite', 'gcalSync', 'gcalSyncState', 'gcalSyncedAt']);
    expect(down).toContain('DROP INDEX `CrmAppointment_gcalSyncState_startsAt_idx`');
    expect(down).not.toMatch(/DROP TABLE/i);
  });
});
