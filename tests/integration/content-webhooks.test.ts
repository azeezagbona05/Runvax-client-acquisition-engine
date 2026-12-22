/** Signed webhooks on a REAL disposable MySQL with a fake network: signing, events, retries, rotation, safety and isolation. */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_wh_owner' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireUser: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { setWebhookDeps, verifySignature, signatureHeader, cleanUrl, attempt, deliverDue, emitPostEvent, pruneDeliveries, MAX_ATTEMPTS, DISABLE_AFTER, type WebhookDeps } from '@/lib/content/webhooks';
import { openSecret } from '@/lib/integrations/crypto';
import { promoteDue } from '@/lib/content/schedule';
import { POST as createRoute, GET as listRoute } from '@/app/api/client-acquisition/content/webhooks/route';
import { PATCH as patchRoute, DELETE as deleteRoute } from '@/app/api/client-acquisition/content/webhooks/[id]/route';
import { POST as rotateRoute } from '@/app/api/client-acquisition/content/webhooks/[id]/rotate/route';
import { POST as testRoute } from '@/app/api/client-acquisition/content/webhooks/[id]/test/route';
import { GET as logRoute } from '@/app/api/client-acquisition/content/webhooks/[id]/deliveries/route';
import { POST as retryRoute } from '@/app/api/client-acquisition/content/webhooks/[id]/deliveries/[deliveryId]/retry/route';
import { POST as transitionRoute } from '@/app/api/client-acquisition/content/posts/[id]/transition/route';
import { PATCH as postPatch } from '@/app/api/client-acquisition/content/posts/[id]/route';

