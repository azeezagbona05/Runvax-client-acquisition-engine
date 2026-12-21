if (!process.env.NEXT_PUBLIC_SITE_URL && process.env.NODE_ENV === 'production') {
  console.error(
    '[SEO] WARNING: NEXT_PUBLIC_SITE_URL is not set. ' +
    'All canonical URLs, sitemap entries, and OG tags will point to localhost:3000 in production. ' +
    'Set this env var on your host immediately.'
  );
}

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/$/, '');

export const SITE_NAME = 'Runvax';

// Official positioning (owner brief, 2026-12-21). One source for the site metadata, schema, llms.txt and product pages.
export const BRAND = 'RUNVAX';
export const TAGLINE = 'AI Agents That Help Your Business Grow.';
export const TAGLINE_ALT = 'Find. Attract. Convert. Grow.';
export const SHORT_DESCRIPTION =
  'RUNVAX is an AI-powered customer acquisition platform that helps businesses find prospects, attract customers, engage enquiries and convert them into paying customers using specialised AI agents.';

// ≤160 chars — the homepage meta description
export const SITE_DESCRIPTION =
  'Find prospects, attract customers and convert enquiries with RUNVAX. Deploy specialised AI agents for lead generation, marketing, customer engagement and business growth.';

export const HOME_TITLE = 'RUNVAX | AI Agents for Customer Acquisition and Business Growth';

/** Absolute URL for a path on the production domain. */
export const abs = (path: string) => `${SITE_URL}${path === '/' ? '' : path}`;
