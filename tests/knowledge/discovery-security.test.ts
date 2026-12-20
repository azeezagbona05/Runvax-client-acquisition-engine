import { describe, it, expect } from 'vitest';
import { politeFetch, HTML_TYPES, MAX_REDIRECTS } from '@/lib/knowledge/discovery/http';
import { discoverSite } from '@/lib/knowledge/discovery/discover';
import { fakeWeb, html, lorem } from '../helpers/fakeSite';

const site = new URL('https://acme-dental.com');
const opts = (deps: ReturnType<typeof fakeWeb>['deps']) => ({ site, deps, userAgent: 'T', types: HTML_TYPES, retries: 0 });

describe('SSRF and address safety', () => {
  const privateAddrs = ['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.5', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::5', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:c0a8:101::1'];
  it.each(privateAddrs)('never connects when the host resolves to %s', async (addr) => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/': html('x', lorem) }, addresses: { 'acme-dental.com': [addr] } });
    const r = await politeFetch('https://acme-dental.com/', opts(w.deps));
    expect(r.kind).toBe('blocked'); expect(w.requests).toHaveLength(0);
  });
  it('refuses a host that resolves to a mix of public and private addresses', async () => {
    const w = fakeWeb({ pages: {}, addresses: { 'acme-dental.com': ['93.184.216.34', '10.0.0.1'] } });
    expect((await politeFetch('https://acme-dental.com/', opts(w.deps))).kind).toBe('blocked'); expect(w.requests).toHaveLength(0);
  });
  it.each(['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://user:pw@acme-dental.com/', 'https://acme-dental.com:8443/', 'http://2130706433/', 'ftp://acme-dental.com/'])('rejects %s before any DNS or request', async (u) => {
    const w = fakeWeb({ pages: {} });
    const r = await politeFetch(u, opts(w.deps));
    expect(r.kind).toBe('blocked'); expect(w.requests).toHaveLength(0); expect(w.resolved).toHaveLength(0);
  });
  it('pins the connection to the address that was checked', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/': html('x', lorem) }, addresses: { 'acme-dental.com': ['93.184.216.34'] } });
    await politeFetch('https://acme-dental.com/', opts(w.deps));
    expect(w.requests[0].address).toBe('93.184.216.34');
    expect(w.resolved).toEqual(['acme-dental.com']); // resolved once; the transport is told which address to use, never the name alone
  });
});

describe('redirects', () => {
  it('follows a same-site redirect, re-checking the destination', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/old': { status: 301, headers: { location: 'https://www.acme-dental.com/new' } }, 'https://www.acme-dental.com/new': html('New', lorem) } });
    const r = await politeFetch('https://acme-dental.com/old', opts(w.deps));
    expect(r.kind).toBe('ok'); expect(r.finalUrl).toBe('https://www.acme-dental.com/new'); expect(w.resolved).toEqual(['acme-dental.com', 'www.acme-dental.com']);
  });
  it('refuses a redirect to another website', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/x': { status: 302, headers: { location: 'https://evil-site.org/steal' } } } });
    const r = await politeFetch('https://acme-dental.com/x', opts(w.deps));
    expect(r.kind).toBe('offsite_redirect'); expect(w.requests.map((q) => q.url)).toEqual(['https://acme-dental.com/x']);
  });
  it.each(['http://169.254.169.254/latest', 'http://localhost/admin', 'http://10.0.0.5/', 'file:///etc/passwd', 'https://acme-dental.com:22/'])('refuses a redirect to %s', async (to) => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/x': { status: 302, headers: { location: to } } } });
    const r = await politeFetch('https://acme-dental.com/x', opts(w.deps));
    expect(['invalid_redirect', 'offsite_redirect', 'blocked']).toContain(r.kind); expect(w.requests).toHaveLength(1);
  });
  it('refuses a same-site name that rebinds to a private address on the redirect hop', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/x': { status: 302, headers: { location: 'https://internal.acme-dental.com/' } } }, addresses: { 'internal.acme-dental.com': ['10.0.0.8'] } });
    const r = await politeFetch('https://acme-dental.com/x', opts(w.deps));
    expect(r.kind).toBe('blocked'); expect(w.requests).toHaveLength(1);
  });
  it('stops redirect loops', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/a': { status: 302, headers: { location: '/b' } }, 'https://acme-dental.com/b': { status: 302, headers: { location: '/a' } } } });
    const r = await politeFetch('https://acme-dental.com/a', opts(w.deps));
    expect(r.kind).toBe('too_many_redirects'); expect(w.requests.length).toBe(MAX_REDIRECTS + 1);
  });
});

