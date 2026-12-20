import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns';
import { BlockedAddressError, choosePublicAddress } from '@/lib/acquisition/web/ssrf';
import { assertFetchableUrl, sameSite } from '@/lib/acquisition/web/url';

/**
 * The only way website knowledge discovery reads the network.
 *
 *  - Every hop (the start URL and each redirect) passes the same URL rules: http/https, ports 80/443, no credentials, a public hostname.
 *  - Each hop resolves the name once, refuses unless EVERY address is public, then pins the socket to the address that was checked,
 *    so a second (rebinding) DNS answer can never redirect the connection.
 *  - Redirects must stay on the same site (registrable domain). At most 3. Size and time are capped, and only text types are read.
 *  - Only a User-Agent, Accept and (for revalidation) If-None-Match / If-Modified-Since are sent: no cookies, no credentials.
 *  - Nothing is executed. The body is returned as text.
 * `deps` is injectable so tests (and a later rendering service) can replace the transport; the live transport is the default.
 */
export const REQUEST_TIMEOUT_MS = 8000;
export const PAGE_MAX_BYTES = 1.5 * 1024 * 1024;
export const SITEMAP_MAX_BYTES = 3 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
export const MAX_RETRIES = 2;

export interface TransportRequest { url: URL; address: string; userAgent: string; timeoutMs: number; maxBytes: number; headers: Record<string, string> }
export interface TransportResponse { status: number; headers: Record<string, string | undefined>; body: string; truncated: boolean }
export interface HttpDeps {
  transport: (req: TransportRequest) => Promise<TransportResponse>;
  resolve: (hostname: string) => Promise<string[]>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

/** Node calls this instead of DNS, so the socket can only reach the address that passed the public-address check. */
export function pinnedLookup(address: string) {
  const family = net.isIP(address);
  return (_host: string, opts: { all?: boolean } | undefined, cb: (...a: unknown[]) => void) => (opts?.all ? cb(null, [{ address, family }]) : cb(null, address, family));
}

const liveTransport: HttpDeps['transport'] = (req) => new Promise((resolve, reject) => {
  const mod = req.url.protocol === 'https:' ? https : http;
  const r = mod.request({
    host: req.url.hostname, port: req.url.port || (req.url.protocol === 'https:' ? 443 : 80), path: `${req.url.pathname}${req.url.search}`,
    method: 'GET', servername: req.url.hostname, lookup: pinnedLookup(req.address),
    headers: { 'User-Agent': req.userAgent, 'Accept-Encoding': 'identity', ...req.headers },
  } as http.RequestOptions, (res) => {
    const chunks: Buffer[] = []; let size = 0; let truncated = false; let finished = false;
    const done = () => { if (finished) return; finished = true; resolve({ status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v])), body: Buffer.concat(chunks).toString('utf8'), truncated }); };
    res.on('data', (c: Buffer) => { size += c.length; if (size > req.maxBytes) { truncated = true; res.destroy(); return; } chunks.push(c); });
    res.on('end', done); res.on('close', done);
  });
  const hard = setTimeout(() => r.destroy(new Error('timeout')), req.timeoutMs);
  r.on('error', (e) => { clearTimeout(hard); reject(e); });
  r.on('close', () => clearTimeout(hard));
  r.end();
});

export const LIVE_HTTP: HttpDeps = {
  transport: liveTransport,
  resolve: async (host) => (net.isIP(host) ? [host] : (await dns.promises.lookup(host, { all: true, verbatim: true })).map((r) => r.address)),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
};

export type FetchKind = 'ok' | 'not_modified' | 'http_error' | 'blocked' | 'timeout' | 'error' | 'too_large' | 'not_text' | 'offsite_redirect' | 'invalid_redirect' | 'too_many_redirects';
export interface FetchResult {
  kind: FetchKind; url: string; finalUrl: string | null; status: number | null;
  headers: Record<string, string | undefined>; body: string | null; retryAfterMs?: number;
}
export interface FetchOptions {
  /** The site being read. Redirects may not leave it. */
  site: URL; deps: HttpDeps; userAgent: string;
  /** Content types that may be read; anything else is `not_text`. */
  types: RegExp; maxBytes?: number; timeoutMs?: number; retries?: number;
  conditional?: { etag?: string | null; lastModified?: string | null };
  /** Awaited before every request, so one caller can hold itself to a polite rate across pages. */
  pace?: () => Promise<void>;
}
export const HTML_TYPES = /text\/html|application\/xhtml\+xml/i;
export const TEXT_TYPES = /text\/|application\/xml|application\/(?:rss|atom)\+xml/i;

