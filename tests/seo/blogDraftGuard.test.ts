/** A post with an unresolved review marker must stay a draft, so it can never reach the live blog or sitemap. */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import matter from 'gray-matter';
import { getAllPosts, getPost } from '@/lib/blog';
import sitemap from '@/app/sitemap';

const DIR = 'content/blog';
const MARKERS = /\[(?:VERIFY|EXAMPLE NEEDED|REVIEW NOTE)/;
const files = readdirSync(DIR).filter((f) => f.endsWith('.mdx'));

describe('blog drafts', () => {
  it('no post with an open review marker is published', () => {
    const published = files.filter((f) => { const { data, content } = matter(readFileSync(`${DIR}/${f}`, 'utf8')); return MARKERS.test(content) && data.draft !== true; });
    expect(published).toEqual([]);
  });

  it('drafts are not in the blog list, not readable, and not in the sitemap', () => {
    const drafts = files.filter((f) => matter(readFileSync(`${DIR}/${f}`, 'utf8')).data.draft === true).map((f) => f.replace(/\.mdx$/, ''));
    expect(drafts.length).toBeGreaterThanOrEqual(3);
    const listed = new Set(getAllPosts().map((p) => p.slug));
    const urls = sitemap().map((e) => e.url);
    for (const slug of drafts) {
      expect(listed.has(slug)).toBe(false);
      expect(getPost(slug)).toBeNull();
      expect(urls.some((u) => u.endsWith(`/blog/${slug}`))).toBe(false);
    }
  });
});