describe('what is sent and what is read', () => {
  it('sends only identification headers: no cookies, no credentials', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/': html('x', lorem) } });
    await politeFetch('https://acme-dental.com/', opts(w.deps));
    const keys = Object.keys(w.requests[0].headers).map((k) => k.toLowerCase());
    expect(keys.every((k) => ['accept', 'if-none-match', 'if-modified-since'].includes(k))).toBe(true);
  });
  it('refuses oversized, non-text and binary responses, and never retries a 4xx', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/big': { truncated: true, body: 'x' }, 'https://acme-dental.com/pic': { headers: { 'content-type': 'image/png' }, body: 'PNG' }, 'https://acme-dental.com/gone': { status: 404 } } });
    expect((await politeFetch('https://acme-dental.com/big', { ...opts(w.deps), retries: 2 })).kind).toBe('too_large');
    expect((await politeFetch('https://acme-dental.com/pic', opts(w.deps))).kind).toBe('not_text');
    const g = await politeFetch('https://acme-dental.com/gone', { ...opts(w.deps), retries: 2 });
    expect(g.kind).toBe('http_error'); expect(w.requests.filter((q) => q.url.endsWith('/gone'))).toHaveLength(1);
  });
  it('retries a 503 with backoff, then succeeds', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/': html('x', lorem) }, failTimes: { 'https://acme-dental.com/': 2 } });
    const r = await politeFetch('https://acme-dental.com/', { ...opts(w.deps), retries: 2 });
    expect(r.kind).toBe('ok'); expect(w.sleeps).toEqual([500, 1000]);
  });
  it('gives up after the retries and reports the failure', async () => {
    const w = fakeWeb({ pages: {}, failTimes: { 'https://acme-dental.com/': 99 } });
    const r = await politeFetch('https://acme-dental.com/', { ...opts(w.deps), retries: 2 });
    expect(r.kind).toBe('http_error'); expect(r.status).toBe(503); expect(w.requests).toHaveLength(3);
  });
  it('reports a 429 Retry-After without retrying into it', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/': { status: 429, headers: { 'retry-after': '120' } } } });
    const r = await politeFetch('https://acme-dental.com/', { ...opts(w.deps), retries: 2 });
    expect(r.retryAfterMs).toBe(120_000); expect(w.requests).toHaveLength(1);
  });
  it('sends If-None-Match to revalidate and reports not_modified', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/': { status: 304 } } });
    const r = await politeFetch('https://acme-dental.com/', { ...opts(w.deps), conditional: { etag: '"abc"' } });
    expect(r.kind).toBe('not_modified'); expect(w.requests[0].headers['If-None-Match']).toBe('"abc"');
  });
});

describe('discoverSite refuses unsafe starts and respects robots.txt', () => {
  it('rejects non-public start URLs', async () => {
    for (const u of ['http://127.0.0.1', 'localhost', '192.168.0.1', 'https://intranet.local', 'javascript:alert(1)', '']) {
      const w = fakeWeb({ pages: {} });
      const d = await discoverSite({ siteUrl: u, deps: w.deps });
      expect(d.status).toBe('invalid_url'); expect(w.requests).toHaveLength(0);
    }
  });
  it.each([401, 403, 429, 500])('does not crawl when robots.txt answers %i', async (code) => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/robots.txt': { status: code, body: '' }, 'https://acme-dental.com/': html('x', lorem) } });
    const d = await discoverSite({ siteUrl: 'acme-dental.com', deps: w.deps });
    expect(d.status).toBe('robots_disallowed'); expect(w.requests.every((q) => q.url.endsWith('/robots.txt'))).toBe(true);
  });
  it('crawls normally when robots.txt does not exist', async () => {
    const w = fakeWeb({ pages: { 'https://acme-dental.com/': html('Acme', lorem) } });
    expect((await discoverSite({ siteUrl: 'acme-dental.com', deps: w.deps })).status).toBe('ok');
  });
  it('obeys "Disallow: /" for everyone, but a group naming us wins', async () => {
    const all = fakeWeb({ pages: { 'https://acme-dental.com/robots.txt': 'User-agent: *\nDisallow: /', 'https://acme-dental.com/': html('x', lorem) } });
    expect((await discoverSite({ siteUrl: 'acme-dental.com', deps: all.deps })).status).toBe('robots_disallowed');
    const named = fakeWeb({ pages: { 'https://acme-dental.com/robots.txt': 'User-agent: *\nDisallow: /\n\nUser-agent: RunvaxKnowledgeBot\nAllow: /', 'https://acme-dental.com/': html('x', lorem) } });
    expect((await discoverSite({ siteUrl: 'acme-dental.com', deps: named.deps })).status).toBe('ok');
  });
});
