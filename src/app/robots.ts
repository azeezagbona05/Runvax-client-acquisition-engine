import { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/seo';
import { APP_SECTIONS } from '@/lib/appPaths';

const DISALLOWED = ['/api/', '/admin/', '/growth', '/settings', '/pipeline', '/dashboard', '/auth/', '/crm', '/client-acquisition', '/acquisition', '/command-centre', '/claim-pro', ...APP_SECTIONS.filter((s) => s !== 'find' && s !== 'settings').map((s) => `/${s}`)];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      // Search engines + AI assistants/crawlers — explicitly allowed for GEO (generative engine optimization)
      {
        userAgent: [
          'Googlebot',
          'Bingbot',
          'GPTBot',              // OpenAI / ChatGPT
          'ChatGPT-User',
          'OAI-SearchBot',
          'Google-Extended',     // Gemini / Google AI features
          'PerplexityBot',
          'Perplexity-User',
          'ClaudeBot',           // Anthropic
          'anthropic-ai',
          'Claude-User',
          'Applebot',
          'Applebot-Extended',
          'CCBot',               // Common Crawl — feeds many AI training sets
        ],
        allow: '/',
        disallow: DISALLOWED,
      },
      // Default for everything else
      {
        userAgent: '*',
        allow: '/',
        disallow: DISALLOWED,
      },
    ],
    // Campaign landing pages that asked to be indexed have their own sitemap, built when it is read.
    sitemap: [`${SITE_URL}/sitemap.xml`, `${SITE_URL}/c/sitemap.xml`],
  };
}
