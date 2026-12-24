import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = { org: { id: 'o1', name: 'Acme', status: 'active' } as { id: string; name: string; status: string } | null, audits: [] as unknown[], adminLogs: [] as unknown[], updates: [] as unknown[] };

vi.mock('@/lib/prisma', () => {
  const tx = {
    organization: {
      findUnique: async () => state.org,
      update: async ({ data }: { data: { status: string } }) => { state.updates.push(data); if (state.org) state.org.status = data.status; },
    },
    adminAuditLog: { create: async ({ data }: { data: unknown }) => { state.adminLogs.push(data); } },
  };
  return { prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
vi.mock('@/lib/audit/service', () => ({ recordAudit: async (_db: unknown, e: unknown) => { state.audits.push(e); } }));

import { setOrganizationStatus } from '@/lib/adminConsole/organizations';
import { clampWindow } from '@/lib/adminConsole/overview';

const base = { orgId: 'o1', adminUserId: 'u1', adminEmail: 'admin@x.com' };
beforeEach(() => { state.org = { id: 'o1', name: 'Acme', status: 'active' }; state.audits = []; state.adminLogs = []; state.updates = []; });

describe('setOrganizationStatus', () => {
  it('suspends an active org, writing an org audit row (actor admin) and an admin log, with the reason', async () => {
    const r = await setOrganizationStatus({ ...base, action: 'suspend', reason: 'Chargeback fraud' });
    expect(r).toEqual({ ok: true, status: 'suspended' });
    expect(state.updates).toEqual([{ status: 'suspended' }]);
    expect(state.audits[0]).toMatchObject({ orgId: 'o1', actorType: 'admin', actorId: 'u1', action: 'org.suspended_by_admin', before: { status: 'active' }, after: { status: 'suspended' }, meta: { reason: 'Chargeback fraud' } });
    expect(state.adminLogs).toHaveLength(1);
  });
  it('reactivates a suspended org', async () => {
    state.org!.status = 'suspended';
    expect(await setOrganizationStatus({ ...base, action: 'reactivate', reason: 'Resolved with owner' })).toEqual({ ok: true, status: 'active' });
    expect(state.audits[0]).toMatchObject({ action: 'org.reactivated_by_admin' });
  });
  it('requires a reason and changes nothing without one', async () => {
    const r = await setOrganizationStatus({ ...base, action: 'suspend', reason: '  ab ' });
    expect(r).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });
    expect(state.updates).toHaveLength(0); expect(state.audits).toHaveLength(0);
  });
  it('never touches a closed organization', async () => {
    state.org!.status = 'closed';
    expect(await setOrganizationStatus({ ...base, action: 'reactivate', reason: 'please reopen' })).toMatchObject({ ok: false, code: 'BAD_STATE' });
    expect(state.updates).toHaveLength(0);
  });
  it('rejects a no-op (already suspended) and an unknown org without writing', async () => {
    state.org!.status = 'suspended';
    expect(await setOrganizationStatus({ ...base, action: 'suspend', reason: 'again please' })).toMatchObject({ ok: false, code: 'BAD_STATE' });
    state.org = null;
    expect(await setOrganizationStatus({ ...base, action: 'suspend', reason: 'ghost org' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(state.audits).toHaveLength(0);
  });
});

describe('overview window', () => {
  it('only accepts 7, 30 or 90 days and defaults to 30', () => {
    expect([clampWindow('7'), clampWindow(90), clampWindow('abc'), clampWindow(1000), clampWindow(null)]).toEqual([7, 90, 30, 30, 30]);
  });
});