const U = { owner: 'u_wh_owner', manager: 'u_wh_manager', viewer: 'u_wh_viewer', other: 'u_wh_other' };
let orgA = '', orgB = '';
const URL1 = 'https://hooks.brightdental.com/runvax';
const as = (userId: string, org: string, body?: unknown, method = 'POST') => { authed.userId = userId; return new NextRequest('http://localhost/x', { method, headers: { [ORG_HEADER]: org, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });
const withDelivery = (id: string, deliveryId: string) => ({ params: Promise.resolve({ id, deliveryId }) });
const j = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const net = { sent: [] as Array<{ url: string; address: string; headers: Record<string, string>; body: string }>, status: 200, addresses: ['93.184.216.34'], throws: '' };
const fake: WebhookDeps = {
  resolve: async () => net.addresses,
  post: async (r) => { if (net.throws) throw new Error(net.throws); net.sent.push({ url: r.url.href, address: r.address, headers: r.headers, body: r.body }); return { status: net.status }; },
  now: () => Date.now(),
};
const mkPost = (orgId: string, slug: string, over: Record<string, unknown> = {}) => prisma.blogPost.create({ data: { orgId, slug, title: `Article ${slug} about dental care`, excerpt: 'A short and useful summary of the article.', contentHtml: `<p>${'Helpful words about caring for your teeth every day. '.repeat(30)}</p>`, status: 'approved', ...over } });
const newHook = async (org = orgA, user = U.owner, body: unknown = { url: URL1 }) => { const r = await createRoute(as(user, org, body)); expect(r.status).toBe(201); return j(r) as Promise<{ webhook: { id: string }; secret: string }>; };
const publish = (user: string, org: string, id: string, action = 'publish') => transitionRoute(as(user, org, { action }), withId(id));
const rows = (webhookId?: string) => prisma.contentWebhookDelivery.findMany({ where: webhookId ? { webhookId } : { orgId: orgA }, orderBy: { createdAt: 'asc' } });

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'wh-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'wh-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_wh_' } } });
}
beforeAll(async () => {
  process.env.NEXTAUTH_SECRET ||= 'test-secret-for-webhooks';
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@wh.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  const mk = async (slug: string, members: Array<[string, string]>) => { const o = await prisma.organization.create({ data: { name: slug, slug: `wh-${slug}`, kind: 'business' } }); for (const [u, role] of members) await prisma.membership.create({ data: { orgId: o.id, userId: u, role } }); return o.id; };
  orgA = await mk('a', [[U.owner, 'owner'], [U.manager, 'manager'], [U.viewer, 'viewer']]); orgB = await mk('b', [[U.other, 'owner']]);
});
beforeEach(async () => {
  setWebhookDeps(fake); net.sent = []; net.status = 200; net.addresses = ['93.184.216.34']; net.throws = '';
  for (const id of [orgA, orgB]) { await prisma.contentWebhook.deleteMany({ where: { orgId: id } }); await prisma.blogPost.deleteMany({ where: { orgId: id } }); }
});
afterAll(async () => { setWebhookDeps(null); await wipe(); });

describe('signing', () => {
  it('verifies a signature, rejects a changed body, a wrong secret and an old timestamp', () => {
    const t = Math.floor(Date.now() / 1000), body = '{"a":1}', h = signatureHeader(['s1'], t, body);
    expect(verifySignature(h, body, 's1')).toBe(true); expect(verifySignature(h, '{"a":2}', 's1')).toBe(false); expect(verifySignature(h, body, 's2')).toBe(false);
    expect(verifySignature(signatureHeader(['s1'], t - 3600, body), body, 's1')).toBe(false);
    expect(verifySignature(signatureHeader(['new', 'old'], t, body), body, 'old')).toBe(true); // either secret matches during a rotation
    expect(verifySignature('garbage', body, 's1')).toBe(false);
  });
  it('accepts only public https addresses', () => {
    expect('url' in cleanUrl(URL1)).toBe(true);
    for (const bad of ['http://hooks.brightdental.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://hooks.brightdental.com:8443/x', 'https://u:p@hooks.brightdental.com/x', 'https://intranet.local/x', 'not a url', '']) expect('error' in cleanUrl(bad)).toBe(true);
  });
});

describe('managing webhooks', () => {
  it('shows the secret once, stores it encrypted, and never lists it', async () => {
    const { webhook, secret } = await newHook();
    expect(secret).toMatch(/^whsec_/);
    const row = await prisma.contentWebhook.findUniqueOrThrow({ where: { id: webhook.id } });
    expect(row.secret).not.toContain(secret); expect(openSecret(row.secret)).toBe(secret);
    const list = JSON.stringify(await j(await listRoute(as(U.owner, orgA, undefined, 'GET')))); expect(list).not.toContain(secret); expect(list).not.toContain('secret');
  });
  it('limits who may change them: only admins and owners can see or change them', async () => {
    expect((await createRoute(as(U.viewer, orgA, { url: URL1 }))).status).toBe(403);
    expect((await createRoute(as(U.manager, orgA, { url: URL1 }))).status).toBe(403);
    const { webhook } = await newHook();
    expect((await listRoute(as(U.viewer, orgA, undefined, 'GET'))).status).toBe(403);
    expect((await listRoute(as(U.manager, orgA, undefined, 'GET'))).status).toBe(403);
    expect((await listRoute(as(U.owner, orgA, undefined, 'GET'))).status).toBe(200);
    expect((await patchRoute(as(U.manager, orgA, { status: 'paused' }, 'PATCH'), withId(webhook.id))).status).toBe(403);
    expect((await rotateRoute(as(U.viewer, orgA), withId(webhook.id))).status).toBe(403);
  });
  it('keeps one organization away from another', async () => {
    const { webhook } = await newHook();
    expect((await j(await listRoute(as(U.other, orgB, undefined, 'GET')))).webhooks).toHaveLength(0);
    for (const r of [await patchRoute(as(U.other, orgB, { status: 'paused' }, 'PATCH'), withId(webhook.id)), await deleteRoute(as(U.other, orgB, undefined, 'DELETE'), withId(webhook.id)), await rotateRoute(as(U.other, orgB), withId(webhook.id)), await testRoute(as(U.other, orgB), withId(webhook.id)), await logRoute(as(U.other, orgB, undefined, 'GET'), withId(webhook.id))]) expect(r.status).toBe(404);
    expect(await prisma.contentWebhook.count({ where: { id: webhook.id } })).toBe(1);
  });
  it('caps the number per organization and validates input', async () => {
    expect((await createRoute(as(U.owner, orgA, { url: 'http://x.brightdental.com' }))).status).toBe(400);
    expect((await createRoute(as(U.owner, orgA, { url: URL1, events: ['post.exploded'] }))).status).toBe(400);
    for (let i = 0; i < 5; i++) await newHook(orgA, U.owner, { url: `https://h${i}.brightdental.com/x` });
    expect((await createRoute(as(U.owner, orgA, { url: URL1 }))).status).toBe(409);
  });
});

describe('events', () => {
  it('sends a signed, thin message when an article is published, and nothing about drafts', async () => {
    const { webhook, secret } = await newHook(); const p = await mkPost(orgA, 'aftercare');
    expect((await publish(U.manager, orgA, p.id)).status).toBe(200);
    expect(net.sent).toHaveLength(1); const s = net.sent[0];
    expect(s.url).toBe(URL1); expect(s.address).toBe('93.184.216.34'); expect(s.headers['x-runvax-event']).toBe('post.published');
    expect(verifySignature(s.headers['x-runvax-signature'], s.body, secret)).toBe(true);
    const body = JSON.parse(s.body); expect(body.type).toBe('post.published'); expect(body.data.post).toMatchObject({ slug: 'aftercare', status: 'published', apiPath: '/api/v1/content/posts/aftercare' });
    expect(s.body).not.toContain('Helpful words'); expect(body.id).toBe(s.headers['x-runvax-event-id']);
    const [d] = await rows(webhook.id); expect(d).toMatchObject({ status: 'delivered', attempts: 1, responseStatus: 200 });
  });
  it('sends updates to a published article, unpublish, and only the events asked for', async () => {
    await newHook(orgA, U.owner, { url: URL1, events: ['post.unpublished'] }); const p = await mkPost(orgA, 'only-unpub');
    await publish(U.manager, orgA, p.id); expect(net.sent).toHaveLength(0);
    await postPatch(as(U.manager, orgA, { title: 'A new and better title for it' }, 'PATCH'), withId(p.id)); expect(net.sent).toHaveLength(0);
    await publish(U.manager, orgA, p.id, 'unpublish'); expect(net.sent.map((s) => s.headers['x-runvax-event'])).toEqual(['post.unpublished']);
  });
  it('sends post.updated for an edit to a published article but not for a draft', async () => {
    await newHook(); const draft = await mkPost(orgA, 'draft-one', { status: 'draft' }); const pub = await mkPost(orgA, 'live-one', { status: 'published', publishedAt: new Date() });
    await postPatch(as(U.manager, orgA, { excerpt: 'A fresh summary of this draft article.' }, 'PATCH'), withId(draft.id)); expect(net.sent).toHaveLength(0);
    await postPatch(as(U.manager, orgA, { excerpt: 'A fresh summary of the live article.' }, 'PATCH'), withId(pub.id));
    expect(net.sent.map((s) => s.headers['x-runvax-event'])).toEqual(['post.updated']);
  });
  it('queues one message per occurrence however many places report it', async () => {
    const { webhook } = await newHook(); const p = await mkPost(orgA, 'once', { status: 'published', publishedAt: new Date() });
    expect(await emitPostEvent(orgA, p.id, 'post.published')).toBe(1); expect(await emitPostEvent(orgA, p.id, 'post.published')).toBe(0);
    expect(await rows(webhook.id)).toHaveLength(1);
  });
  it('sends for scheduled publishing too', async () => {
    await newHook(); await mkPost(orgA, 'later', { status: 'scheduled', scheduledFor: new Date(Date.now() - 1000) });
    expect((await promoteDue({ orgId: orgA })).published).toBe(1);
    expect(await prisma.contentWebhookDelivery.count({ where: { orgId: orgA, type: 'post.published' } })).toBe(1);
    expect((await deliverDue({ orgId: orgA })).delivered).toBe(1);
  });
  it('does not send for paused webhooks, and publishing still works when the endpoint is down', async () => {
    const { webhook } = await newHook(); await patchRoute(as(U.owner, orgA, { status: 'paused' }, 'PATCH'), withId(webhook.id));
    const p = await mkPost(orgA, 'paused'); expect((await publish(U.owner, orgA, p.id)).status).toBe(200); expect(await rows()).toHaveLength(0);
    await patchRoute(as(U.owner, orgA, { status: 'active' }, 'PATCH'), withId(webhook.id)); net.throws = 'connect ECONNREFUSED';
    const q = await mkPost(orgA, 'down'); expect((await publish(U.owner, orgA, q.id)).status).toBe(200);
    expect((await prisma.blogPost.findUniqueOrThrow({ where: { id: q.id } })).status).toBe('published');
  });
});

describe('retries', () => {
  it('retries with a growing delay, gives up after the limit, and a person can send it again with the same id', async () => {
    const { webhook } = await newHook(); net.status = 500; const p = await mkPost(orgA, 'flaky'); await publish(U.owner, orgA, p.id);
    let [d] = await rows(webhook.id); expect(d).toMatchObject({ status: 'pending', attempts: 1, responseStatus: 500 }); expect(d.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(await attempt(d.id)).toBe('skipped'); // not due yet
    let last = d.nextAttemptAt.getTime();
    for (let i = 2; i <= MAX_ATTEMPTS; i++) {
      await prisma.contentWebhookDelivery.update({ where: { id: d.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
      expect(await deliverDue({ orgId: orgA })).toMatchObject(i === MAX_ATTEMPTS ? { dead: 1 } : { retry: 1 });
      [d] = await rows(webhook.id); if (i < MAX_ATTEMPTS) { expect(d.attempts).toBe(i); expect(d.nextAttemptAt.getTime() - Date.now()).toBeGreaterThan(last - Date.now() - 1000); last = d.nextAttemptAt.getTime(); }
    }
    expect(d).toMatchObject({ status: 'dead', attempts: MAX_ATTEMPTS }); const eventId = d.id; net.sent = []; net.status = 200;
    expect((await retryRoute(as(U.owner, orgA), withDelivery(webhook.id, d.id))).status).toBe(200);
    expect(net.sent).toHaveLength(1); expect(net.sent[0].headers['x-runvax-event-id']).toBe(eventId); expect((await rows(webhook.id))[0].status).toBe('delivered');
    expect((await retryRoute(as(U.owner, orgA), withDelivery(webhook.id, d.id))).status).toBe(409); // delivered messages are not re-sent
  });
  it('does not follow redirects, and treats them as a failure', async () => {
    const { webhook } = await newHook(); net.status = 302; await publish(U.owner, orgA, (await mkPost(orgA, 'redir')).id);
    const [d] = await rows(webhook.id); expect(d.status).toBe('pending'); expect(d.error).toMatch(/redirect/i); expect(net.sent).toHaveLength(1);
  });
  it('switches a webhook off when the endpoint says it is gone, or after too many failures in a row, and a person can switch it back on', async () => {
    const { webhook } = await newHook(); net.status = 410; await publish(U.owner, orgA, (await mkPost(orgA, 'gone')).id);
    let w = await prisma.contentWebhook.findUniqueOrThrow({ where: { id: webhook.id } }); expect(w.status).toBe('disabled'); expect(w.disabledReason).toMatch(/410/);
    expect((await rows(webhook.id))[0].status).toBe('dead');
    await patchRoute(as(U.owner, orgA, { status: 'active' }, 'PATCH'), withId(webhook.id)); net.status = 500;
    await prisma.contentWebhook.update({ where: { id: webhook.id }, data: { failureStreak: DISABLE_AFTER - 1 } });
    await publish(U.owner, orgA, (await mkPost(orgA, 'streak')).id);
    w = await prisma.contentWebhook.findUniqueOrThrow({ where: { id: webhook.id } }); expect(w.status).toBe('disabled'); expect(w.disabledReason).toMatch(/failed attempts/);
  });
  it('a success resets the failure streak', async () => {
    const { webhook } = await newHook(); await prisma.contentWebhook.update({ where: { id: webhook.id }, data: { failureStreak: 7 } });
    await publish(U.owner, orgA, (await mkPost(orgA, 'ok')).id); expect((await prisma.contentWebhook.findUniqueOrThrow({ where: { id: webhook.id } })).failureStreak).toBe(0);
  });
  it('two runners never send the same message twice', async () => {
    const { webhook } = await newHook(); const p = await mkPost(orgA, 'race', { status: 'published', publishedAt: new Date() }); await emitPostEvent(orgA, p.id, 'post.published');
    const [d] = await rows(webhook.id); const out = await Promise.all([attempt(d.id), attempt(d.id), attempt(d.id)]);
    expect(out.filter((o) => o === 'delivered')).toHaveLength(1); expect(net.sent).toHaveLength(1);
  });
});

describe('safety', () => {
  it('refuses to send to a private address, even if the name resolves to one', async () => {
    const { webhook } = await newHook(); net.addresses = ['10.0.0.5']; await publish(U.owner, orgA, (await mkPost(orgA, 'ssrf')).id);
    expect(net.sent).toHaveLength(0); const [d] = await rows(webhook.id); expect(d.status).toBe('pending'); expect(d.error).toBeTruthy();
    net.addresses = ['93.184.216.34', '169.254.169.254']; await prisma.contentWebhookDelivery.update({ where: { id: d.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await deliverDue({ orgId: orgA }); expect(net.sent).toHaveLength(0); // one private answer is enough to refuse
  });
  it('re-checks the stored address at send time', async () => {
    const { webhook } = await newHook(); await prisma.contentWebhook.update({ where: { id: webhook.id }, data: { url: 'http://hooks.brightdental.com/x' } });
    await publish(U.owner, orgA, (await mkPost(orgA, 'http')).id); expect(net.sent).toHaveLength(0);
  });
});

describe('rotation, test message and log', () => {
  it('signs with both secrets for a day after a rotation, then only the new one', async () => {
    const { webhook, secret: oldSecret } = await newHook(); const r = await j(await rotateRoute(as(U.owner, orgA), withId(webhook.id))); expect(r.secret).not.toBe(oldSecret);
    await publish(U.owner, orgA, (await mkPost(orgA, 'rot1')).id);
    let s = net.sent[0]; expect(verifySignature(s.headers['x-runvax-signature'], s.body, r.secret)).toBe(true); expect(verifySignature(s.headers['x-runvax-signature'], s.body, oldSecret)).toBe(true);
    await prisma.contentWebhook.update({ where: { id: webhook.id }, data: { prevSecretUntil: new Date(Date.now() - 1000) } }); net.sent = [];
    await publish(U.owner, orgA, (await mkPost(orgA, 'rot2')).id);
    s = net.sent[0]; expect(verifySignature(s.headers['x-runvax-signature'], s.body, r.secret)).toBe(true); expect(verifySignature(s.headers['x-runvax-signature'], s.body, oldSecret)).toBe(false);
  });
  it('sends a test message at once and records how the endpoint answered', async () => {
    const { webhook, secret } = await newHook(); const ok = await j(await testRoute(as(U.owner, orgA), withId(webhook.id)));
    expect(ok.delivery).toMatchObject({ type: 'webhook.test', status: 'delivered', responseStatus: 200 }); expect(verifySignature(net.sent[0].headers['x-runvax-signature'], net.sent[0].body, secret)).toBe(true);
    net.status = 401; const bad = await j(await testRoute(as(U.owner, orgA), withId(webhook.id))); expect(bad.delivery.error).toMatch(/401/);
  });
  it('lists the log without payloads or secrets, newest first, and prunes old entries', async () => {
    const { webhook } = await newHook(); for (const s of ['l1', 'l2']) await publish(U.owner, orgA, (await mkPost(orgA, s)).id);
    expect((await logRoute(as(U.viewer, orgA, undefined, 'GET'), withId(webhook.id))).status).toBe(403);
    const log = await j(await logRoute(as(U.owner, orgA, undefined, 'GET'), withId(webhook.id))); expect(log.deliveries).toHaveLength(2); expect(JSON.stringify(log)).not.toMatch(/payload|secret|whsec/);
    await prisma.contentWebhookDelivery.updateMany({ where: { webhookId: webhook.id }, data: { createdAt: new Date(Date.now() - 31 * 86_400_000) } });
    expect(await pruneDeliveries()).toBe(2);
  });
});
