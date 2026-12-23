import { recordAuditSafe } from '@/lib/audit/service';
import crypto from 'node:crypto';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { Prisma, type ContentWebhook, type ContentWebhookDelivery } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { sealSecret, openSecret } from '@/lib/integrations/crypto';
import { choosePublicAddress } from '@/lib/acquisition/web/ssrf';
import { assertFetchableUrl } from '@/lib/acquisition/web/url';
import { pinnedLookup } from '@/lib/knowledge/discovery/http';


/**
 * Signed webhooks: RUNVAX tells a customer's server when a published article changes, so their site can refresh. The message is
 * deliberately thin (ids, slug, title, times): the customer fetches the article itself with its API key, so a webhook can never leak a draft.
 *
 * Delivery rules:
 *  - HTTPS only, public hosts only. The name is resolved at send time and the connection is pinned to the checked address (no DNS rebinding).
 *  - Redirects are NOT followed. Only the status code of the answer is kept, never its body.
 *  - Signature header: `t=<unix seconds>,v1=<hex>`; hex = HMAC-SHA256(secret, `${t}.${body}`). During the day after a rotation the old secret
 *    also signs (a second v1), so the customer can switch without losing events.
 *  - The delivery row id is the event id (`X-RUNVAX-Event-Id`) and never changes across retries, so the customer can ignore repeats.
 *  - Failures retry with growing delays, then become "dead" and can be retried by hand. Twenty failed attempts in a row switch the webhook off.
 */
export const EVENTS = ['post.published', 'post.updated', 'post.unpublished'] as const;
export type WebhookEvent = (typeof EVENTS)[number];
export const MAX_WEBHOOKS = 5;
export const MAX_ATTEMPTS = 6;
export const BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000]; // after attempt 1..5
export const DISABLE_AFTER = 20;
export const SIGNATURE_TOLERANCE_S = 300;
export const ROTATION_GRACE_MS = 24 * 3_600_000;
const TIMEOUT_MS = 8000, LEASE_MS = 60_000;

export interface WebhookDeps {
  resolve: (host: string) => Promise<string[]>;
  post: (r: { url: URL; address: string; headers: Record<string, string>; body: string; timeoutMs: number }) => Promise<{ status: number }>;
  now: () => number;
}
const livePost: WebhookDeps['post'] = (r) => new Promise((resolve, reject) => {
  const req = https.request({ host: r.url.hostname, port: 443, path: `${r.url.pathname}${r.url.search}`, method: 'POST', servername: r.url.hostname, lookup: pinnedLookup(r.address) as never,
    headers: { ...r.headers, 'content-length': String(Buffer.byteLength(r.body)) } }, (res) => { res.resume(); let done = false; const fin = () => { if (!done) { done = true; resolve({ status: res.statusCode ?? 0 }); } }; res.on('end', fin); res.on('close', fin); });
  const hard = setTimeout(() => req.destroy(new Error('The endpoint did not answer in time.')), r.timeoutMs);
  req.on('error', (e) => { clearTimeout(hard); reject(e); }); req.on('close', () => clearTimeout(hard));
  req.end(r.body);
});
export const LIVE_WEBHOOK_DEPS: WebhookDeps = {
  resolve: async (h) => (net.isIP(h) ? [h] : (await dns.promises.lookup(h, { all: true, verbatim: true })).map((a) => a.address)),
  post: livePost, now: () => Date.now(),
};
let deps: WebhookDeps = LIVE_WEBHOOK_DEPS;
/** Tests replace the network; production never calls this. */
export const setWebhookDeps = (d: WebhookDeps | null) => { deps = d ?? LIVE_WEBHOOK_DEPS; };

