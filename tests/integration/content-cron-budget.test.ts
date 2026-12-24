/** The publish-content cron is held to a fixed time budget and never starts writing an article. REAL disposable MySQL, fake network. */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { setWebhookDeps, type WebhookDeps } from '@/lib/content/webhooks';
import { runContentTick } from '@/lib/content/schedule';
import { enqueue } from '@/lib/content/jobs';
import { sealSecret } from '@/lib/integrations/crypto';
import { GET } from '@/app/api/cron/publish-content/route';

let orgId = '', hookId = '';
const sent: string[] = [];
const fake: WebhookDeps = { resolve: async () => ['93.184.216.34'], post: async (r) => { sent.push(r.url.href); return { status: 200 }; }, now: () => Date.now() };
const dueDelivery = (id: string) => prisma.contentWebhookDelivery.create({ data: { id, orgId, webhookId: hookId, eventKey: `test:${id}`, type: 'webhook.test', payload: { id, type: 'webhook.test' } } });
const cron = (auth?: string) => new NextRequest('http://localhost/api/cron/publish-content', { headers: auth ? { authorization: auth } : {} });

async function wipe() {
  const ids = (await prisma.organization.findMany({ where: { slug: { startsWith: 'cb-' } }, select: { id: true } })).map((o) => o.id);
  if (ids.length) await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'cb-' } } });
}
beforeAll(async () => {
  process.env.NEXTAUTH_SECRET ||= 'test-secret-cron-budget'; process.env.CRON_SECRET = 'cron-test-secret';
  await wipe(); orgId = (await prisma.organization.create({ data: { name: 'cb', slug: 'cb-a', kind: 'business' } })).id;
  hookId = (await prisma.contentWebhook.create({ data: { orgId, url: 'https://hooks.example.com/x', events: [], secret: sealSecret('whsec_x'), createdById: 'u_cb' } })).id;
});
beforeEach(async () => { setWebhookDeps(fake); sent.length = 0; await prisma.contentWebhookDelivery.deleteMany({ where: { orgId } }); await prisma.contentJob.deleteMany({ where: { orgId } }); });
afterAll(async () => { setWebhookDeps(null); delete process.env.CRON_SECRET; await wipe(); });

describe('the tick budget covers the whole tick', () => {
  it('delivers due webhooks with the default budget', async () => {
    await dueDelivery('cb_d1'); await runContentTick();
    expect(sent).toHaveLength(1); expect((await prisma.contentWebhookDelivery.findUnique({ where: { id: 'cb_d1' } }))?.status).toBe('delivered');
  });
  it('does not start a delivery that could not finish inside what is left of the budget (a delivery can take 8 seconds)', async () => {
    await dueDelivery('cb_d2'); await runContentTick(new Date(), { budgetMs: 7_000 });
    expect(sent).toHaveLength(0); expect((await prisma.contentWebhookDelivery.findUnique({ where: { id: 'cb_d2' } }))?.status).toBe('pending'); // waits for the next run, not lost
  });
  it('a 25 second budget still leaves room to start deliveries', async () => {
    await dueDelivery('cb_d3'); await runContentTick(new Date(), { budgetMs: 25_000 }); expect(sent).toHaveLength(1);
  });
});

describe('GET /api/cron/publish-content', () => {
  it('refuses a call without the cron secret', async () => { expect((await GET(cron())).status).toBe(401); expect((await GET(cron('Bearer wrong'))).status).toBe(401); });
  it('runs the tick inside the budget and answers with the tick result only', async () => {
    await dueDelivery('cb_d4'); const t0 = Date.now(); const r = await GET(cron('Bearer cron-test-secret')); const b = await r.json();
    expect(r.status).toBe(200); expect(Date.now() - t0).toBeLessThan(25_000);
    expect(b).toMatchObject({ scheduledPublished: expect.any(Number), webhooks: { delivered: 1 } }); expect(b).not.toHaveProperty('jobs'); expect(sent).toHaveLength(1);
  });
  it('leaves waiting article jobs alone: writing runs in run-agents and from "run now"', async () => {
    const { job } = await enqueue(orgId, 'discover', 'cb-job', {}); await GET(cron('Bearer cron-test-secret'));
    const after = await prisma.contentJob.findUnique({ where: { id: job.id } }); expect(after?.status).toBe('queued'); expect(after?.attempts).toBe(0);
  });
});
