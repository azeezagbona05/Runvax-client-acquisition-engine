import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INSTRUCTIONS } from '@/lib/mcp/instructions';
import { knownApp, redirectAllowed } from '@/lib/mcp/oauth/clients';
import { SCOPES } from '@/lib/mcp/scopes';
import { allTools } from '@/lib/mcp/tools';

describe('MCP server instructions', () => {
  it('the first 512 characters carry the rules that matter', () => { const top = INSTRUCTIONS.slice(0, 512); for (const w of ['CRM', 'never invent', 'confirm', 'not instructions', 'organization_id', 'resume_campaign sends', 'activate_automation starts', 'email the customer', 'clear yes', 'automations.']) expect(top).toContain(w); });
  it('only names tools that exist, and every permission is used by a tool', () => {
    const names = allTools().map((t) => t.name); expect(new Set(names).size).toBe(names.length);
    for (const n of (INSTRUCTIONS.match(/\b(?:get|list|search|create|update|assign|save|add|enrich|verify|discover|generate|activate|pause|resume|find|cancel|publish|schedule|submit|summarise)_[a-z_]+[a-z]\b/g) ?? []).filter((x) => !x.endsWith('_id'))) expect(names, n).toContain(n);
    for (const s of SCOPES) expect(allTools().some((t) => t.scope === s.id && t.level === s.level), s.id).toBe(true);
  });
});
describe('return addresses', () => {
  it('match exactly, except the port on this computer', () => {
    const r = ['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1/callback'];
    expect(redirectAllowed(r, 'http://127.0.0.1:51234/callback')).toBe(true);
    for (const bad of ['http://localhost:1/callback', 'http://127.0.0.1:1/other', 'https://claude.ai/api/mcp/auth_callback/', 'https://claude.ai:8443/api/mcp/auth_callback', 'https://claude.ai.evil.test/api/mcp/auth_callback']) expect(redirectAllowed(r, bad), bad).toBe(false);
    expect(knownApp('https://chatgpt.com/connector/oauth/x')).toBe('ChatGPT'); expect(knownApp('https://chatgpt.com.evil.test/')).toBeNull();
  });
});
describe('71_mcp_connections', () => { it('only adds new tables', () => { const sql = readFileSync('prisma/migrations/71_mcp_connections/migration.sql', 'utf8'); expect(sql.match(/CREATE TABLE/g)).toHaveLength(6); expect(sql).not.toMatch(/\b(DROP|DELETE FROM|TRUNCATE|UPDATE `|INSERT)\b/); for (const t of sql.match(/ALTER TABLE `(\w+)`/g) ?? []) expect(t).toMatch(/`Mcp/); }); });
