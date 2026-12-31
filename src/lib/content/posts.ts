import { Prisma, type BlogPost } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { cleanUrl, htmlToText, sanitizeHtml, slugify } from '@/lib/agents/html';
import { RESERVED_SLUGS } from './present';
import { emitPostEvent } from './webhooks';
import { check, isStatus, readiness, statusAfterEdit, type Status, type Transition } from './lifecycle';

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/<[^>]*>/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n) : '');
const strList = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v : []).map((x) => clip(x, max)).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, n);
const INTENTS = ['informational', 'commercial', 'transactional', 'navigational', 'local'];
const minutes = (html: string) => Math.max(1, Math.round(htmlToText(html).split(/\s+/).filter(Boolean).length / 220));

export interface PostInput {
  title?: unknown; slug?: unknown; excerpt?: unknown; contentHtml?: unknown; contentMarkdown?: unknown; seoTitle?: unknown; metaDescription?: unknown; canonicalUrl?: unknown;
  primaryKeyword?: unknown; secondaryKeywords?: unknown; searchIntent?: unknown; featuredImageUrl?: unknown; featuredImageAlt?: unknown; authorName?: unknown;
  featured?: unknown; schemaJson?: unknown; categories?: unknown; tags?: unknown; internalNotes?: unknown;
}

/** Cleans what a person typed. Only the fields that were sent are returned, so an edit never blanks the rest. */
export function cleanInput(i: PostInput): { data: Prisma.BlogPostUncheckedUpdateInput; categories?: string[]; tags?: string[]; slug?: string; error?: string } {
  const d: Prisma.BlogPostUncheckedUpdateInput = {};
  if (i.title !== undefined) { const t = clip(i.title, 190); if (!t) return { data: d, error: 'An article needs a title.' }; d.title = t; }
  if (i.excerpt !== undefined) d.excerpt = clip(i.excerpt, 380);
  if (i.contentHtml !== undefined) { const h = sanitizeHtml(String(i.contentHtml ?? ''), 120_000); d.contentHtml = h; d.readingMinutes = minutes(h); }
  if (i.contentMarkdown !== undefined) d.contentMarkdown = typeof i.contentMarkdown === 'string' ? i.contentMarkdown.slice(0, 120_000) : null;
  if (i.seoTitle !== undefined) d.seoTitle = clip(i.seoTitle, 120) || null;
  if (i.metaDescription !== undefined) d.metaDescription = clip(i.metaDescription, 300) || null;
  if (i.canonicalUrl !== undefined) d.canonicalUrl = cleanUrl(i.canonicalUrl, true).slice(0, 500) || null;
  if (i.primaryKeyword !== undefined) d.primaryKeyword = clip(i.primaryKeyword, 120) || null;
  if (i.secondaryKeywords !== undefined) d.secondaryKeywords = strList(i.secondaryKeywords, 12, 80);
  if (i.searchIntent !== undefined) d.searchIntent = INTENTS.includes(String(i.searchIntent)) ? String(i.searchIntent) : null;
  if (i.featuredImageUrl !== undefined) { const u = cleanUrl(i.featuredImageUrl, true); d.featuredImageUrl = u.startsWith('https://') ? u.slice(0, 500) : null; }
  if (i.featuredImageAlt !== undefined) d.featuredImageAlt = clip(i.featuredImageAlt, 200) || null;
  if (i.authorName !== undefined) d.authorName = clip(i.authorName, 120) || null;
  if (i.featured !== undefined) d.featured = i.featured === true;
  if (i.internalNotes !== undefined) d.internalNotes = clip(i.internalNotes, 4000) || null;
  if (i.schemaJson !== undefined) {
    if (i.schemaJson === null) d.schemaJson = Prisma.DbNull;
    else if (typeof i.schemaJson === 'object' && !Array.isArray(i.schemaJson) && JSON.stringify(i.schemaJson).length <= 20_000) d.schemaJson = i.schemaJson as Prisma.InputJsonValue;
    else return { data: d, error: 'schemaJson must be a JSON object under 20 KB.' };
  }
  let slug: string | undefined;
  if (i.slug !== undefined) { slug = slugify(clip(i.slug, 160), 150); if (RESERVED_SLUGS.has(slug)) return { data: d, error: `"${slug}" is reserved. Choose another URL slug.` }; }
  return { data: d, slug, categories: i.categories !== undefined ? strList(i.categories, 10, 60) : undefined, tags: i.tags !== undefined ? strList(i.tags, 10, 60) : undefined };
}

