import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { POST_INCLUDE, presentPost } from './present';

/**
 * Every read of the public content API goes through here. `orgId` is required by the type and comes from the authenticated key;
 * `published()` is the only definition of "visible to the outside": status published AND publish time reached.
 */
export const published = (orgId: string): Prisma.BlogPostWhereInput => ({ orgId, status: 'published', publishedAt: { not: null, lte: new Date() } });

/** `%` and `_` in a search are ordinary characters, not wildcards (MySQL's default escape character is the backslash). */
export const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export const MAX_LIMIT = 50;
export const DEFAULT_LIMIT = 10;
export interface ListParams { page: number; limit: number; category?: string; tag?: string; q?: string; from?: Date; to?: Date; sort: 'newest' | 'oldest' | 'title' }

const int = (v: string | null, d: number) => { if (v === null || v === '') return d; const n = Number(v); return Number.isInteger(n) ? n : NaN; };
const date = (v: string | null) => { if (!v) return undefined; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
const slugParam = (v: string | null) => (v && /^[a-z0-9][a-z0-9-]{0,79}$/.test(v) ? v : v ? null : undefined);

/** Reads and validates the query string. A bad value is a 400 with a reason, never silently ignored. */
export function parseList(sp: URLSearchParams): ListParams | { error: string } {
  const page = int(sp.get('page'), 1), limit = int(sp.get('limit'), DEFAULT_LIMIT);
  if (!(page >= 1 && page <= 100_000)) return { error: 'page must be a whole number from 1.' };
  if (!(limit >= 1)) return { error: 'limit must be a whole number from 1.' };
  const category = slugParam(sp.get('category')), tag = slugParam(sp.get('tag')), from = date(sp.get('from')), to = date(sp.get('to'));
  if (category === null) return { error: 'category must be a category slug.' };
  if (tag === null) return { error: 'tag must be a tag slug.' };
  if (from === null || to === null) return { error: 'from and to must be dates such as 2026-01-31 or 2026-01-31T10:00:00Z.' };
  const sort = sp.get('sort') ?? 'newest';
  if (sort !== 'newest' && sort !== 'oldest' && sort !== 'title') return { error: 'sort must be newest, oldest or title.' };
  const q = (sp.get('q') ?? '').trim().slice(0, 100);
  return { page, limit: Math.min(limit, MAX_LIMIT), category, tag, q: q || undefined, from, to, sort };
}

export async function listPosts(orgId: string, p: ListParams, business: string, extra: Prisma.BlogPostWhereInput = {}) {
  const and: Prisma.BlogPostWhereInput[] = [published(orgId), extra];
  if (p.category) and.push({ categories: { some: { category: { orgId, slug: p.category } } } });
  if (p.tag) and.push({ tags: { some: { tag: { orgId, slug: p.tag } } } });
  if (p.q) { const q = likeEscape(p.q); and.push({ OR: [{ title: { contains: q } }, { excerpt: { contains: q } }, { contentHtml: { contains: q } }] }); }
  if (p.from) and.push({ publishedAt: { gte: p.from } });
  if (p.to) and.push({ publishedAt: { lte: p.to } });
  const where: Prisma.BlogPostWhereInput = { AND: and };
  const orderBy: Prisma.BlogPostOrderByWithRelationInput[] = p.sort === 'title' ? [{ title: 'asc' }, { id: 'asc' }] : [{ publishedAt: p.sort === 'oldest' ? 'asc' : 'desc' }, { id: 'asc' }];
  const [total, rows] = await Promise.all([
    prisma.blogPost.count({ where }),
    prisma.blogPost.findMany({ where, orderBy, skip: (p.page - 1) * p.limit, take: p.limit, include: POST_INCLUDE }),
  ]);
  const pages = Math.max(1, Math.ceil(total / p.limit));
  return {
    data: rows.map((r) => presentPost(r, { business, summaryOnly: false })),
    meta: { page: p.page, limit: p.limit, total, total_pages: pages, next_page: p.page < pages ? p.page + 1 : null, prev_page: p.page > 1 ? Math.min(p.page - 1, pages) : null },
  };
}

export async function getPostBySlug(orgId: string, slug: string, business: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,159}$/.test(slug)) return null;
  const row = await prisma.blogPost.findFirst({ where: { AND: [published(orgId), { slug }] }, include: POST_INCLUDE });
  return row ? presentPost(row, { business }) : null;
}

export const listCategories = async (orgId: string) => {
  const rows = await prisma.blogCategory.findMany({ where: { orgId }, orderBy: { name: 'asc' }, include: { posts: { where: { post: published(orgId) }, select: { postId: true } } } });
  return rows.map((c) => ({ slug: c.slug, name: c.name, post_count: c.posts.length })).filter((c) => c.post_count > 0);
};
export const listTags = async (orgId: string) => {
  const rows = await prisma.blogTag.findMany({ where: { orgId }, orderBy: { name: 'asc' }, include: { posts: { where: { post: published(orgId) }, select: { postId: true } } } });
  return rows.map((t) => ({ slug: t.slug, name: t.name, post_count: t.posts.length })).filter((t) => t.post_count > 0);
};

/** Public settings: the business name and how the blog behaves. No agent configuration, no keys, no people, no branding blob. */
export async function publicSettings(orgId: string) {
  const [org, st, total] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } }),
    prisma.organizationSettings.findUnique({ where: { orgId }, select: { businessName: true, website: true } }),
    prisma.blogPost.count({ where: published(orgId) }),
  ]);
  return { business_name: st?.businessName || org?.name || '', website: st?.website ?? null, blog: { published_posts: total, default_page_size: DEFAULT_LIMIT, max_page_size: MAX_LIMIT }, api_version: 'v1' };
}
export const businessName = async (orgId: string) => (await publicSettings(orgId)).business_name;
