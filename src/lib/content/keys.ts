import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { effectiveScopes, parseExpiry, parseRequestedScopes } from '@/lib/api/scopes';

/**
 * Organization content API keys. A key is `rvx_live_` + 43 random characters. Only its sha256 hash is stored, so the key can be
 * shown exactly once (when it is made). The organization is always taken from the key row, never from anything the caller sends.
 */
export const KEY_PREFIX = 'rvx_live_';
export const MAX_ACTIVE_KEYS = 10;
const KEY_RE = /^rvx_live_[A-Za-z0-9_-]{43}$/;

export const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');
export const newKey = () => KEY_PREFIX + crypto.randomBytes(32).toString('base64url');
export const looksLikeKey = (k: unknown): k is string => typeof k === 'string' && KEY_RE.test(k);

/** The key from `Authorization: Bearer <key>` or `X-API-Key`. Never from the URL (URLs end up in logs and browser history). */
export function keyFromHeaders(h: Pick<Headers, 'get'>): string | null {
  const auth = h.get('authorization');
  const bearer = auth && /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
  const k = bearer || h.get('x-api-key');
  return looksLikeKey(k) ? k : null;
}

export interface AuthedKey { keyId: string; orgId: string; scopes: string[]; /** Safe display prefix, never the secret. */ prefix: string }

/** Resolves a key to its organization, or null when the key is unknown, revoked, or its organization is not active. Checked on every request. */
export async function authenticateKey(key: string | null): Promise<AuthedKey | null> {
  if (!looksLikeKey(key)) return null; // a public site ID is never a key
  const row = await prisma.contentApiKey.findUnique({ where: { keyHash: hashKey(key) }, include: { org: { select: { status: true } } } });
  if (!row || row.revokedAt || row.org.status !== 'active') return null;
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null; // expired keys stop at once, like revoked ones
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) await prisma.contentApiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  return { keyId: row.id, orgId: row.orgId, scopes: effectiveScopes(row.scopes), prefix: row.prefix };
}

/** A public site ID row (see siteId.ts). */
const isPublic = (scopes: unknown) => Array.isArray(scopes) && scopes.includes('content:public');

const label = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80) : '') || 'Website';

export interface KeyOptions { scopes?: unknown; expiresAt?: unknown }

export async function createKey(orgId: string, actorId: string, rawLabel: unknown, opts: KeyOptions = {}): Promise<{ id: string; key: string } | { error: string }> {
  const sc = parseRequestedScopes(opts.scopes); if (!sc.ok) return { error: sc.error };
  const ex = parseExpiry(opts.expiresAt); if (!ex.ok) return { error: ex.error };
  const active = (await prisma.contentApiKey.findMany({ where: { orgId, revokedAt: null }, select: { scopes: true } })).filter((k) => !isPublic(k.scopes)).length;
  if (active >= MAX_ACTIVE_KEYS) return { error: `You can have up to ${MAX_ACTIVE_KEYS} active keys. Revoke one you no longer use first.` };
  const key = newKey();
  const row = await prisma.contentApiKey.create({ data: { orgId, label: label(rawLabel), prefix: key.slice(0, 12), keyHash: hashKey(key), createdById: actorId, scopes: sc.scopes, expiresAt: ex.at } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.key.create', targetType: 'content_key', targetId: row.id, meta: { scopes: sc.scopes, expires: ex.at?.toISOString() ?? null } });
  return { id: row.id, key };
}

/** Revoking is immediate: the next request with that key is refused. Scoped by orgId so one organization can never revoke another's key. */
export async function revokeKey(orgId: string, id: string, actorId: string): Promise<boolean> {
  const r = await prisma.contentApiKey.updateMany({ where: { id, orgId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count) await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.key.revoke', targetType: 'content_key', targetId: id });
  return r.count > 0;
}

/** Rotation: a new key with the same label; the old one stops working at once. */
export async function rotateKey(orgId: string, id: string, actorId: string): Promise<{ id: string; key: string } | null> {
  const old = await prisma.contentApiKey.findFirst({ where: { id, orgId, revokedAt: null } });
  if (!old || isPublic(old.scopes)) return null;
  const key = newKey();
  const made = await prisma.$transaction(async (tx) => {
    // Rotation keeps the same permissions and expiry: it never widens a key.
    const row = await tx.contentApiKey.create({ data: { orgId, label: old.label, prefix: key.slice(0, 12), keyHash: hashKey(key), createdById: actorId, scopes: effectiveScopes(old.scopes), expiresAt: old.expiresAt } });
    await tx.contentApiKey.update({ where: { id: old.id }, data: { revokedAt: new Date(), replacedById: row.id } });
    await auditOrg(tx, { orgId, actorType: 'user', actorId, action: 'content.key.rotate', targetType: 'content_key', targetId: old.id, meta: { newKeyId: row.id } });
    return row;
  });
  return { id: made.id, key };
}

/** What the dashboard may show: never the key or its hash, only the recognisable prefix. */
export async function listKeys(orgId: string) {
  const since = new Date(Date.now() - 86_400_000);
  const keys = await prisma.contentApiKey.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' }, take: 50 });
  const counts = await prisma.contentApiRequestLog.groupBy({ by: ['keyId'], where: { orgId, at: { gte: since } }, _count: { _all: true } });
  const by = new Map(counts.map((c) => [c.keyId, c._count._all]));
  return keys.filter((k) => !isPublic(k.scopes)).map((k) => ({ id: k.id, label: k.label, prefix: k.prefix, scopes: effectiveScopes(k.scopes), createdAt: k.createdAt, expiresAt: k.expiresAt, expired: !!k.expiresAt && k.expiresAt.getTime() <= Date.now(), lastUsedAt: k.lastUsedAt, revokedAt: k.revokedAt, requests24h: by.get(k.id) ?? 0 }));
}

export const recentActivity = (orgId: string, take = 50) =>
  prisma.contentApiRequestLog.findMany({ where: { orgId }, orderBy: { at: 'desc' }, take, select: { id: true, keyId: true, method: true, path: true, status: true, ms: true, at: true } });
