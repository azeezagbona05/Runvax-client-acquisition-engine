import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));

import { contentGaps, expectedCtr, gscWindows, lowClickThrough, movers, strikingDistance, trackTargets } from '@/lib/growth/searchInsights';
import { auditHtml, duplicateIssues, summarise } from '@/lib/growth/auditShared';
import { cleanDomain, parseHome, parseSitemap, describeChanges, type Snapshot } from '@/lib/growth/competitors';
import { GET as search } from '@/app/api/growth/search/route';
import { GET as keywords } from '@/app/api/growth/keywords/route';
import { GET as health } from '@/app/api/growth/health/route';
import { GET as competitors, POST as competitorsPost } from '@/app/api/growth/competitors/route';

const row = (key: string, impressions: number, clicks: number, position: number) => ({ key, impressions, clicks, position });

describe('admin only', () => {
  it.each([['search', search], ['keywords', keywords], ['health', health], ['competitors', competitors]])('%s refuses signed-out and non-admin callers', async (_n, route) => {
    const call = () => (route as (r: NextRequest) => Promise<Response>)(new NextRequest('http://localhost/api/growth/x'));
    session.get.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    session.get.mockResolvedValue({ user: { id: 'u', email: 'someone@example.test' } });
    expect((await call()).status).toBe(403);
  });
  it('competitor changes refuse non-admin callers', async () => {
    session.get.mockResolvedValue({ user: { id: 'u', email: 'someone@example.test' } });
    expect((await competitorsPost(new NextRequest('http://localhost/api/growth/competitors', { method: 'POST', body: '{}' }))).status).toBe(403);
  });
});

describe('search windows', () => {
  it('ends two days back and the previous window is the same length, directly before', () => {
    const w = gscWindows(7, new Date('2026-12-23T10:00:00Z'));
    expect(w).toEqual({ from: '2026-12-15', to: '2026-12-21', prevFrom: '2026-12-08', prevTo: '2026-12-14' });
  });
});

describe('keyword opportunities', () => {
  const q = [row('a', 100, 1, 9), row('b', 100, 5, 3), row('c', 5, 0, 12), row('d', 200, 0, 25), row('e', 100, 0, 6)];
  it('striking distance keeps positions 8-20 with enough impressions, biggest demand first', () => {
    expect(strikingDistance(q).map((x) => x.key)).toEqual(['a']);
    expect(strikingDistance(q)[0].extraClicks).toBeGreaterThan(0);
  });
  it('flags page-one queries whose click-through is under half the norm', () => {
    expect(lowClickThrough(q, 30).map((x) => x.key)).toEqual(['e', 'a']); // b has a healthy 5%; c has too few impressions; d is off page one
    expect(expectedCtr(1)).toBeGreaterThan(expectedCtr(10));
  });
  it('finds period movers both ways', () => {
    const m = movers([row('up', 10, 8, 1), row('down', 10, 1, 1)], [row('up', 10, 2, 1), row('down', 10, 6, 1), row('gone', 10, 4, 1)]);
    expect(m.gained.map((x) => x.key)).toEqual(['up']);
    expect(m.lost.map((x) => x.key)).toEqual(['down', 'gone']);
  });
  it('tracks planned keywords by whole words and finds queries nobody targeted', () => {
    const targets = [{ keyword: 'cold email', slug: 's', title: 't' }, { keyword: 'crm for agencies', slug: 'x', title: 'y' }];
    const queries = [row('best cold email tools', 100, 2, 4), row('email cold outreach', 50, 0, 8), row('whatsapp bot', 40, 0, 15)];
    const t = trackTargets(targets, queries);
    expect(t[0]).toMatchObject({ keyword: 'cold email', impressions: 150, clicks: 2, status: 'ranking' });
    expect(t[1]).toMatchObject({ status: 'no_data', position: null });
    expect(contentGaps(queries, targets).map((x) => x.key)).toEqual(['whatsapp bot']);
  });
});

