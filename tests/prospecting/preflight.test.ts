import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  campaign: null as null | { id: string; userId: string; orgId: string | null; senderKind: string },
  seenWhere: null as unknown,
  existing: [] as string[], unsub: [] as string[], bounced: [] as string[], count: 0,
  mailbox: { fromAddress: 'me@x.com' } as null | { fromAddress: string },
  created: 0,
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: async () => null },
    crmContact: { findMany: async () => [] },
    outreachCampaign: { findFirst: async (a: { where: unknown }) => { m.seenWhere = a.where; return m.campaign; }, findUnique: async () => ({ orgId: null }) },
    outreachLead: {
      findMany: async (a: { where: { status?: unknown; AND?: unknown; campaignId?: string } }) => {
        const rows = a.where.campaignId ? m.existing : a.where.AND ? m.unsub : m.bounced;
        return rows.map((email) => ({ email }));
      },
      count: async () => m.count,
      createMany: async () => { m.created++; return { count: 1 }; },
    },
  },
}));
vi.mock('@/lib/campaignAuth', () => ({ requireCampaignUser: async () => ({ ok: true, userId: 'u1', scope: async () => ({ orgId: 'org1', where: { orgId: 'org1' } }) }) }));
vi.mock('@/lib/org/sender', () => ({ mailboxForCampaign: async () => m.mailbox }));

import { POST } from '@/app/api/client-acquisition/prospecting/preflight/route';

const call = (body: unknown) => POST(new NextRequest('http://x/api/client-acquisition/prospecting/preflight', { method: 'POST', body: JSON.stringify(body) }));
beforeEach(() => { Object.assign(m, { campaign: { id: 'c1', userId: 'u1', orgId: 'org1', senderKind: 'personal' }, existing: [], unsub: [], bounced: [], count: 0, mailbox: { fromAddress: 'me@x.com' }, created: 0 }); });

describe('POST /prospecting/preflight', () => {
  it('counts who can be added and who is suppressed, and writes nothing', async () => {
    m.existing = ['dup@x.com']; m.unsub = ['out@x.com']; m.bounced = ['bad@x.com'];
    const res = await call({ campaignId: 'c1', selected: 7, withoutEmail: 1, heldUnverified: 0, leads: [{ email: 'ok@x.com' }, { email: 'dup@x.com' }, { email: 'out@x.com' }, { email: 'bad@x.com' }, { email: 'not-an-email' }] });
    const j = await res.json();
    expect(j.eligible).toBe(1);
    expect(j.excluded.map((x: { key: string }) => x.key)).toEqual(['no_email', 'invalid', 'duplicate', 'opted_out', 'bounced']);
    expect(j.sender).toEqual({ kind: 'personal', address: 'me@x.com', ready: true });
    expect(m.created).toBe(0);
  });
  it("only looks inside the caller's organization and answers 404 for anyone else's campaign", async () => {
    m.campaign = null;
    const res = await call({ campaignId: 'other-org-campaign', leads: [] });
    expect(res.status).toBe(404);
    expect(m.seenWhere).toMatchObject({ id: 'other-org-campaign', orgId: 'org1' });
  });
  it('reports a missing mailbox as a blocker instead of falling back to another sender', async () => {
    m.mailbox = null; m.campaign = { id: 'c1', userId: 'u1', orgId: 'org1', senderKind: 'org' };
    const j = await (await call({ campaignId: 'c1', selected: 1, leads: [{ email: 'ok@x.com' }] })).json();
    expect(j.sender).toEqual({ kind: 'org', address: null, ready: false });
    expect(j.blockers[0]).toMatch(/organization's mailbox/);
  });
});