// ── signing ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const newSecret = () => `whsec_${crypto.randomBytes(32).toString('base64url')}`;
export const sign = (secret: string, t: number, body: string) => crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
export const signatureHeader = (secrets: string[], t: number, body: string) => `t=${t},${secrets.map((s) => `v1=${sign(s, t, body)}`).join(',')}`;
/** What a receiving server runs. Exported so the docs, and the tests, show the exact algorithm. */
export function verifySignature(header: string, body: string, secret: string, nowS = Math.floor(Date.now() / 1000)): boolean {
  const parts = header.split(',').map((p) => p.trim().split('=')); const t = Number(parts.find((p) => p[0] === 't')?.[1]);
  if (!Number.isFinite(t) || Math.abs(nowS - t) > SIGNATURE_TOLERANCE_S) return false;
  const want = Buffer.from(sign(secret, t, body), 'hex');
  return parts.filter((p) => p[0] === 'v1').some((p) => { const got = Buffer.from(p[1] ?? '', 'hex'); return got.length === want.length && crypto.timingSafeEqual(got, want); });
}

// ── managing webhooks ───────────────────────────────────────────────────────────────────────────────────────────
export function cleanUrl(raw: unknown): { url: string } | { error: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { error: 'Enter the address that should receive the messages.' };
  let u: URL; try { u = new URL(raw.trim()); } catch { return { error: 'That is not a valid address.' }; }
  if (u.protocol !== 'https:') return { error: 'The address must start with https://.' };
  try { assertFetchableUrl(u); } catch (e) { return { error: e instanceof Error ? e.message.replace(/clinic sites/, 'allowed') : 'That address cannot be used.' }; }
  u.hash = ''; if (u.href.length > 480) return { error: 'The address is too long.' };
  return { url: u.href };
}
export function cleanEvents(raw: unknown): WebhookEvent[] | { error: string } {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return { error: 'Events must be a list.' };
  const out = Array.from(new Set(raw)).filter((e): e is WebhookEvent => (EVENTS as readonly string[]).includes(String(e)));
  return out.length === new Set(raw).size ? out : { error: `Unknown event. Choose from: ${EVENTS.join(', ')}.` };
}
export const presentWebhook = (w: ContentWebhook) => ({ id: w.id, url: w.url, events: (w.events as string[]) ?? [], status: w.status, disabledReason: w.disabledReason, failureStreak: w.failureStreak, lastDeliveryAt: w.lastDeliveryAt, lastStatus: w.lastStatus, rotating: !!w.prevSecretUntil && w.prevSecretUntil.getTime() > Date.now(), createdAt: w.createdAt });
export const presentDelivery = (d: ContentWebhookDelivery) => ({ id: d.id, type: d.type, postId: d.postId, status: d.status, attempts: d.attempts, nextAttemptAt: d.status === 'pending' ? d.nextAttemptAt : null, lastAttemptAt: d.lastAttemptAt, responseStatus: d.responseStatus, error: d.error, durationMs: d.durationMs, createdAt: d.createdAt, deliveredAt: d.deliveredAt });