export async function uniqueSlug(orgId: string, want: string, ignoreId?: string): Promise<string> {
  const base = RESERVED_SLUGS.has(want) ? `${want}-article` : want; let slug = base;
  for (let i = 2; i < 100; i++) { const hit = await prisma.blogPost.findUnique({ where: { orgId_slug: { orgId, slug } }, select: { id: true } }); if (!hit || hit.id === ignoreId) return slug; slug = `${base}-${i}`; }
  return `${base}-${Date.now()}`;
}

export async function setTerms(tx: Prisma.TransactionClient, orgId: string, postId: string, cats?: string[], tags?: string[]) {
  if (cats) {
    await tx.blogPostCategory.deleteMany({ where: { postId } });
    for (const name of cats) { const slug = slugify(name, 60); const c = await tx.blogCategory.upsert({ where: { orgId_slug: { orgId, slug } }, update: {}, create: { orgId, slug, name: name.slice(0, 80) } }); await tx.blogPostCategory.create({ data: { postId, categoryId: c.id } }); }
  }
  if (tags) {
    await tx.blogPostTag.deleteMany({ where: { postId } });
    for (const name of tags) { const slug = slugify(name, 60); const t = await tx.blogTag.upsert({ where: { orgId_slug: { orgId, slug } }, update: {}, create: { orgId, slug, name: name.slice(0, 80) } }); await tx.blogPostTag.create({ data: { postId, tagId: t.id } }); }
  }
}

/** The database is far from the servers, and saving an article with its categories and tags takes many round trips: Prisma's 5 s default is not enough. */
export const SAVE_TX = { maxWait: 10_000, timeout: 30_000 } as const;

export const FULL = { categories: { include: { category: true } }, tags: { include: { tag: true } } } as const;

/** Words written by a connected AI app: marked as AI, and named in the activity log. */
export interface Via { app: string }
const label = (v?: Via) => (v ? { actorLabel: `via ${v.app}` } : {});

/** A person creates an article by hand, or a connected AI app writes one for them. It starts as a draft. Autopilot only publishes articles that carry an agentId. */
export async function createPost(orgId: string, actorId: string, input: PostInput, agentId?: string | null, via?: Via): Promise<{ post: BlogPost } | { error: string }> {
  const c = cleanInput({ ...input, title: input.title ?? '' });
  if (c.error || !c.data.title) return { error: c.error ?? 'An article needs a title.' };
  const slug = await uniqueSlug(orgId, c.slug || slugify(String(c.data.title), 150));
  const post = await prisma.$transaction(async (tx) => {
    const p = await tx.blogPost.create({ data: { ...(c.data as Prisma.BlogPostUncheckedCreateInput), orgId, slug, title: String(c.data.title), excerpt: String(c.data.excerpt ?? ''), contentHtml: String(c.data.contentHtml ?? ''), status: 'draft', source: via ? 'ai' : 'manual', createdById: actorId, agentId: agentId ?? null } });
    await setTerms(tx, orgId, p.id, c.categories, c.tags);
    await auditOrg(tx, { orgId, actorType: 'user', actorId, ...label(via), action: 'content.post.create', targetType: 'blog_post', targetId: p.id });
    return p;
  }, SAVE_TX);
  return { post };
}

