/** AI and Outreach settings summaries on a REAL disposable MySQL: admin-only, scoped to the signed-in organization, no secrets or contact details. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_so_a_owner' as string }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: vi.fn(async () => ({ ok: true, userId: authed.userId })), requireUser: vi.fn() }));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { GET as aiGet } from '@/app/api/client-acquisition/settings/ai/route';
import { GET as outGet } from '@/app/api/client-acquisition/settings/outreach/route';

const U = { aOwner: 'u_so_a_owner', aAdmin: 'u_so_a_admin', aManager: 'u_so_a_manager', bOwner: 'u_so_b_owner' };
let orgA = '', orgB = '';
const req = (userId: string, org: string) => { authed.userId = userId; return new NextRequest('http://localhost/api/x', { headers: { [ORG_HEADER]: org } }); };
async function wipe() {
  await prisma.customAgent.deleteMany({ where: { userId: { startsWith: 'u_so_' } } });
  await prisma.outreachCampaign.deleteMany({ where: { userId: { startsWith: 'u_so_' } } });
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'so-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'so-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_so_' } } });
}
const mkOrg = async (slug: string, members: Array<[string, string]>) => { const o = await prisma.organization.create({ data: { name: slug, slug: `so-${slug}`, kind: 'business' } }); for (const [u, role] of members) await prisma.membership.create({ data: { orgId: o.id, userId: u, role, status: 'active' } }); return o.id; };

beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@so.test`, name: id, emailVerified: new Date() } });
  orgA = await mkOrg('a', [[U.aOwner, 'owner'], [U.aAdmin, 'admin'], [U.aManager, 'manager']]);
  orgB = await mkOrg('b', [[U.bOwner, 'owner']]);
  await prisma.customAgent.create({ data: { userId: U.aOwner, orgId: orgA, kind: 'visibility', name: 'A agent', status: 'active', publicKey: 'pk_so_a', secret: 'SECRET-A', config: { tone: 'friendly', publishMode: 'autopilot', weeklyCap: 3 } } });
  await prisma.customAgent.create({ data: { userId: U.bOwner, orgId: orgB, kind: 'assistant', name: 'B agent', status: 'active', publicKey: 'pk_so_b', config: {} } });
  await prisma.orgIntegration.create({ data: { orgId: orgA, provider: 'mailbox', secret: 'MAILBOX-SECRET', status: 'connected', connectedById: U.aOwner, meta: { host: 'smtp.example.com' } } });
});
afterAll(wipe);

describe('settings summaries', () => {
  it('are admin-only', async () => {
    for (const route of [aiGet, outGet]) {
      expect((await route(req(U.aManager, orgA))).status).toBe(403);
      expect((await route(req(U.aAdmin, orgA))).status).toBe(200);
      expect((await route(req(U.aOwner, orgA))).status).toBe(200);
    }
  });
  it('do not trust a browser-supplied organization the caller is not in', async () => {
    // The header is only a request: it is ignored for an organization the caller does not belong to, so nothing of B can come back.
    const ai = await aiGet(req(U.aOwner, orgB)); if (ai.status === 200) expect(JSON.stringify(await ai.json())).not.toContain('B agent');
    const out = await outGet(req(U.bOwner, orgA)); if (out.status === 200) expect((await out.json()).mailbox.state).toBe('not_connected');
  });
  it('AI summary shows only this organization and never secrets', async () => {
    const r = await aiGet(req(U.aOwner, orgA)); const d = await r.json();
    expect(d.agents.map((a: { name: string }) => a.name)).toEqual(['A agent']);
    expect(d.totals.autopilot).toBe(1);
    expect(JSON.stringify(d)).not.toMatch(/SECRET-A|pk_so_a/);
  });
  it('Outreach summary reports the shared mailbox without exposing it', async () => {
    const d = await (await outGet(req(U.aOwner, orgA))).json();
    expect(d.mailbox.state).toBe('connected'); expect(d.whatsapp.state).toBe('not_connected');
    expect(JSON.stringify(d)).not.toMatch(/MAILBOX-SECRET|smtp\.example/);
    expect((await (await outGet(req(U.bOwner, orgB))).json()).mailbox.state).toBe('not_connected');
  });
});
