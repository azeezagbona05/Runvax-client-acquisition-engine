import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ProductPageView, { productMetadata } from '@/components/seo/ProductPage';
import { PRODUCT_PAGES } from '@/lib/productPages';
import sitemap from '@/app/sitemap';

// Affirmative claims the product cannot make. Negations ("does not manage your Meta Ads") are the honest statements and are fine.
const BANNED = [/\b(?:we|RUNVAX) guarantee/i, /\bguaranteed (?:rank|first page|citation)/i, /\b\d[\d,]*\+? (?:customers|businesses use)/i, /rated \d/i, /\b(?:award|trusted by)\b/i];

describe('public product pages', () => {
  it('have unique titles, descriptions and paths', () => {
    for (const k of ['title', 'description', 'path'] as const) expect(new Set(PRODUCT_PAGES.map((p) => p[k])).size).toBe(PRODUCT_PAGES.length);
  });

  it.each(PRODUCT_PAGES.map((p) => [p.path, p] as const))('%s: metadata, content and JSON-LD are sound', (path, p) => {
    expect(p.title.length).toBeLessThanOrEqual(70);
    expect(p.description.length).toBeGreaterThan(80);
    expect(p.description.length).toBeLessThanOrEqual(185);
    const md = productMetadata(path) as any;
    expect(md.alternates.canonical).toMatch(/^https?:\/\/[^/]+\/[a-z-]+$/);
    expect(md.openGraph.url).toBe(md.alternates.canonical);
    expect(md.twitter.card).toBe('summary_large_image');
    expect(md.robots.index).toBe(true);

    const html = renderToStaticMarkup(<ProductPageView path={path} />);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    const ld = Array.from(html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)).map((m) => JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')));
    expect(ld).toHaveLength(1);
    const types = ld[0]['@graph'].map((n: any) => n['@type']);
    expect(types).toEqual(['WebPage', 'BreadcrumbList', 'FAQPage']);
    // every FAQ in the schema is visible on the page
    for (const f of p.faqs) expect(html).toContain(f.q.replace(/'/g, '&#x27;'));
    for (const re of BANNED) expect(html).not.toMatch(re);
    // links only to pages that exist
    for (const r of p.related) expect([...PRODUCT_PAGES.map((x) => x.path), '/blog', '/ai-for-client-acquisition', '/vs-clay']).toContain(r);
  });

  it('are all in the sitemap', () => {
    const urls = sitemap().map((e) => e.url);
    for (const p of PRODUCT_PAGES) expect(urls.some((u) => u.endsWith(p.path))).toBe(true);
  });
});
