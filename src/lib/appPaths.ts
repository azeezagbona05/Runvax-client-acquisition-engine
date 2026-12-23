/**
 * RUNVAX 2.0 lives in src/app/client-acquisition, but the address bar shows plain paths: `/` is the 2.0 home and `/leads` is
 * `/client-acquisition/leads`. The middleware rewrites the short path to the real one and redirects the prefixed one to the short one.
 * Pure functions, so the middleware, the menus and the tests all agree.
 */
export const APP_PREFIX = '/client-acquisition';

/**
 * Areas that may be reached without the prefix. `crm` and `campaign-studio` are left out on purpose: a different page already owns
 * those short paths (the CRM app, the campaign-studio marketing page), so their 2.0 pages keep the prefix.
 */
export const APP_SECTIONS = [
  'activity', 'agents', 'appointments', 'automation', 'campaign-agents', 'campaigns', 'career', 'channels', 'find', 'help', 'inbox',
  'integrations', 'leads', 'lists', 'overview', 'receptionist', 'results', 'settings', 'studio', 'templates', 'visibility',
] as const;

/** Short paths that already belong to a public page, so a signed-out visitor still gets that page there. */
const PUBLIC_WHEN_SIGNED_OUT = new Set<string>(['find', 'settings']);

const first = (p: string) => p.split('/')[1] ?? '';
const isSection = (s: string) => (APP_SECTIONS as readonly string[]).includes(s);

/** `/client-acquisition/leads/5` -> `/leads/5`, `/client-acquisition` -> `/`. Null when this path keeps its prefix. */
export function shortPath(pathname: string, signedIn: boolean): string | null {
  if (pathname === APP_PREFIX || pathname === `${APP_PREFIX}/`) return signedIn ? '/' : null;
  if (!pathname.startsWith(`${APP_PREFIX}/`)) return null;
  const rest = pathname.slice(APP_PREFIX.length);
  const s = first(rest);
  if (!isSection(s)) return null;
  if (!signedIn && PUBLIC_WHEN_SIGNED_OUT.has(s)) return null;
  return rest;
}

/** `/leads/5` -> `/client-acquisition/leads/5`; `/` -> `/client-acquisition` for someone signed in. Null when the path is not a 2.0 page. */
export function realPath(pathname: string, signedIn: boolean): string | null {
  if (pathname === '/') return signedIn ? APP_PREFIX : null;
  const s = first(pathname);
  if (!isSection(s)) return null;
  if (!signedIn && PUBLIC_WHEN_SIGNED_OUT.has(s)) return null;
  return `${APP_PREFIX}${pathname}`;
}

/** Whether a path is one of the 2.0 addresses (short or prefixed), so the middleware only reads the session when it has to. */
export function touchesApp(pathname: string): boolean {
  return pathname === '/' || pathname === APP_PREFIX || pathname.startsWith(`${APP_PREFIX}/`) || isSection(first(pathname));
}

/** The first segments the middleware must look at (the matcher cannot be built from a function). */
export const APP_MATCHERS = ['/', APP_PREFIX, `${APP_PREFIX}/:path*`, ...APP_SECTIONS.flatMap((s) => [`/${s}`, `/${s}/:path*`])];