describe('page audit', () => {
  const page = (head: string, body = '') => auditHtml({ url: 'https://runvax.com/x', finalUrl: 'https://runvax.com/x', status: 200, ms: 100, origin: 'https://runvax.com', html: `<html><head>${head}</head><body>${body}</body></html>` });
  const good = '<title>A good page title for RUNVAX search</title><meta name="description" content="' + 'd'.repeat(120) + '"><link rel="canonical" href="https://runvax.com/x"><meta property="og:image" content="/o.png"><script type="application/ld+json">{}</script>';
  const goodBody = '<h1>Heading</h1>' + '<a href="/a">a</a><a href="/b">b</a><a href="/c">c</a>' + 'word '.repeat(300);
  it('passes a well-formed page', () => expect(page(good, goodBody).issues).toEqual([]));
  it('flags the basics', () => {
    const codes = page('<meta name="robots" content="noindex">', '<img src="a.png"><p>short</p>').issues.map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['title_missing', 'description_missing', 'h1_missing', 'canonical_missing', 'noindex', 'thin_content', 'image_alt', 'og_image_missing']));
  });
  it('reports non-200 pages as errors only and notes redirects', () => {
    const p = auditHtml({ url: 'https://runvax.com/old', finalUrl: 'https://runvax.com/new', status: 404, ms: 5, origin: 'https://runvax.com', html: '' });
    expect(p.issues.map((i) => i.code)).toEqual(['not_found', 'redirect']);
  });
  it('finds duplicate titles across pages and summarises by issue', () => {
    const a = { ...page(good, goodBody), url: 'https://runvax.com/a' }; const b = { ...page(good, goodBody), url: 'https://runvax.com/b' };
    expect(duplicateIssues([a, b]).get('https://runvax.com/a')?.map((i) => i.code)).toContain('title_duplicate');
    const s = summarise([a, b]);
    expect(s.checked).toBe(2);
    expect(s.byIssue.find((i) => i.code === 'title_duplicate')?.pages).toBe(2);
    expect(s.healthy).toBe(0);
  });
});

describe('competitors', () => {
  it('cleans domains and rejects things that are not domains', () => {
    expect(cleanDomain('https://www.Apollo.io/pricing')).toBe('apollo.io');
    expect(cleanDomain('clay.com')).toBe('clay.com');
    for (const bad of ['', 'localhost', 'not a domain', 'http://127.0.0.1', 'a'.repeat(120) + '.com']) expect(cleanDomain(bad)).toBeNull();
  });
  it('reads the home page and sitemaps', () => {
    const h = parseHome('<title>Acme &amp; Co</title><meta name="description" content="We sell things"><h1>Sell <b>more</b></h1><a href="/pricing">Pricing</a>');
    expect(h).toMatchObject({ title: 'Acme & Co', description: 'We sell things', h1: 'Sell more', pricingUrl: '/pricing' });
    expect(parseSitemap('<urlset><url><loc>https://a.com/blog/x</loc><lastmod>2026-12-01</lastmod></url></urlset>').locs).toEqual([{ loc: 'https://a.com/blog/x', lastmod: '2026-12-01' }]);
    expect(parseSitemap('<sitemapindex><sitemap><loc>https://a.com/s1.xml</loc></sitemap></sitemapindex>').children).toEqual(['https://a.com/s1.xml']);
  });
  it('describes changes between two snapshots', () => {
    const base: Snapshot = { at: 'a', title: 'Old', description: 'd', h1: 'H', mentionsPricing: true, pricingUrl: '/p', sitemapUrls: 10, blogUrls: 2, recent: [], newSincePrevious: [], previousAt: null, changes: [] };
    expect(describeChanges(null, base)).toEqual([]);
    const out = describeChanges(base, { ...base, title: 'New', sitemapUrls: 12, newSincePrevious: ['https://x.com/1'] });
    expect(out).toHaveLength(3);
    expect(describeChanges(base, { ...base, error: 'down' })).toEqual([]);
  });
});
