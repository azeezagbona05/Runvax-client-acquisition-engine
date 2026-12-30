import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('70_crm_booking_page', () => {
  const sql = readFileSync('prisma/migrations/70_crm_booking_page/migration.sql', 'utf8');
  it('only adds columns that are empty or have a default, and one index on a new empty column', () => {
    const cols = sql.match(/ADD COLUMN[^,;]*/g) ?? [];
    expect(cols).toHaveLength(6);
    for (const c of cols) expect(c).toMatch(/ NULL$|DEFAULT (true|false)$/);
    expect(sql.match(/CREATE UNIQUE INDEX[^;]*/g)).toHaveLength(1);
    expect(sql).not.toMatch(/\b(DROP|DELETE|TRUNCATE|RENAME|MODIFY|CHANGE)\b/);
  });
  it('only copies an existing unsubscribe to the two new columns', () => {
    const u = sql.match(/^UPDATE[^;]*/gm) ?? [];
    expect(u).toHaveLength(1);
    expect(u[0]).toBe('UPDATE `CrmContact` SET `whatsappOptOutAt` = `emailOptOutAt`, `telegramOptOutAt` = `emailOptOutAt` WHERE `emailOptOutAt` IS NOT NULL');
  });
});
