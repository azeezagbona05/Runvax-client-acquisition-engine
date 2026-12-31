import { withSentryConfig } from '@sentry/nextjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // A second dev server needs its own build folder (NEXT_DIST_DIR=.next-3001), otherwise two servers corrupt one another's cache. Unset = normal.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The settings menu is drawn in the browser, so it needs to know whether AI assistant connections are on.
  env: { NEXT_PUBLIC_MCP_CONNECTIONS: process.env.MCP_CONNECTIONS ?? '' },
  compress: true,
  poweredByHeader: false,
  images: {
    // No AVIF until Next.js is upgraded past the image-optimizer advisories (GHSA-2xp9-vwfh-vxw4). Do not add remotePatterns
    // or dangerouslyAllowSVG either: today only the app's own files can be optimized.
    formats: ['image/webp'],
    minimumCacheTTL: 86400,
  },
  i18n: undefined,
  // The earlier home-page preview; the public home is now at `/`.
  async redirects() {
    return [{ source: '/home-new', destination: '/', permanent: false }];
  },
  reactStrictMode: true,
  async headers() {
    const base = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    ];
    return [
      { source: '/:path*', headers: base },
      // Nobody else may frame the app (clickjacking). The embeddable form (/embed) and hosted campaign pages (/c) are meant to be framed.
      { source: '/((?!embed/|c/).*)', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }, { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" }] },
    ];
  },
  experimental: {
    // Nova reads the keyword plan and existing posts from disk at run time.
    outputFileTracingIncludes: { '/api/cron/generate-post': ['./content/blog/**'], '/api/growth/overview': ['./content/blog/**'] },
  },
};

export default withSentryConfig(nextConfig, {
  // Only upload source maps when SENTRY_AUTH_TOKEN is set (production builds)
  silent: !process.env.SENTRY_AUTH_TOKEN,
  disableServerWebpackPlugin: !process.env.SENTRY_AUTH_TOKEN,
  disableClientWebpackPlugin: !process.env.SENTRY_AUTH_TOKEN,
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
});
