import { prisma } from '@/lib/prisma';
import { slugify } from '@/lib/agents/html';
import { personalOrgIdOf } from '@/lib/org/scope';
import { RESERVED_SLUGS } from './present';
import { emitPostEvent } from './webhooks';

const words = (html: string) => html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;

type LegacyRow = Awaited<ReturnType<typeof loadLegacy>>;
const loadLegacy = (id: string) => prisma.customAgentPost.findUnique({ where: { id }, include: { agent: { select: { id: true, orgId: true, userId: true, kind: true } } } });

/** Copies ONE published legacy article into the organization library. Idempotent. */
async function copyOne(r: NonNullable<LegacyRow>): Promise<'copied' | 'skipped' | 'noOrg'> {
  if (await prisma.blogPost.findUnique({ where: { legacyPostId: r.id }, select: { id: true } })) return 'skipped';
  const orgId = r.agent.orgId ?? (await personalOrgIdOf(r.agent.userId));
  if (!orgId) return 'noOrg';
  let slug = RESERVED_SLUGS.has(r.slug) ? `${r.slug}-article` : r.slug;
  for (let i = 2; i < 50 && (await prisma.blogPost.findUnique({ where: { orgId_slug: { orgId, slug } }, select: { id: true } })); i++) slug = `${slugify(r.slug)}-${i}`;
  const kw = Array.isArray(r.keywords) ? (r.keywords as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  await prisma.blogPost.create({ data: {
    orgId, agentId: r.agent.id, legacyPostId: r.id, title: r.title, slug, excerpt: r.summary, contentHtml: r.body,
    primaryKeyword: kw[0] ?? null, secondaryKeywords: kw.slice(1), readingMinutes: Math.max(1, Math.round(words(r.body) / 220)),
    status: 'published', publishedAt: r.publishedAt ?? r.createdAt, source: r.source === 'rules' || r.source === 'manual' ? r.source : 'ai', createdById: r.userId,
  } });
  return 'copied';
}

/**
 * Keeps the library in step with the original Visibility Agent screens: publishing there publishes here (so the article reaches the
 * content API), unpublishing there takes it off, and rejecting archives it. Never throws: the old flow must not break because of this.
 */
export async function syncLegacyPost(legacyId: string): Promise<void> {
  try {
    const r = await loadLegacy(legacyId);
    if (!r || r.agent.kind !== 'visibility') return;
    if (r.status === 'published') {
      const mirror = await prisma.blogPost.findUnique({ where: { legacyPostId: r.id } });
      if (!mirror) { await copyOne(r); const m = await prisma.blogPost.findUnique({ where: { legacyPostId: r.id } }); if (m?.status === 'published') await emitPostEvent(m.orgId, m.id, 'post.published'); return; }
      if (mirror.status !== 'archived') { await prisma.blogPost.update({ where: { id: mirror.id }, data: { status: 'published', publishedAt: mirror.publishedAt ?? r.publishedAt ?? new Date(), scheduledFor: null, title: r.title, excerpt: r.summary, contentHtml: r.body } }); await emitPostEvent(mirror.orgId, mirror.id, mirror.status === 'published' ? 'post.updated' : 'post.published'); }
      return;
    }
    if (r.status === 'draft' || r.status === 'rejected') {
      const was = await prisma.blogPost.findMany({ where: { legacyPostId: r.id, status: 'published' }, select: { id: true, orgId: true } });
      await prisma.blogPost.updateMany({ where: { legacyPostId: r.id }, data: r.status === 'draft' ? { status: 'draft', publishedAt: null } : { status: 'archived' } });
      for (const w of was) await emitPostEvent(w.orgId, w.id, 'post.unpublished');
    }
  } catch (e) { console.error('[content] legacy sync failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); }
}

/**
 * Copies the PUBLISHED articles of existing Visibility Agents (CustomAgentPost) into the organization content library (BlogPost).
 * Read-only on the old table, idempotent (legacyPostId is unique), resumable, and it skips agents whose organization cannot be
 * determined. Nothing is deleted or changed in the old tables, so the existing public feeds keep working.
 */
export async function backfillBlogPosts(o: { agentId?: string; batch?: number } = {}): Promise<{ copied: number; skipped: number; noOrg: number }> {
  const out = { copied: 0, skipped: 0, noOrg: 0 }; let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.customAgentPost.findMany({
      where: { status: 'published', agent: { kind: 'visibility', ...(o.agentId ? { id: o.agentId } : {}) } },
      include: { agent: { select: { id: true, orgId: true, userId: true, kind: true } } },
      orderBy: { id: 'asc' }, take: o.batch ?? 200, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (!rows.length) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) out[({ copied: 'copied', skipped: 'skipped', noOrg: 'noOrg' } as const)[await copyOne(r)]]++;
  }
  return out;
}