/** Edits an article. Changing the words of an approved or scheduled one sends it back to draft; a published one stays live. `only` limits it to articles in those states. */
export async function updatePost(orgId: string, id: string, actorId: string, input: PostInput, o: { only?: readonly Status[]; via?: Via } = {}): Promise<{ post: BlogPost } | { error: string; status: number }> {
  const cur = await prisma.blogPost.findFirst({ where: { id, orgId } });
  if (!cur) return { error: 'Article not found.', status: 404 };
  if (cur.status === 'archived') return { error: 'Restore the article before editing it.', status: 409 };
  if (o.only && !(o.only as readonly string[]).includes(cur.status)) return { error: `This article is ${cur.status.replace('_', ' ')}, so it can only be changed in RUNVAX.`, status: 409 };
  const c = cleanInput(input); if (c.error) return { error: c.error, status: 400 };
  const wordsChanged = ['title', 'excerpt', 'contentHtml', 'contentMarkdown'].some((k) => k in c.data);
  // Always a real change, so saving only tags or categories also counts as one row.
  const data: Prisma.BlogPostUncheckedUpdateInput = { ...c.data, updatedAt: new Date() };
  // A quality verdict covers the words it saw. Change them and the verdict no longer stands, so autopilot cannot publish edited text.
  if (wordsChanged || ['seoTitle', 'metaDescription', 'primaryKeyword', 'featuredImageUrl', 'featuredImageAlt'].some((k) => k in c.data)) { const q = cur.qualityReport; if (q && typeof q === 'object') data.qualityReport = { ...(q as object), passed: false, stale: true } as Prisma.InputJsonValue; }
  if (c.slug !== undefined && c.slug !== cur.slug) {
    if (cur.status === 'published') return { error: 'The URL of a published article cannot change, because websites already link to it. Unpublish it first.', status: 409 };
    data.slug = await uniqueSlug(orgId, c.slug, cur.id);
  }
  if (wordsChanged) { const s = statusAfterEdit(cur.status as Status); if (s !== cur.status) { data.status = s; data.scheduledFor = null; } }
  const post = await prisma.$transaction(async (tx) => {
    // Only if nobody approved, scheduled or published it since it was read: what a person approved must be what goes live.
    if (!(await tx.blogPost.updateMany({ where: { id: cur.id, orgId, status: cur.status }, data })).count) return null;
    const p = await tx.blogPost.findUniqueOrThrow({ where: { id: cur.id } });
    await setTerms(tx, orgId, p.id, c.categories, c.tags);
    await auditOrg(tx, { orgId, actorType: 'user', actorId, ...label(o.via), action: 'content.post.update', targetType: 'blog_post', targetId: p.id, meta: { fields: Object.keys(c.data).slice(0, 20), status: p.status } });
    return p;
  }, SAVE_TX);
  if (!post) return { error: 'Someone else just changed this article. Reload and try again.', status: 409 };
  if (cur.status === 'published') await emitPostEvent(orgId, post.id, post.status === 'published' ? 'post.updated' : 'post.unpublished');
  return { post };
}

export type Actor = { type: 'user'; id: string; via?: Via } | { type: 'system' };

/**
 * Applies one lifecycle step. The status change itself is a conditional UPDATE on the status the caller saw, so two people (or a person
 * and the scheduler) can never both apply the same step: the second finds the status already moved and gets a 409.
 */
export async function transitionPost(orgId: string, id: string, t: Transition, actor: Actor, mode: Parameters<typeof check>[2], opts: { scheduledFor?: Date | null; now?: Date; /** updatedAt of the version the person was looking at: refused if the article changed since. */ seen?: Date | null } = {}): Promise<{ post: BlogPost } | { error: string; status: number }> {
  const cur = await prisma.blogPost.findFirst({ where: { id, orgId } });
  if (!cur) return { error: 'Article not found.', status: 404 };
  const from = isStatus(cur.status) ? cur.status : 'draft';
  const c = check(t, from, mode); if (!c.ok) return { error: c.error, status: 409 };
  if (t === 'retry' && !cur.contentHtml.trim()) return { error: 'This article has no text yet. Use "Write again" to have the agent try once more.', status: 409 };
  const now = opts.now ?? new Date();
  const data: Prisma.BlogPostUncheckedUpdateInput = { status: c.to };
  if (t === 'approve' || t === 'publish' || t === 'schedule') {
    const issues = readiness({ title: cur.title, slug: cur.slug, excerpt: cur.excerpt, textLength: htmlToText(cur.contentHtml).length });
    if (issues.length) return { error: issues.join(' '), status: 422 };
  }
  if (t === 'schedule') {
    const at = opts.scheduledFor;
    if (!at || Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return { error: 'Choose a publishing time in the future.', status: 400 };
    if (at.getTime() > now.getTime() + 365 * 86_400_000) return { error: 'Choose a time within the next year.', status: 400 };
    data.scheduledFor = at;
  }
  if (t === 'unschedule' || t === 'unpublish' || t === 'request_changes' || t === 'retry') data.scheduledFor = null;
  if (t === 'publish') { data.publishedAt = now; data.scheduledFor = null; }
  if (t === 'unpublish') data.publishedAt = null;
  const moved = await prisma.blogPost.updateMany({ where: { id: cur.id, orgId, status: cur.status, ...(opts.seen ? { updatedAt: opts.seen } : {}) }, data });
  if (!moved.count) return { error: 'Someone else just changed this article. Reload and try again.', status: 409 };
  await auditOrg(prisma, { orgId, actorType: actor.type, actorId: actor.type === 'user' ? actor.id : null, ...(actor.type === 'user' ? label(actor.via) : {}), action: `content.post.${t}`.slice(0, 48), targetType: 'blog_post', targetId: cur.id, meta: { from, to: c.to } });
  if (c.to === 'published' && from !== 'published') await emitPostEvent(orgId, cur.id, 'post.published');
  else if (from === 'published' && c.to !== 'published') await emitPostEvent(orgId, cur.id, 'post.unpublished');
  return { post: await prisma.blogPost.findUniqueOrThrow({ where: { id: cur.id } }) };
}
