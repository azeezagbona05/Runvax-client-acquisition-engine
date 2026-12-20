import { createHash } from 'node:crypto';
import { registrableDomain } from '@/lib/acquisition/web/url';

/**
 * URL handling for website knowledge discovery: one canonical form per page, which pages are worth reading, and what they are about.
 * Pure functions, no network.
 */

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|_ga|ref_src)$/i;
const NOT_A_PAGE = /\.(jpe?g|png|gif|svg|webp|avif|ico|bmp|css|js|mjs|json|xml|rss|atom|pdf|zip|gz|tar|rar|mp4|mov|webm|mp3|wav|woff2?|ttf|eot|docx?|xlsx?|pptx?|csv|txt|apk|dmg|exe)$/i;
/** Pages behind a login or a basket are not public business information, whatever the site's robots.txt says. */
const PRIVATE_PATH = /(^|\/)(wp-admin|wp-login\.php|wp-json|xmlrpc\.php|cgi-bin|login|log-in|signin|sign-in|logout|account|my-account|cart|basket|checkout|admin|dashboard|feed)(\/|$)/i;
const INDEX_FILE = /\/(index|default)\.(html?|php|aspx?)$/i;

/** Normalises a URL: no fragment, no tracking parameters, sorted query, no default port, no trailing slash, no index file. Null if not an http(s) URL. */
export function canonicalize(raw: string | URL, base?: string | URL): URL | null {
  let u: URL;
  try { u = raw instanceof URL ? new URL(raw.href) : new URL(raw, base); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.hash = ''; u.username = ''; u.password = '';
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = '';
  const keep = Array.from(u.searchParams.entries()).filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = '';
  for (const [k, v] of keep) u.searchParams.append(k, v);
  let path = u.pathname.replace(INDEX_FILE, '/').replace(/\/{2,}/g, '/');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  u.pathname = path;
  return u;
}

/** The identity of a page for de-duplication: scheme-less, "www."-less, so http/https and www/non-www are one page. */
export function pageKey(u: URL): string {
  return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname}${u.search}`;
}
export const urlHash = (u: URL): string => createHash('sha256').update(pageKey(u)).digest('hex');
export const contentHash = (text: string): string => createHash('sha256').update(text).digest('hex');

/** True when the URL is the kind of page we would read at all (not a file, a login, a basket). */
export function isReadablePage(u: URL): boolean {
  if (NOT_A_PAGE.test(u.pathname)) return false;
  if (PRIVATE_PATH.test(u.pathname)) return false;
  return u.href.length <= 900;
}

export type Facet = 'service' | 'pricing' | 'hours' | 'contact' | 'location' | 'policy' | 'faq' | 'team' | 'booking' | 'general';

// Matched against whole words of the path ("our-services/implants" -> our, services, implants), so "plan" never matches inside "implants".
const FACETS: Array<{ facet: Facet; priority: number; word: RegExp }> = [
  { facet: 'contact', priority: 90, word: /^(?:contact|contacts|reach|enquiry|enquiries|inquiry|inquiries)$/i },
  { facet: 'pricing', priority: 85, word: /^(?:price|prices|pricing|fee|fees|rate|rates|cost|costs|package|packages|plan|plans|tariff|tariffs|membership|memberships)$/i },
  { facet: 'service', priority: 80, word: /^(?:service|services|treatment|treatments|product|products|solution|solutions|offering|offerings|menu|shop|store|catalog|catalogue)$/i },
  { facet: 'hours', priority: 78, word: /^(?:hours|opening|timetable|schedule)$/i },
  { facet: 'location', priority: 76, word: /^(?:location|locations|directions|branches|branch|clinics|clinic|visit|address|find)$/i },
  { facet: 'booking', priority: 74, word: /^(?:book|booking|bookings|appointment|appointments|reservation|reservations|reserve|consultation|consult)$/i },
  { facet: 'faq', priority: 70, word: /^(?:faq|faqs|questions|help|support)$/i },
  { facet: 'policy', priority: 60, word: /^(?:policy|policies|terms|privacy|refund|refunds|returns|return|cancellation|shipping|delivery|warranty|insurance)$/i },
  { facet: 'team', priority: 55, word: /^(?:about|team|staff|story|doctors|doctor|people|meet)$/i },
];

/** A guess from the URL alone, used to read the useful pages first. The page's content decides later. */
export function facetOfUrl(u: URL): { facet: Facet; priority: number } {
  if (u.pathname === '/' || u.pathname === '') return { facet: 'general', priority: 100 };
  const words = u.pathname.split(/[/_\-.]+/).filter(Boolean);
  if (/\/(blog|news|articles?|posts?|press|journal|category|tag|author)(\/|$)/i.test(u.pathname)) return { facet: 'general', priority: 5 };
  for (const f of FACETS) if (words.some((w) => f.word.test(w))) return { facet: f.facet, priority: f.priority };
  return { facet: 'general', priority: 20 - Math.min(10, u.pathname.split('/').length) };
}

/** Owner-set exclusions: "/blog/*", "/careers", a full URL. A trailing * (or a bare path) matches that prefix. */
export function isExcluded(u: URL, patterns: string[]): boolean {
  const cu = canonicalize(u) ?? u; const path = cu.pathname + cu.search;
  return patterns.some((raw) => {
    const p = raw.trim(); if (!p) return false;
    if (/^https?:\/\//i.test(p)) { const c = canonicalize(p); return !!c && pageKey(c) === pageKey(cu); }
    const prefix = p.replace(/\*+$/, '');
    return p.endsWith('*') ? path.startsWith(prefix) : path === prefix || path.startsWith(`${prefix.replace(/\/$/, '')}/`);
  });
}

export const sameRegistrable = (a: URL, b: URL): boolean => registrableDomain(a.hostname) === registrableDomain(b.hostname);
