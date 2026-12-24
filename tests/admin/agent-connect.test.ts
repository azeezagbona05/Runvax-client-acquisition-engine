import { describe, it, expect, vi, beforeEach } from 'vitest';

const st = vi.hoisted(() => ({ key: null as any, hook: null as any, dep: null as any, updates: [] as any[], audits: [] as any[], logs: [] as any[] }));
vi.mock('@/lib/prisma', () => {
  const tx = {
    contentApiKey: { findUnique: async () => st.key, update: async ({ data }: any) => { st.updates.push(['key', data]); } },
    contentWebhook: { findUnique: async () => st.hook, update: async ({ data }: any) => { st.updates.push(['hook', data]); } },
    whatsAppDeployment: { findUnique: async () => st.dep, update: async ({ data }: any) => { st.updates.push(['dep', data]); } },
    adminAuditLog: { create: async ({ data }: any) => { st.logs.push(data); } },
  };
  return { prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
vi.mock('@/lib/audit/service', () => ({ recordAudit: async (_d: unknown, e: unknown) => { st.audits.push(e); } }));
vi.mock('@/lib/whatsapp/graph', () => ({ metaConfigStatus: () => ({ ok: false, missing: [], config: null }) }));
vi.mock('@/lib/whatsapp/flag', () => ({ whatsappStudioEnabled: () => false, coexistenceEnabled: () => false }));

import { runConnectAction } from '@/lib/adminConsole/agentConnect';
const who = { adminUserId: 'a1', adminEmail: 'boss@runvax.com' };
beforeEach(() => { st.key = { id: 'k1', orgId: 'o1', label: 'Site', revokedAt: null }; st.hook = { id: 'h1', orgId: 'o1', status: 'active', url: 'https://x.test/hook?token=secret' }; st.dep = { id: 'd1', orgId: 'o1', name: 'Front desk', status: 'active', deletedAt: null }; st.updates = []; st.audits = []; st.logs = []; });

describe('runConnectAction', () => {
  it('revokes an API key, audited against the owning org with actor admin and the reason', async () => {
    expect(await runConnectAction({ ...who, action: 'revoke_api_key', id: 'k1', reason: 'Key leaked on GitHub' })).toMatchObject({ ok: true });
    expect(st.updates[0][1].revokedAt).toBeInstanceOf(Date);
    expect(st.audits[0]).toMatchObject({ orgId: 'o1', actorType: 'admin', action: 'content.key.revoke', meta: { reason: 'Key leaked on GitHub' } });
    expect(st.logs).toHaveLength(1);
  });
  it('switches off a webhook and pauses an active WhatsApp deployment, clearing its live key', async () => {
    expect(await runConnectAction({ ...who, action: 'disable_webhook', id: 'h1', reason: 'Endpoint abuse' })).toMatchObject({ ok: true });
    expect(st.updates[0][1]).toMatchObject({ status: 'disabled' });
    expect(await runConnectAction({ ...who, action: 'pause_whatsapp_deployment', id: 'd1', reason: 'Spam reports' })).toMatchObject({ ok: true });
    expect(st.updates[1][1]).toEqual({ status: 'paused', activeKey: null });
    expect(JSON.stringify(st.audits)).not.toContain('token=secret');
  });
  it('needs a reason and changes nothing otherwise; handles missing and already-done targets', async () => {
    expect(await runConnectAction({ ...who, action: 'revoke_api_key', id: 'k1', reason: 'x' })).toMatchObject({ code: 'REASON_REQUIRED' });
    st.key.revokedAt = new Date();
    expect(await runConnectAction({ ...who, action: 'revoke_api_key', id: 'k1', reason: 'already revoked' })).toMatchObject({ code: 'BAD_STATE' });
    st.hook.status = 'disabled';
    expect(await runConnectAction({ ...who, action: 'disable_webhook', id: 'h1', reason: 'already off' })).toMatchObject({ code: 'BAD_STATE' });
    st.dep.status = 'paused';
    expect(await runConnectAction({ ...who, action: 'pause_whatsapp_deployment', id: 'd1', reason: 'not active' })).toMatchObject({ code: 'BAD_STATE' });
    st.dep = null;
    expect(await runConnectAction({ ...who, action: 'pause_whatsapp_deployment', id: 'zz', reason: 'no such one' })).toMatchObject({ code: 'NOT_FOUND' });
    expect(st.updates).toHaveLength(0); expect(st.audits).toHaveLength(0);
  });
});
