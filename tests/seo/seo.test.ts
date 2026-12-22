import { describe, it, expect } from 'vitest';
import { parsePage } from '@/lib/seo/parse';
import { analyze, fingerprint, CANNOT_SEE, type AuditPage, type SiteFacts } from '@/lib/seo/analyze';
import { classifyIntent, kindOf, cleanPhrase, topicFromKeyword, COMPETITION_NOTE } from '@/lib/seo/keywords';

const SITE = 'https://shop.example';
const body = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const page = (path: string, html: string) => parsePage(html, SITE + path);
const good = (path: string, extra = '') => page(path, `<html lang="en"><head><title>A good descriptive page title for ${path}</title><meta name="description" content="${'A helpful description of this page that is long enough to be useful to a reader. '.repeat(1)}"><meta name="viewport" content="width=device-width"><link rel="canonical" href="${SITE}${path}"></head><body><h1>Heading ${path}</h1><p>${body(400)}</p>${extra}</body></html>`);
const ap = (path: string, f: ReturnType<typeof parsePage>, o: Partial<AuditPage> = {}): AuditPage => ({ url: SITE + path, status: 'ok', httpStatus: 200, inSitemap: true, facts: f, ...o });
const site = (o: Partial<SiteFacts> = {}): SiteFacts => ({ siteUrl: SITE, finalSiteUrl: SITE, robots: { found: true, blocksAll: false, sitemaps: [SITE + '/sitemap.xml'] }, sitemap: { found: true, urls: 3 }, linkChecks: {}, ...o });
const codes = (a: ReturnType<typeof analyze>) => a.issues.map((i) => i.code);

describe('parsePage', () => {
  it('reads the facts a search engine reads', () => {
    const f = page('/a', `<html lang="en"><head><title> Hello  World </title><meta name="description" content="Desc"><meta name="robots" content="noindex,follow"><link rel="canonical" href="/a"></head><body><h1>One</h1><h2>Two</h2><img src="a.png"><img src="b.png" alt="b"><a href="/x">x</a><a href="https://other.example/y">y</a><script type="application/ld+json">{"@type":"Organization"}</script></body></html>`);
    expect(f.title).toBe('Hello World'); expect(f.description).toBe('Desc'); expect(f.noindex).toBe(true); expect(f.lang).toBe('en');
    expect(f.h1).toEqual(['One']); expect(f.imagesMissingAlt).toBe(1); expect(f.canonical).toBe(SITE + '/a');
    expect(f.links.some((l) => l.href === SITE + '/x' && l.internal)).toBe(true); expect(f.links.some((l) => l.href.startsWith('https://other.example') && !l.internal)).toBe(true);
    expect(f.schemaTypes).toContain('Organization');
  });
  it('does not crash on broken markup', () => { expect(() => page('/b', '<div><p>unclosed <a href=')).not.toThrow(); });
});

describe('analyze', () => {
  it('gives a healthy site a high score and no page issues', () => {
    const a = analyze([ap('/', good('/'), { inSitemap: true }), ap('/about', good('/about', '<a href="/">home</a>'))], site());
    expect(a.score).toBeGreaterThanOrEqual(80); expect(codes(a)).not.toContain('title_missing');
  });
  it('flags missing basics with a fix in plain words', () => {
    const bare = page('/bare', '<html><body><p>hi</p></body></html>');
    const a = analyze([ap('/bare', bare)], site({ robots: { found: false, blocksAll: false, sitemaps: [] }, sitemap: { found: false, urls: 0 } }));
    for (const c of ['title_missing', 'desc_missing', 'h1_missing', 'thin_content', 'no_viewport', 'no_lang', 'robots_missing', 'sitemap_missing']) expect(codes(a)).toContain(c);
    expect(a.issues.every((i) => i.fix.length > 10)).toBe(true);
  });
  it('flags a site that blocks crawlers and one that is not https', () => {
    const a = analyze([ap('/', good('/'))], site({ siteUrl: 'http://shop.example', finalSiteUrl: 'http://shop.example', robots: { found: true, blocksAll: true, sitemaps: [] } }));
    expect(codes(a)).toEqual(expect.arrayContaining(['not_https', 'robots_blocks_all']));
  });
  it('finds duplicate titles across pages', () => {
    const t = (p: string) => page(p, `<html lang="en"><head><title>Same title everywhere on this site</title><meta name="viewport" content="x"></head><body><h1>x</h1><p>${body(400)}</p></body></html>`);
    expect(codes(analyze([ap('/a', t('/a')), ap('/b', t('/b'))], site()))).toContain('title_duplicate');
  });
  it('reports broken internal links using link checks, and orphan pages', () => {
    const home = good('/', '<a href="/gone">gone</a>');
    const a = analyze([ap('/', home), ap('/lonely', good('/lonely'))], site({ linkChecks: { [SITE + '/gone']: { status: 404, external: false } } }));
    expect(codes(a)).toEqual(expect.arrayContaining(['broken_link_internal', 'orphan_page']));
  });
  it('does not flag noindex pages for content problems', () => {
    const f = page('/p', '<html><head><meta name="robots" content="noindex"></head><body>x</body></html>');
    expect(codes(analyze([ap('/p', f, { inSitemap: false })], site()))).not.toContain('title_missing');
  });
  it('is deterministic and says what it cannot see', () => {
    const p = [ap('/', good('/'))]; expect(analyze(p, site())).toEqual(analyze(p, site()));
    expect(CANNOT_SEE.join(' ')).toMatch(/Rankings/);
    expect(fingerprint({ code: 'a', url: 'u' })).toBe(fingerprint({ code: 'a', url: 'u' })); expect(fingerprint({ code: 'a', url: 'u' })).not.toBe(fingerprint({ code: 'b', url: 'u' }));
  });
});

describe('keywords', () => {
  it('classifies intent from the words, not from invented data', () => {
    expect(classifyIntent('how to clean dental implants')).toBe('informational');
    expect(classifyIntent('best dental implants clinic')).toBe('commercial');
    expect(classifyIntent('book dental implant consultation')).toBe('transactional');
    expect(classifyIntent('dentist in lagos', { locations: ['lagos'] })).toBe('local');
  });
  it('sizes a phrase', () => { expect(kindOf('implants', 'informational')).toBe('head'); expect(kindOf('how long do implants take to heal', 'informational')).toBe('question'); expect(kindOf('dental implant aftercare tips', 'informational')).toBe('longtail'); });
  it('cleans phrases', () => { expect(cleanPhrase('  <b>Dental</b>   Implants!! ')).toBe('dental implants'); expect(cleanPhrase(42)).toBe(''); });
  it('turns a keyword into a topic and never claims volume', () => { expect(topicFromKeyword({ phrase: 'how long do implants last', intent: 'informational' })).toMatch(/\?$/); expect(COMPETITION_NOTE).toMatch(/not measured/); });
});
