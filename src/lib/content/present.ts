import type { BlogCategory, BlogPost, BlogTag } from '@prisma/client';
import { sanitizeHtml } from '@/lib/agents/html';

/** The words the public API refuses as an article slug, because they are routes (`/posts/featured`, `/posts/latest`). */
export const RESERVED_SLUGS = new Set(['featured', 'latest']);

type Full = BlogPost & { categories: Array<{ category: BlogCategory }>; tags: Array<{ tag: BlogTag }> };
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * The public shape of an article. Built field by field so a column added to BlogPost later (internal notes, quality report,
 * agent id, status) can never leak by accident. HTML is cleaned again on the way out.
 */
export function presentPost(p: Full, o: { business: string; summaryOnly?: boolean }) {
  return {
    id: p.id,
    title: p.title,
    slug: p.slug,
    excerpt: p.excerpt,
    ...(o.summaryOnly ? {} : { content_html: sanitizeHtml(p.contentHtml, 120_000), content_markdown: p.contentMarkdown }),
    featured_image_url: p.featuredImageUrl,
    featured_image_alt: p.featuredImageAlt,
    seo_title: p.seoTitle ?? p.title,
    meta_description: p.metaDescription ?? p.excerpt,
    canonical_url: p.canonicalUrl,
    primary_keyword: p.primaryKeyword,
    secondary_keywords: list(p.secondaryKeywords),
    categories: p.categories.map((c) => ({ slug: c.category.slug, name: c.category.name })),
    tags: p.tags.map((t) => ({ slug: t.tag.slug, name: t.tag.name })),
    author: p.authorName || o.business,
    featured: p.featured,
    published_at: iso(p.publishedAt),
    updated_at: iso(p.updatedAt),
    reading_time: p.readingMinutes,
    schema_json: p.schemaJson ?? null,
  };
}
export const POST_INCLUDE = { categories: { include: { category: true } }, tags: { include: { tag: true } } } as const;
