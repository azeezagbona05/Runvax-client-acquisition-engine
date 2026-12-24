import { describe, it, expect, vi, beforeEach } from 'vitest';

const st = vi.hoisted(() => ({ user: null as null | { id: string; email: string | null; isSuspended: boolean }, updates: [] as unknown[], logs: [] as unknown[] }));
vi.mock('@/lib/prisma', () => {
  const tx = {
    user: { findUnique: async () => st.user, update: async ({ data }: { data: { isSuspended: boolean } }) => { st.updates.push(data); if (st.user) st.user.isSuspended = data.isSuspended; } },
    adminAuditLog: { create: async ({ data }: { data: unknown }) => { st.logs.push(data); } },
  };
  return { prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

import { setUserSuspended } from '@/lib/adminConsole/users';
import { agentTypeLabel } from '@/lib/adminConsole/agents';

const base = { adminUserId: 'admin1', adminEmail: 'boss@runvax.com' };
beforeEach(() => { process.env.ADMIN_EMAILS = 'boss@runvax.com,ops@runvax.com'; st.user = { id: 'u1', email: 'cust@x.com', isSuspended: false }; st.updates = []; st.logs = []; });

describe('setUserSuspended', () => {
  it('suspends with a reason and logs it; reactivates again', async () => {
    expect(await setUserSuspended({ ...base, userId: 'u1', suspend: true, reason: 'Fraud signals' })).toEqual({ ok: true, isSuspended: true });
    expect(st.logs[0]).toMatchObject({ actorEmail: 'boss@runvax.com', action: 'user_suspended' });
    expect(await setUserSuspended({ ...base, userId: 'u1', suspend: false, reason: 'Cleared by review' })).toEqual({ ok: true, isSuspended: false });
    expect(st.logs).toHaveLength(2);
  });
  it('needs a reason, and refuses self, platform admins, no-ops and unknown users without writing', async () => {
    expect(await setUserSuspended({ ...base, userId: 'u1', suspend: true, reason: 'no' })).toMatchObject({ code: 'REASON_REQUIRED' });
    expect(await setUserSuspended({ ...base, userId: 'admin1', suspend: true, reason: 'testing self' })).toMatchObject({ code: 'PROTECTED' });
    st.user = { id: 'u2', email: 'ops@runvax.com', isSuspended: false };
    expect(await setUserSuspended({ ...base, userId: 'u2', suspend: true, reason: 'testing admin' })).toMatchObject({ code: 'PROTECTED' });
    st.user = { id: 'u1', email: 'cust@x.com', isSuspended: true };
    expect(await setUserSuspended({ ...base, userId: 'u1', suspend: true, reason: 'already done' })).toMatchObject({ code: 'BAD_STATE' });
    st.user = null;
    expect(await setUserSuspended({ ...base, userId: 'zz', suspend: true, reason: 'ghost user' })).toMatchObject({ code: 'NOT_FOUND' });
    expect(st.updates).toHaveLength(0); expect(st.logs).toHaveLength(0);
  });
});

describe('agentTypeLabel', () => {
  it('names visibility and assistant templates as the product does', () => {
    expect(agentTypeLabel('visibility', {})).toBe('AI Visibility Agent');
    expect(agentTypeLabel('assistant', { template: 'receptionist' })).toBe('AI Receptionist');
    expect(agentTypeLabel('assistant', null)).toBe('AI Assistant');
  });
});
