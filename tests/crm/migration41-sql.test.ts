import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('41_crm_conversation_notes', () => {
  const sql = readFileSync('prisma/migrations/41_crm_conversation_notes/migration.sql', 'utf8');
  it('only adds its own table', () => {
    expect(sql.match(/CREATE TABLE `(\w+)`/g)).toEqual(['CREATE TABLE `CrmConversationNote`']);
    expect(sql.match(/ALTER TABLE `(\w+)`/g)!.every((m) => m.includes('CrmConversationNote'))).toBe(true);
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE|RENAME)\b/m);
  });
});
