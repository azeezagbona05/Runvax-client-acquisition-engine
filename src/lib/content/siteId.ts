/**
 * The public site ID for websites that have no server to hide a secret in (React, Vite, plain HTML). It is NOT an API key: it is safe
 * to put in a page, it only ever reads published articles, and it is off until an admin turns it on. It lives in the content key table
 * (no migration) under a scope the private API does not know, so it can never be used there.
 */
import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { hashKey } from './keys';

export const PUBLIC_SCOPE = 'content:public';
const ID_RE = /^rvx_pub_[A-Za-z0-9_-]{24}$/;
export const isPublicRow = (scopes: unknown) => Array.isArray(scopes) && scopes.includes(PUBLIC_SCOPE);

/** The organization's live public ID, or null when the public feed is off. */
export async function currentSiteId(orgId: string): Promise<string | null> {
  const rows = await prisma.contentApiKey.findMany({ where: { orgId, revokedAt: null }, select: { label: true, scopes: true } });
  const row = rows.find((r) => isPublicRow(r.scopes));
  return row && ID_RE.test(row.label) ? row.label : null;
}

export async function enableSiteId(orgId: string, actorId: string): Promise<string> {
  const have = await currentSiteId(orgId); if (have) return have;
  const id = `rvx_pub_${crypto.randomBytes(18).toString('base64url')}`;
  // The ID is public by design, so it is stored readable (in the label) to be shown again; the hash is what lookups use.
  const row = await prisma.contentApiKey.create({ data: { orgId, label: id, prefix: id.slice(0, 12), keyHash: hashKey(id), createdById: actorId, scopes: [PUBLIC_SCOPE] } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.key.create', targetType: 'content_key', targetId: row.id, meta: { scopes: [PUBLIC_SCOPE] } });
  return id;
}

/** Turns the public feed off. The old ID stops working; turning it on again makes a new one. */
export async function disableSiteId(orgId: string, actorId: string): Promise<boolean> {
  const rows = await prisma.contentApiKey.findMany({ where: { orgId, revokedAt: null }, select: { id: true, scopes: true } });
  const ids = rows.filter((r) => isPublicRow(r.scopes)).map((r) => r.id);
  if (!ids.length) return false;
  await prisma.contentApiKey.updateMany({ where: { id: { in: ids }, orgId }, data: { revokedAt: new Date() } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.key.revoke', targetType: 'content_key', targetId: ids[0] });
  return true;
}

export async function resolveSiteId(id: string): Promise<{ keyId: string; orgId: string } | null> {
  if (!ID_RE.test(id)) return null;
  const row = await prisma.contentApiKey.findUnique({ where: { keyHash: hashKey(id) }, include: { org: { select: { status: true } } } });
  return row && !row.revokedAt && isPublicRow(row.scopes) && row.org.status === 'active' ? { keyId: row.id, orgId: row.orgId } : null;
}
