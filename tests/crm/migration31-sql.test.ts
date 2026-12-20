import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const up = readFileSync('prisma/migrations/31_crm_conversations/migration.sql', 'utf8');
const down = readFileSync('prisma/migrations/31_crm_conversations/down.sql', 'utf8');

describe('migration 31_crm_conversations is purely additive', () => {
  it('creates one table and touches nothing else', () => {
    expect(Array.from(up.matchAll(/CREATE TABLE `(\w+)`/g)).map((m) => m[1])).toEqual(['CrmConversation']);
    for (const m of Array.from(up.matchAll(/ALTER TABLE `(\w+)`/g))) expect(m[1]).toBe('CrmConversation');
    expect(up).not.toMatch(/DROP |TRUNCATE|DELETE FROM|UPDATE `/i);
  });
  it('is scoped to an organization with a cascading foreign key, and one row per chat', () => {
    expect(up).toContain('`orgId` VARCHAR(191) NOT NULL');
    expect(up).toContain('FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE');
    expect(up).toContain('UNIQUE INDEX `CrmConversation_chatId_key`');
  });
  it('rollback drops only that table', () => {
    expect(Array.from(down.matchAll(/DROP TABLE IF EXISTS `(\w+)`/g)).map((m) => m[1])).toEqual(['CrmConversation']);
  });
});
