import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('42_crm_task_details', () => {
  it('only adds columns to the task table', () => {
    const sql = readFileSync('prisma/migrations/42_crm_task_details/migration.sql', 'utf8');
    const statements = sql.split(';').map((x) => x.replace(/--.*$/gm, '').trim()).filter(Boolean);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatch(/^ALTER TABLE `CrmContactTask` ADD COLUMN/);
    expect(statements[0]).not.toMatch(/\b(DROP|MODIFY|CHANGE|RENAME)\b/);
  });
});
