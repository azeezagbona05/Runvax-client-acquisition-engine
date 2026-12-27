import { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/seo';
import { getAllPosts } from '@/lib/blog';
import { PRODUCT_PAGES } from '@/lib/productPages';

export default function sitemap(): MetadataRoute.Sitemap {
  const posts = getAllPosts();
  const blogEntries: MetadataRoute.Sitemap = posts.map((post) => ({
    url: `${SITE_URL}/blog/${post.slug}`,
    lastModified: new Date(post.updated ?? post.date),
    changeFrequency: 'monthly',
    priority: 0.7,
  }));

  // Real freshness signal: the newest post date, not "now" on every build.
  const newest = posts.reduce((max, p) => {
    const d = new Date(p.updated ?? p.date);
    return d > max ? d : max;
  }, new Date('2026-09-01'));

  return [
    // Core pages
    { url: `${SITE_URL}/`,             lastModified: newest,                 changeFrequency: 'weekly',  priority: 1   },
    { url: `${SITE_URL}/find`,         lastModified: newest,                 changeFrequency: 'weekly',  priority: 0.8 },
    { url: `${SITE_URL}/faq`,          lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/blog`,         lastModified: newest,                 changeFrequency: 'weekly',  priority: 0.8 },

    // Product pages: the RUNVAX AI agents and how they work together
    ...PRODUCT_PAGES.map((p) => ({ url: `${SITE_URL}${p.path}`, lastModified: new Date(p.lastModified), changeFrequency: 'monthly' as const, priority: p.path === '/ai-agents' ? 0.95 : 0.9 })),

    // Comparison pages — high commercial intent
    { url: `${SITE_URL}/vs-fiverr`,    lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.9 },
    { url: `${SITE_URL}/vs-upwork`,    lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.9 },
    { url: `${SITE_URL}/vs-apollo`,    lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/vs-clay`,      lastModified: new Date('2026-09-01'), changeFrequency: 'monthly', priority: 0.9 },

    // Category & audience pages — AI client acquisition positioning
    { url: `${SITE_URL}/ai-for-client-acquisition`, lastModified: new Date('2026-09-01'), changeFrequency: 'monthly', priority: 0.9 },
    { url: `${SITE_URL}/for-ai-agent-builders`,     lastModified: new Date('2026-09-01'), changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/for-web-developers`,        lastModified: new Date('2026-09-01'), changeFrequency: 'monthly', priority: 0.8 },

    // City landing pages — local SEO
    { url: `${SITE_URL}/web-design-clients-lagos`,        lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/web-design-clients-abuja`,        lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/web-design-clients-accra`,        lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/web-design-clients-nairobi`,      lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/web-design-clients-port-harcourt`, lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.7 },

    // App pages
    { url: `${SITE_URL}/market-brief`, lastModified: new Date('2026-07-01'), changeFrequency: 'monthly', priority: 0.5 },

    // Legal
    { url: `${SITE_URL}/privacy`,      lastModified: new Date('2026-07-01'), changeFrequency: 'yearly',  priority: 0.2 },
    { url: `${SITE_URL}/data-deletion`, lastModified: new Date('2026-12-23'), changeFrequency: 'yearly',  priority: 0.2 },
    { url: `${SITE_URL}/terms`,        lastModified: new Date('2026-07-01'), changeFrequency: 'yearly',  priority: 0.2 },

    // Blog posts
    ...blogEntries,
  ];
}