const empty = (kind: FetchKind, url: string, finalUrl: string | null = null, status: number | null = null, extra: Partial<FetchResult> = {}): FetchResult => ({ kind, url, finalUrl, status, headers: {}, body: null, ...extra });
const retryAfter = (h: string | undefined): number | undefined => { const n = Number(h); return Number.isFinite(n) && n >= 0 ? Math.min(n, 3600) * 1000 : undefined; };

async function once(start: URL, o: FetchOptions): Promise<FetchResult> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try { assertFetchableUrl(current); } catch { return empty(hop === 0 ? 'blocked' : 'invalid_redirect', start.href, current.href); }
    if (!sameSite(current, o.site)) return empty('offsite_redirect', start.href, current.href);
    let address: string;
    try { address = choosePublicAddress(await o.deps.resolve(current.hostname)); }
    catch (e) { return empty(e instanceof BlockedAddressError ? 'blocked' : 'error', start.href, current.href); }
    await o.pace?.();
    const headers: Record<string, string> = { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8' };
    if (o.conditional?.etag) headers['If-None-Match'] = o.conditional.etag;
    if (o.conditional?.lastModified) headers['If-Modified-Since'] = o.conditional.lastModified;
    let res: TransportResponse;
    try { res = await o.deps.transport({ url: current, address, userAgent: o.userAgent, timeoutMs: o.timeoutMs ?? REQUEST_TIMEOUT_MS, maxBytes: o.maxBytes ?? PAGE_MAX_BYTES, headers }); }
    catch (e) { return empty(/timeout|timed out|ETIMEDOUT/i.test(String((e as Error)?.message ?? e)) ? 'timeout' : 'error', start.href, current.href); }
    if (res.status >= 300 && res.status < 400 && res.status !== 304 && res.headers.location) {
      try { current = new URL(res.headers.location, current); } catch { return empty('invalid_redirect', start.href, current.href, res.status); }
      continue;
    }
    const base = { url: start.href, finalUrl: current.href, status: res.status, headers: res.headers };
    if (res.status === 304) return { kind: 'not_modified', ...base, body: null };
    if (res.truncated) return { kind: 'too_large', ...base, body: null };
    if (res.status < 200 || res.status >= 300) return { kind: 'http_error', ...base, body: null, retryAfterMs: retryAfter(res.headers['retry-after']) };
    if (!o.types.test(res.headers['content-type'] ?? '')) return { kind: 'not_text', ...base, body: null };
    return { kind: 'ok', ...base, body: res.body };
  }
  return empty('too_many_redirects', start.href);
}

/** Fetches one URL under the rules above. Retries timeouts, network errors and 5xx twice with backoff; never retries a 4xx (a 429 reports its Retry-After instead). */
export async function politeFetch(raw: string | URL, o: FetchOptions): Promise<FetchResult> {
  let start: URL; try { start = typeof raw === 'string' ? new URL(raw) : raw; } catch { return empty('blocked', String(raw)); }
  const retries = o.retries ?? MAX_RETRIES;
  let r = await once(start, o);
  for (let n = 0; n < retries && (r.kind === 'timeout' || r.kind === 'error' || (r.kind === 'http_error' && (r.status ?? 0) >= 500)); n++) {
    await o.deps.sleep(500 * 2 ** n);
    r = await once(start, o);
  }
  return r;
}

/** Keeps requests at least `ms` apart. */
export function pacer(deps: Pick<HttpDeps, 'sleep' | 'now'>, ms: () => number): () => Promise<void> {
  let last = -Infinity;
  return async () => { const wait = last + ms() - deps.now(); if (wait > 0) await deps.sleep(wait); last = deps.now(); };
}
