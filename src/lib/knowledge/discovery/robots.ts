import { isAllowed, parseRobots, robotsFromStatus, type RobotsRules } from '@/lib/acquisition/web/robots';
import { politeFetch, TEXT_TYPES, type FetchOptions } from './http';

/** The robots.txt token for this crawler (matched case-insensitively against `User-agent:` lines; "*" applies when it isn't named). */
export const KNOWLEDGE_BOT_TOKEN = 'runvaxknowledgebot';
export const DEFAULT_DELAY_MS = 1000;

export interface SiteRobots { rules: RobotsRules; sitemaps: string[]; delayMs: number; note?: string }

/** Reads robots.txt. A missing file (404/410) allows everything; anything unreadable (401/403/429/5xx, timeout) means: do not crawl. */
export async function loadRobots(origin: URL, o: Omit<FetchOptions, 'types'>): Promise<SiteRobots> {
  const r = await politeFetch(new URL('/robots.txt', origin), { ...o, types: TEXT_TYPES, maxBytes: 512 * 1024 });
  const ok = r.kind === 'ok';
  const rules = ok ? parseRobots(r.body ?? '', KNOWLEDGE_BOT_TOKEN) : robotsFromStatus(r.kind === 'http_error' ? r.status : r.kind === 'not_text' ? 404 : null, null);
  const body = ok ? r.body ?? '' : '';
  const sitemaps = Array.from(body.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)).map((m) => m[1]).slice(0, 10);
  // parseRobots floors the delay at 2s; with no Crawl-delay line we use our own 1s default instead.
  const explicit = ok && /^\s*crawl-delay\s*:/im.test(body);
  const delayMs = explicit ? rules.crawlDelayMs : DEFAULT_DELAY_MS;
  const note = rules.status === 'disallow_all' ? (r.kind === 'http_error' || r.kind === 'ok' ? `The site's robots.txt could not be used (${r.status ?? 'no answer'}), so RUNVAX did not read it.` : 'The site did not answer for robots.txt, so RUNVAX did not read it.') : undefined;
  return { rules, sitemaps, delayMs, note };
}

export const robotsAllows = (robots: SiteRobots, u: URL) => isAllowed(robots.rules, `${u.pathname}${u.search}`);
