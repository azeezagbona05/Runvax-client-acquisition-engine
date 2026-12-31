import type { BlogCategory, BlogPost, BlogTag } from '@prisma/client';

type Full = BlogPost & { categories: Array<{ category: BlogCategory }>; tags: Array<{ tag: BlogTag }> };

/** What the signed-in team sees in Content Studio. Includes editorial fields the public API never shows; never any key. */
export function presentStudioPost(p: Full, withBody: boolean) {
  return {
    id: p.id, title: p.title, slug: p.slug, excerpt: p.excerpt, status: p.status, source: p.source, byAgent: !!p.agentId, featured: p.featured,
    scheduledFor: p.scheduledFor?.toISOString() ?? null, publishedAt: p.publishedAt?.toISOString() ?? null, createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
    categories: p.categories.map((c) => c.category.name), tags: p.tags.map((t) => t.tag.name), readingMinutes: p.readingMinutes,
    qualityReport: p.qualityReport ?? null, internalNotes: p.internalNotes,
    ...(withBody ? { contentHtml: p.contentHtml, contentMarkdown: p.contentMarkdown, seoTitle: p.seoTitle, metaDescription: p.metaDescription, canonicalUrl: p.canonicalUrl, primaryKeyword: p.primaryKeyword, secondaryKeywords: p.secondaryKeywords, searchIntent: p.searchIntent, featuredImageUrl: p.featuredImageUrl, featuredImageAlt: p.featuredImageAlt, authorName: p.authorName, schemaJson: p.schemaJson } : {}),
  };
}
