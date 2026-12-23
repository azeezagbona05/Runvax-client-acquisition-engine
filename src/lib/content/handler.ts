import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';
import { recordAuditSafe } from '@/lib/audit/service';
import { promoteDue } from './schedule';
import { authenticateKey, keyFromHeaders, type AuthedKey } from './keys';

export const RATE_PER_MINUTE = 120;
const BASE: Record<string, string> = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=60', Vary: 'Authorization, X-API-Key' };

export const apiError = (status: number, code: string, message: string, extra: Record<string, string> = {}) =>
  NextResponse.json({ error: { code, message } }, { status, headers: { ...BASE, 'Cache-Control': 'no-store', ...extra } });

export type Ctx = AuthedKey & { req: NextRequest };
type Result = { body: unknown } | NextResponse;

/**
 * Wraps one public content endpoint. In order: key from the headers -> organization from the key (every request, so a revoked key
 * stops at once) -> per-key rate limit counted in the database (holds across serverless instances) -> the handler -> request log.
 * The responses are `private` and vary on the key, so no shared cache can serve one organization's articles to another.
 * No CORS headers on purpose: the key belongs on a server, and a browser page on another site must not be able to use it.
 */
export async function contentEndpoint(req: NextRequest, run: (c: Ctx) => Promise<Result>, scope = 'content:read'): Promise<NextResponse> {
  const t0 = Date.now();
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  // Wrong keys cost the caller, not us: a small in-memory brake on repeated failures from one address (best effort).
  const key = keyFromHeaders(req.headers);
  const auth = await authenticateKey(key);
  if (!auth) {
    const blocked = !rateLimit(`content-fail:${ip}`, { maxRequests: 60, windowMs: 60_000 }).ok;
    return blocked ? apiError(429, 'rate_limited', 'Too many failed requests.', { 'Retry-After': '60' })
      : apiError(401, 'invalid_api_key', key ? 'This API key is not valid or has been revoked.' : 'Send your API key as "Authorization: Bearer <key>".', { 'WWW-Authenticate': 'Bearer' });
  }
  // One activity event per key per hour (not one per request), so the feed shows that an app is using RUNVAX without drowning in traffic.
  const note = (status: number) => { const hour = new Date().toISOString().slice(0, 13); void recordAuditSafe(prisma, { orgId: auth.orgId, actorType: 'api', actorId: auth.keyId, actorLabel: auth.prefix, action: 'api.key.used', outcome: status < 400 ? 'success' : 'failure', targetType: 'api_key', targetId: auth.keyId, description: status === 403 ? 'API key tried something it has no permission for' : 'Content retrieved through the API', meta: { path: new URL(req.url).pathname.slice(0, 120), status }, dedupeKey: `apikey:${auth.keyId}:${hour}:${status < 400 ? 'ok' : status}` }); };
  const log = (status: number) => { note(status); return prisma.contentApiRequestLog.create({ data: { orgId: auth.orgId, keyId: auth.keyId, method: req.method.slice(0, 8), path: new URL(req.url).pathname.slice(0, 200), status, ms: Date.now() - t0 } }).catch(() => undefined); };

  // A valid key still only reaches what it was granted. Checked before the rate limit and before any data is read.
  if (!auth.scopes.includes(scope)) { await log(403); return apiError(403, 'insufficient_scope', `This API key does not have the "${scope}" permission.`); }

  const used = await prisma.contentApiRequestLog.count({ where: { keyId: auth.keyId, at: { gte: new Date(Date.now() - 60_000) } } });
  if (used >= RATE_PER_MINUTE) { await log(429); return apiError(429, 'rate_limited', `Limit is ${RATE_PER_MINUTE} requests a minute for each key.`, { 'Retry-After': '30', 'X-RateLimit-Limit': String(RATE_PER_MINUTE), 'X-RateLimit-Remaining': '0' }); }

  let out: Result;
  // Scheduled articles whose time has come go live exactly on time, even if no cron has run yet (idempotent, one indexed query).
  await promoteDue({ orgId: auth.orgId, limit: 20 }).catch(() => undefined);
  try { out = await run({ ...auth, req }); } catch (e) {
    console.error('[content-api] failed:', e instanceof Error ? e.message.slice(0, 200) : 'error');
    await log(500); return apiError(500, 'server_error', 'Something went wrong on our side. Try again shortly.');
  }
  const rate = { 'X-RateLimit-Limit': String(RATE_PER_MINUTE), 'X-RateLimit-Remaining': String(Math.max(0, RATE_PER_MINUTE - used - 1)) };
  if (out instanceof NextResponse) { await log(out.status); for (const [k, v] of Object.entries(rate)) out.headers.set(k, v); return out; }
  const text = JSON.stringify(out.body);
  const etag = `"${crypto.createHash('sha1').update(text).digest('base64url')}"`;
  if (req.headers.get('if-none-match') === etag) { await log(304); return new NextResponse(null, { status: 304, headers: { ...BASE, ...rate, ETag: etag } }); }
  await log(200);
  return new NextResponse(text, { status: 200, headers: { ...BASE, ...rate, ETag: etag, 'Content-Type': 'application/json; charset=utf-8' } });
}

export const notFound = () => apiError(404, 'not_found', 'No published article was found.');
export const badRequest = (m: string) => apiError(400, 'invalid_request', m);
export const methodNotAllowed = () => apiError(405, 'method_not_allowed', 'The content API is read-only: use GET.', { Allow: 'GET' });
