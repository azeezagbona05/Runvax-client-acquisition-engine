import { describe, it, expect, vi, beforeEach } from 'vitest';

const st = vi.hoisted(() => ({ row: null as any, rows: [] as any[] }));
vi.mock('@/lib/prisma', () => ({ prisma: {
  orgAuditLog: { findUnique: async () => st.row, findMany: async () => st.rows },
  organization: { findMany: async () => [{ id: 'o1', name: 'Acme' }] },
  user: { findMany: async () => [] },
} }));

import { adminLogWhere, exportOrgLogsCsv, getOrgLog, orgLogWhere } from '@/lib/adminConsole/auditLogs';

const row = (over: Record<string, unknown> = {}) => ({ id: 'e1', orgId: 'o1', at: new Date('2026-12-20T10:00:00Z'), stream: 'security', category: 'developer', action: 'content.key.revoke', description: 'Revoked a key', outcome: 'success', actorType: 'admin', actorId: null, actorLabel: 'boss@runvax.com', actorRole: null, targetType: 'content_key', targetId: 'k1', targetName: null, requestId: 'req_1', ip: null, userAgent: null, dedupeKey: null, beforeState: null, afterState: null, meta: null, ...over });
beforeEach(() => { st.row = row(); st.rows = [row()]; });

describe('audit filters', () => {
  it('ignores unknown enum values rather than passing them to the database', () => {
    expect(orgLogWhere({ actorType: 'root', stream: 'all', category: 'nope', outcome: 'maybe', from: 'yesterday' })).toEqual({});
    expect(adminLogWhere({})).toEqual({});
  });
  it('applies valid filters and makes the end date inclusive', () => {
    const w = JSON.stringify(orgLogWhere({ orgId: 'o1', actorType: 'admin', outcome: 'failure', to: '2026-12-20' }));
    expect(w).toContain('"orgId":"o1"'); expect(w).toContain('"actorType":"admin"'); expect(w).toContain('2026-12-20T23:59:59.999Z');
  });
});

describe('secrets and export', () => {
  it('redacts secret-looking values again when an event is opened', async () => {
    st.row = row({ meta: { apiKey: 'sk_live_supersecret123', password: 'hunter2', reason: 'leaked' } });
    const e = await getOrgLog('e1');
    const s = JSON.stringify(e!.meta);
    expect(s).not.toContain('supersecret123'); expect(s).not.toContain('hunter2'); expect(s).toContain('leaked');
  });
  it('neutralises spreadsheet formulas and quotes commas in the CSV', async () => {
    st.rows = [row({ description: '=HYPERLINK("http://evil","x")' }), row({ description: 'a, b' })];
    const { csv, rows, capped } = await exportOrgLogsCsv({});
    expect(rows).toBe(2); expect(capped).toBe(false);
    expect(csv).toContain(`"'=HYPERLINK`); expect(csv).toContain('"a, b"');
  });
});
