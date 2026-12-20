import { describe, it, expect } from 'vitest';
import { canonicalize, pageKey, urlHash, isReadablePage, isExcluded, facetOfUrl } from '@/lib/knowledge/discovery/urls';
import { parseSitemap, collectSitemapUrls } from '@/lib/knowledge/discovery/sitemap';
import { fakeWeb } from '../helpers/fakeSite';

const c = (s: string) => canonicalize(s)!;

describe('canonicalize', () => {
  it('removes fragments, tracking parameters, trailing slashes and index files, and sorts the rest', () => {
    expect(c('https://Acme.com/about/?utm_source=x&b=2&a=1&fbclid=z#team').href).toBe('https://acme.com/about?a=1&b=2');
    expect(c('https://acme.com/index.html').href).toBe('https://acme.com/');
    expect(c('https://acme.com:443/contact/').href).toBe('https://acme.com/contact');
  });
  it('treats http/https and www/non-www as one page, but different paths as different pages', () => {
    expect(urlHash(c('http://www.acme.com/about'))).toBe(urlHash(c('https://acme.com/about/')));
    expect(urlHash(c('https://acme.com/about'))).not.toBe(urlHash(c('https://acme.com/contact')));
    expect(pageKey(c('https://www.acme.com/a?x=1'))).toBe('acme.com/a?x=1');
  });
  it('rejects anything that is not http(s)', () => {
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://acme.com/x', 'data:text/html,hi', 'not a url']) expect(canonicalize(bad)).toBeNull();
  });
  it('resolves relative links against a base', () => { expect(canonicalize('../services', 'https://acme.com/a/b/')!.href).toBe('https://acme.com/a/services'); });
});

describe('what is worth reading', () => {
  it('skips files, logins, baskets and admin areas', () => {
    for (const p of ['/brochure.pdf', '/logo.png', '/wp-admin/', '/login', '/my-account/orders', '/cart', '/checkout', '/feed', '/wp-json/x']) expect(isReadablePage(new URL(`https://acme.com${p}`))).toBe(false);
    for (const p of ['/', '/about', '/services/whitening', '/contact-us', '/faq']) expect(isReadablePage(new URL(`https://acme.com${p}`))).toBe(true);
  });
  it('ranks business pages above blog posts and guesses what a page is about', () => {
    expect(facetOfUrl(new URL('https://a.com/contact')).facet).toBe('contact');
    expect(facetOfUrl(new URL('https://a.com/pricing')).facet).toBe('pricing');
    expect(facetOfUrl(new URL('https://a.com/our-services/implants')).facet).toBe('service');
    expect(facetOfUrl(new URL('https://a.com/blog/ten-tips')).priority).toBeLessThan(facetOfUrl(new URL('https://a.com/about')).priority);
  });
  it('honours owner exclusions', () => {
    const ex = ['/blog/*', '/careers', 'https://acme.com/private-offer'];
    expect(isExcluded(new URL('https://acme.com/blog/x'), ex)).toBe(true);
    expect(isExcluded(new URL('https://acme.com/careers/dentist'), ex)).toBe(true);
    expect(isExcluded(new URL('https://acme.com/careers-advice'), ex)).toBe(false);
    expect(isExcluded(new URL('https://www.acme.com/private-offer/'), ex)).toBe(true);
    expect(isExcluded(new URL('https://acme.com/about'), ex)).toBe(false);
  });
});

describe('sitemaps', () => {
  it('parses a urlset with dates, CDATA and entities', () => {
    const p = parseSitemap('<urlset><url><loc>https://acme.com/a?x=1&amp;y=2</loc><lastmod>2026-11-02</lastmod></url><url><loc><![CDATA[https://acme.com/b]]></loc></url></urlset>');
    expect(p.kind).toBe('urlset');
    expect(p.entries.map((e) => e.url)).toEqual(['https://acme.com/a?x=1&y=2', 'https://acme.com/b']);
    expect(p.entries[0].lastmod?.toISOString().slice(0, 10)).toBe('2026-11-02');
    expect(p.entries[1].lastmod).toBeNull();
  });
  it('never expands entities or reads external entities (no XXE)', () => {
    const xml = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd"><!ENTITY big "AAAA">]><urlset><url><loc>https://acme.com/&xxe;&big;</loc></url></urlset>';
    const p = parseSitemap(xml);
    expect(p.entries[0].url).toBe('https://acme.com/&xxe;&big;'); // left as written: nothing was expanded or read
  });
  it('follows a sitemap index, keeps only readable same-site pages, and skips .gz', async () => {
    const w = fakeWeb({ pages: {
      'https://acme.com/sitemap_index.xml': '<sitemapindex><sitemap><loc>https://acme.com/s1.xml</loc></sitemap><sitemap><loc>https://acme.com/s2.xml.gz</loc></sitemap><sitemap><loc>https://evil.example.org/s3.xml</loc></sitemap></sitemapindex>',
      'https://acme.com/s1.xml': '<urlset><url><loc>https://acme.com/about</loc></url><url><loc>https://other-site.net/x</loc></url><url><loc>https://acme.com/login</loc></url><url><loc>https://acme.com/menu.pdf</loc></url></urlset>',
    } });
    const r = await collectSitemapUrls(['https://acme.com/sitemap_index.xml'], { site: new URL('https://acme.com'), deps: w.deps, userAgent: 'T' });
    expect(r.entries.map((e) => e.url)).toEqual(['https://acme.com/about']);
    expect(r.notes.join()).toMatch(/compressed/);
    expect(w.requests.some((q) => q.url.includes('evil.example.org'))).toBe(false);
  });
  it('limits how deep an index can nest', async () => {
    const pages: Record<string, string> = {};
    for (let i = 0; i < 6; i++) pages[`https://acme.com/i${i}.xml`] = `<sitemapindex><sitemap><loc>https://acme.com/i${i + 1}.xml</loc></sitemap></sitemapindex>`;
    pages['https://acme.com/i6.xml'] = '<urlset><url><loc>https://acme.com/deep</loc></url></urlset>';
    const w = fakeWeb({ pages });
    const r = await collectSitemapUrls(['https://acme.com/i0.xml'], { site: new URL('https://acme.com'), deps: w.deps, userAgent: 'T' });
    expect(r.entries).toEqual([]);
    expect(w.requests.length).toBeLessThanOrEqual(4);
  });
});
