import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('68_crm_journey', () => {
  const sql = readFileSync('prisma/migrations/68_crm_journey/migration.sql', 'utf8');
  it('only adds: its own tables, and columns that may be empty', () => {
    expect((sql.match(/CREATE TABLE `(\w+)`/g) ?? []).map((x) => x.slice(14, -1))).toEqual(['CrmStageChange', 'CrmContactIdentity', 'CrmNotification', 'CrmNotificationPref', 'CrmSuggestionDecision', 'CustomAgentChatArchive']);
    for (const col of sql.match(/ADD COLUMN[^,;]*/g) ?? []) expect(col).toMatch(/ NULL$/);
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE|RENAME)\b/m);
    expect(sql).not.toMatch(/\b(DROP|MODIFY|CHANGE) COLUMN\b/);
  });
});
