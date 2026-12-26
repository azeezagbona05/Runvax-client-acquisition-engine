/**
 * Connected websites. The site always calls RUNVAX (RUNVAX never holds a site password): it says who it is and what it did with each
 * article, using its own key. RUNVAX may then nudge it with a signed "something changed" message so it syncs at once.
 */
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { createWebhook, deleteWebhook, rotateSecret, sendTest } from './webhooks';
import { revokeKey } from './keys';

const PLATFORMS = ['wordpress', 'nextjs', 'custom'];
const STATUSES = ['published', 'draft', 'kept', 'failed'];
export const MAX_ITEMS = 100;
export const MAX_CONNECTIONS = 10;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const webUrl = (v: unknown) => { try { const u = new URL(String(v)); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u : null; } catch { return null; } };

export async function recordReport(orgId: string, keyId: string, body: unknown): Promise<{ connectionId: string; recorded: number; secret?: string } | { error: string }> {
  const b = (body ?? {}) as { site?: { url?: unknown; name?: unknown; platform?: unknown; version?: unknown; notifyUrl?: unknown; needSecret?: unknown }; items?: unknown };
  const url = webUrl(b.site?.url); if (!url) return { error: 'Send the site address.' };
  const platform = PLATFORMS.includes(String(b.site?.platform)) ? String(b.site?.platform) : 'custom';
  const siteUrl = `${url.origin}${url.pathname}`.replace(/\/+$/, '').slice(0, 300);
  const items = Array.isArray(b.items) ? b.items : [];
  if (items.length > MAX_ITEMS) return { error: `Send at most ${MAX_ITEMS} articles at a time.` };

  const data = { platform, name: text(b.site?.name, 120) || url.hostname, keyId, version: text(b.site?.version, 20) || null, status: 'active', lastSeenAt: new Date() };
  let conn = await prisma.siteConnection.findUnique({ where: { orgId_siteUrl: { orgId, siteUrl } } });
  if (!conn) {
    if ((await prisma.siteConnection.count({ where: { orgId, status: 'active' } })) >= MAX_CONNECTIONS) return { error: `You can connect up to ${MAX_CONNECTIONS} websites. Disconnect one first.` };
    conn = await prisma.siteConnection.create({ data: { orgId, siteUrl, ...data } });
  } else conn = await prisma.siteConnection.update({ where: { id: conn.id }, data });

  // Only this organization's articles are recorded, and only links that point at the reporting site itself.
  const wanted = items.map((i) => i as { postId?: unknown; remoteId?: unknown; url?: unknown; status?: unknown; error?: unknown }).filter((i) => typeof i.postId === 'string' && STATUSES.includes(String(i.status)));
  const mine = new Set((await prisma.blogPost.findMany({ where: { orgId, id: { in: wanted.map((i) => String(i.postId)) } }, select: { id: true } })).map((p) => p.id));
  let recorded = 0;
  for (const i of wanted) {
    const postId = String(i.postId); if (!mine.has(postId)) continue;
    const link = webUrl(i.url);
    const row = { remoteId: text(String(i.remoteId ?? ''), 64) || null, url: link && link.hostname === url.hostname ? link.href.slice(0, 500) : null, status: String(i.status), error: text(i.error, 300) || null };
    await prisma.sitePublication.upsert({ where: { connectionId_postId: { connectionId: conn.id, postId } }, create: { orgId, connectionId: conn.id, postId, ...row }, update: row });
    recorded++;
  }

  // "Sync now" messages: set up once, to the reporting site's own https address. The secret is handed over only here.
  let secret: string | undefined;
  const notify = webUrl(b.site?.notifyUrl);
  if (notify && notify.protocol === 'https:' && notify.hostname === url.hostname) {
    if (!conn.webhookId || !(await prisma.contentWebhook.findFirst({ where: { id: conn.webhookId, orgId } }))) {
      const key = await prisma.contentApiKey.findFirst({ where: { id: keyId, orgId }, select: { createdById: true } });
      const made = await createWebhook(orgId, key?.createdById ?? 'system', { url: notify.href });
      if (!('error' in made)) { await prisma.siteConnection.update({ where: { id: conn.id }, data: { webhookId: made.webhook.id } }); secret = made.secret; }
    } else if (b.site?.needSecret === true) secret = (await rotateSecret(orgId, conn.webhookId, 'system'))?.secret;
  }
  return { connectionId: conn.id, recorded, ...(secret ? { secret } : {}) };
}

export async function listConnections(orgId: string) {
  const rows = await prisma.siteConnection.findMany({ where: { orgId, status: 'active' }, orderBy: { createdAt: 'asc' }, include: { publications: { select: { status: true } } } });
  return rows.map((c) => ({ id: c.id, platform: c.platform, name: c.name, siteUrl: c.siteUrl, lastSeenAt: c.lastSeenAt, canNudge: !!c.webhookId, published: c.publications.filter((p) => p.status === 'published').length, failed: c.publications.filter((p) => p.status === 'failed').length }));
}

export async function publicationsFor(orgId: string, postId: string) {
  const rows = await prisma.sitePublication.findMany({ where: { orgId, postId, connection: { status: 'active' } }, include: { connection: { select: { name: true } } }, orderBy: { createdAt: 'asc' } });
  return rows.map((p) => ({ site: p.connection.name, status: p.status, url: p.url, error: p.error, updatedAt: p.updatedAt }));
}

export async function nudge(orgId: string, id: string, actorId: string): Promise<'sent' | 'unavailable' | 'not_found'> {
  const c = await prisma.siteConnection.findFirst({ where: { id, orgId, status: 'active' } }); if (!c) return 'not_found';
  if (!c.webhookId) return 'unavailable';
  return (await sendTest(orgId, c.webhookId, actorId))?.status === 'delivered' ? 'sent' : 'unavailable';
}

/** Disconnecting stops the site's key and its messages. Posts already on the website stay there. */
export async function disconnect(orgId: string, id: string, actorId: string): Promise<boolean> {
  const c = await prisma.siteConnection.findFirst({ where: { id, orgId, status: 'active' } }); if (!c) return false;
  if (c.webhookId) await deleteWebhook(orgId, c.webhookId, actorId);
  await revokeKey(orgId, c.keyId, actorId);
  await prisma.siteConnection.update({ where: { id: c.id }, data: { status: 'disconnected', webhookId: null } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'content.site.disconnect', targetType: 'site', targetId: c.id });
  return true;
}