export async function createWebhook(orgId: string, actorId: string, input: { url: unknown; events?: unknown }): Promise<{ webhook: ContentWebhook; secret: string } | { error: string; status: number }> {
  const u = cleanUrl(input.url); if ('error' in u) return { error: u.error, status: 400 };
  const ev = cleanEvents(input.events); if (!Array.isArray(ev)) return { error: ev.error, status: 400 };
  if ((await prisma.contentWebhook.count({ where: { orgId } })) >= MAX_WEBHOOKS) return { error: `You can have up to ${MAX_WEBHOOKS} webhooks. Remove one first.`, status: 409 };
  const secret = newSecret();
  const webhook = await prisma.contentWebhook.create({ data: { orgId, url: u.url, events: ev, secret: sealSecret(secret), createdById: actorId } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.webhook.create', targetType: 'content_webhook', targetId: webhook.id });
  return { webhook, secret };
}
export async function updateWebhook(orgId: string, id: string, actorId: string, input: { url?: unknown; events?: unknown; status?: unknown }): Promise<{ webhook: ContentWebhook } | { error: string; status: number }> {
  const cur = await prisma.contentWebhook.findFirst({ where: { id, orgId } }); if (!cur) return { error: 'Webhook not found.', status: 404 };
  const data: Prisma.ContentWebhookUpdateInput = {};
  if (input.url !== undefined) { const u = cleanUrl(input.url); if ('error' in u) return { error: u.error, status: 400 }; data.url = u.url; }
  if (input.events !== undefined) { const ev = cleanEvents(input.events); if (!Array.isArray(ev)) return { error: ev.error, status: 400 }; data.events = ev; }
  if (input.status !== undefined) {
    if (input.status !== 'active' && input.status !== 'paused') return { error: 'Status must be active or paused.', status: 400 };
    data.status = input.status; if (input.status === 'active') { data.failureStreak = 0; data.disabledReason = null; }
  }
  const webhook = await prisma.contentWebhook.update({ where: { id }, data });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.webhook.update', targetType: 'content_webhook', targetId: id, meta: { fields: Object.keys(data) } });
  return { webhook };
}
export async function deleteWebhook(orgId: string, id: string, actorId: string): Promise<boolean> {
  const r = await prisma.contentWebhook.deleteMany({ where: { id, orgId } });
  if (r.count) await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.webhook.delete', targetType: 'content_webhook', targetId: id });
  return r.count > 0;
}
/** A new secret. The old one keeps signing for a day, so the customer can switch over without missing an event. */
export async function rotateSecret(orgId: string, id: string, actorId: string): Promise<{ secret: string } | null> {
  const cur = await prisma.contentWebhook.findFirst({ where: { id, orgId } }); if (!cur) return null;
  const secret = newSecret();
  await prisma.contentWebhook.update({ where: { id }, data: { secret: sealSecret(secret), prevSecret: cur.secret, prevSecretUntil: new Date(Date.now() + ROTATION_GRACE_MS) } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.webhook.rotate', targetType: 'content_webhook', targetId: id });
  return { secret };
}

// ── emitting events ─────────────────────────────────────────────────────────────────────────────────────────────
const payloadFor = (id: string, type: string, orgId: string, post: { id: string; slug: string; title: string; status: string; publishedAt: Date | null; updatedAt: Date } | null, extra: Prisma.InputJsonObject = {}): Prisma.InputJsonObject => ({
  id, type, createdAt: new Date().toISOString(), organizationId: orgId,
  data: post ? { post: { id: post.id, slug: post.slug, title: post.title, status: post.status, publishedAt: post.publishedAt?.toISOString() ?? null, updatedAt: post.updatedAt.toISOString(), apiPath: `/api/v1/content/posts/${post.slug}` } } : extra,
});

/**
 * Queues one message per interested webhook. Never throws and never blocks publishing: a failure here is logged and the article still publishes.
 * The same occurrence is queued once per webhook (unique eventKey), however many places report it.
 */
export async function emitPostEvent(orgId: string, postId: string, type: WebhookEvent): Promise<number> {
  try {
    const hooks = await prisma.contentWebhook.findMany({ where: { orgId, status: 'active' }, take: MAX_WEBHOOKS }); if (!hooks.length) return 0;
    const post = await prisma.blogPost.findFirst({ where: { id: postId, orgId }, select: { id: true, slug: true, title: true, status: true, publishedAt: true, updatedAt: true } }); if (!post) return 0;
    const stamp = type === 'post.published' ? post.publishedAt?.getTime() ?? Date.now() : type === 'post.updated' ? post.updatedAt.getTime() : Date.now();
    const eventKey = `${type}:${post.id}:${stamp}`; let n = 0;
    for (const h of hooks) {
      const wanted = (h.events as string[]) ?? []; if (wanted.length && !wanted.includes(type)) continue;
      const id = `evt_${crypto.randomBytes(12).toString('hex')}`;
      try { await prisma.contentWebhookDelivery.create({ data: { id, orgId, webhookId: h.id, eventKey, type, postId: post.id, payload: payloadFor(id, type, orgId, post) } }); n++; } catch (e) { if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; }
    }
    return n;
  } catch (e) { console.error('[content] webhook emit failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return 0; }
}

// ── delivering ──────────────────────────────────────────────────────────────────────────────────────────────────
const errText = (e: unknown) => (e instanceof Error ? e.message : 'failed').replace(/\s+/g, ' ').slice(0, 280);

/** A webhook delivered or gave up. One event per webhook per hour per result (not one per message), so the feed shows the app is being reached without drowning in traffic. */
async function hookEvent(hook: { id: string; orgId: string; url: string }, action: 'webhook.delivered' | 'webhook.failed', outcome: 'success' | 'failure', description: string, meta: Record<string, unknown> = {}) {
  const host = (() => { try { return new URL(hook.url).hostname; } catch { return 'endpoint'; } })();
  await recordAuditSafe(prisma, { orgId: hook.orgId, actorType: 'system', action, outcome, description, targetType: 'content_webhook', targetId: hook.id, targetName: host, meta, dedupeKey: `hook:${hook.id}:${action}:${new Date().toISOString().slice(0, 13)}` });
}

/** Sends one message now. Returns whether it was delivered. Claims the row first, so two runners never send the same message at once. */
export async function attempt(deliveryId: string, o: { force?: boolean } = {}): Promise<'delivered' | 'retry' | 'dead' | 'skipped'> {
  const now = new Date(deps.now());
  const got = await prisma.contentWebhookDelivery.updateMany({ where: { id: deliveryId, status: 'pending', ...(o.force ? {} : { nextAttemptAt: { lte: now } }), OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] }, data: { lockedUntil: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } } });
  if (!got.count) return 'skipped';
  const d = await prisma.contentWebhookDelivery.findUniqueOrThrow({ where: { id: deliveryId } });
  const hook = await prisma.contentWebhook.findUnique({ where: { id: d.webhookId } });
  const end = async (data: Prisma.ContentWebhookDeliveryUpdateInput) => { await prisma.contentWebhookDelivery.update({ where: { id: d.id }, data: { lockedUntil: null, lastAttemptAt: now, ...data } }); };
  if (!hook || hook.status !== 'active') { await end({ status: 'dead', error: 'The webhook was switched off before this was sent. You can retry it once it is on again.' }); return 'dead'; }

  let status = 0, error: string | null = null; const started = deps.now();
  try {
    const url = new URL(hook.url); if (url.protocol !== 'https:') throw new Error('The address must use https.'); assertFetchableUrl(url);
    const address = choosePublicAddress(await deps.resolve(url.hostname));
    const body = JSON.stringify(d.payload); const t = Math.floor(deps.now() / 1000);
    const secrets = [openSecret(hook.secret), hook.prevSecret && hook.prevSecretUntil && hook.prevSecretUntil.getTime() > deps.now() ? openSecret(hook.prevSecret) : null].filter((s): s is string => !!s);
    if (!secrets.length) throw new Error('The signing secret could not be read. Rotate the secret.');
    const r = await deps.post({ url, address, body, timeoutMs: TIMEOUT_MS, headers: {
      'content-type': 'application/json', 'user-agent': 'RUNVAX-Webhooks/1.0', 'x-runvax-event': d.type, 'x-runvax-event-id': d.id, 'x-runvax-delivery-attempt': String(d.attempts),
      'x-runvax-signature': signatureHeader(secrets, t, body) } });
    status = r.status;
    if (status < 200 || status >= 300) error = status >= 300 && status < 400 ? `Your endpoint redirected (${status}). Redirects are not followed; use the final address.` : `Your endpoint answered ${status}.`;
  } catch (e) { error = errText(e); }
  const ms = Math.max(0, deps.now() - started);

  if (!error) {
    await end({ status: 'delivered', responseStatus: status, error: null, durationMs: ms, deliveredAt: new Date(deps.now()) });
    await prisma.contentWebhook.update({ where: { id: hook.id }, data: { failureStreak: 0, lastDeliveryAt: new Date(deps.now()), lastStatus: status } });
    await hookEvent(hook, 'webhook.delivered', 'success', `Webhook delivered (${status})`);
    return 'delivered';
  }
  const gone = status === 410, dead = gone || d.attempts >= MAX_ATTEMPTS;
  await end(dead ? { status: 'dead', responseStatus: status || null, error, durationMs: ms } : { status: 'pending', responseStatus: status || null, error, durationMs: ms, nextAttemptAt: new Date(deps.now() + (BACKOFF_MS[d.attempts - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1])) });
  const streak = hook.failureStreak + 1;
  await prisma.contentWebhook.update({ where: { id: hook.id }, data: { failureStreak: streak, lastDeliveryAt: new Date(deps.now()), lastStatus: status || null, ...(gone || streak >= DISABLE_AFTER ? { status: 'disabled', disabledReason: gone ? 'Your endpoint answered 410 Gone.' : `Switched off after ${DISABLE_AFTER} failed attempts in a row.` } : {}) } });
  if (gone || streak >= DISABLE_AFTER) await auditOrg(prisma, { orgId: hook.orgId, actorType: 'system', action: 'content.webhook.disabled', targetType: 'content_webhook', targetId: hook.id });
  if (dead) await hookEvent(hook, 'webhook.failed', 'failure', 'Webhook delivery failed after retries', { status: status || null });
  return dead ? 'dead' : 'retry';
}

/** Sends what is due, within a time budget. Called after a publish (for that organization), and from the cron ticks. */
export async function deliverDue(o: { orgId?: string; budgetMs?: number; limit?: number } = {}): Promise<{ delivered: number; retry: number; dead: number }> {
  const out = { delivered: 0, retry: 0, dead: 0 }; const start = Date.now(), budget = o.budgetMs ?? 25_000;
  const due = await prisma.contentWebhookDelivery.findMany({ where: { status: 'pending', nextAttemptAt: { lte: new Date(deps.now()) }, ...(o.orgId ? { orgId: o.orgId } : {}) }, orderBy: { nextAttemptAt: 'asc' }, take: o.limit ?? 50, select: { id: true } });
  for (const d of due) {
    if (Date.now() - start + TIMEOUT_MS > budget) break;
    const r = await attempt(d.id); if (r !== 'skipped') out[r === 'delivered' ? 'delivered' : r]++;
  }
  return out;
}

/** A person re-sends a message that gave up. It keeps its event id. */
export async function retryDelivery(orgId: string, webhookId: string, deliveryId: string, actorId: string): Promise<'ok' | 'not_found' | 'not_dead' | 'webhook_off'> {
  const d = await prisma.contentWebhookDelivery.findFirst({ where: { id: deliveryId, webhookId, orgId }, include: { webhook: { select: { status: true } } } });
  if (!d) return 'not_found'; if (d.status !== 'dead') return 'not_dead'; if (d.webhook.status !== 'active') return 'webhook_off';
  const r = await prisma.contentWebhookDelivery.updateMany({ where: { id: d.id, status: 'dead' }, data: { status: 'pending', attempts: 0, nextAttemptAt: new Date(), lockedUntil: null, error: null } });
  if (!r.count) return 'not_dead';
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.webhook.retry', targetType: 'content_webhook', targetId: webhookId, meta: { deliveryId } });
  await attempt(d.id, { force: true }); return 'ok';
}

/** A test message so a person can check their endpoint and signature check before anything real is sent. Sent at once; shown in the log. */
export async function sendTest(orgId: string, webhookId: string, actorId: string): Promise<ContentWebhookDelivery | null> {
  const hook = await prisma.contentWebhook.findFirst({ where: { id: webhookId, orgId } }); if (!hook) return null;
  const id = `evt_${crypto.randomBytes(12).toString('hex')}`;
  const d = await prisma.contentWebhookDelivery.create({ data: { id, orgId, webhookId, eventKey: `test:${id}`, type: 'webhook.test', payload: payloadFor(id, 'webhook.test', orgId, null, { message: 'This is a test message from RUNVAX.' }) } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.webhook.test', targetType: 'content_webhook', targetId: webhookId });
  await attempt(id, { force: true });
  return prisma.contentWebhookDelivery.findUnique({ where: { id } });
}

/** Housekeeping: delivery logs are kept for 30 days. */
export async function pruneDeliveries(now = new Date()): Promise<number> {
  return (await prisma.contentWebhookDelivery.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 30 * 86_400_000) }, status: { in: ['delivered', 'dead'] } } })).count;
}

/** Right after something is published: send that organization's due messages in parallel (one per webhook, at most 8 seconds). Never throws. */
export async function flush(orgId: string): Promise<void> {
  try {
    const due = await prisma.contentWebhookDelivery.findMany({ where: { orgId, status: 'pending', nextAttemptAt: { lte: new Date(deps.now()) } }, orderBy: { createdAt: 'asc' }, take: 10, select: { id: true } });
    await Promise.allSettled(due.map((d) => attempt(d.id)));
  } catch (e) { console.error('[content] webhook flush failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); }
}
