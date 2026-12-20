import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { sanitizePageContent } from '@/lib/studio/page/content';
import { campaignMetadata, canonicalFor, structuredData } from '@/lib/studio/page/seo';
import { seoValues } from '@/lib/studio/page/seo-values';
import { SITE_URL } from '@/lib/seo';

const page = (o: Record<string, unknown> = {}, mode: 'live' | 'preview' = 'live') => ({ version: 7, mode, layout: 'classic' as const, slug: 'smile', orgId: 'o', studioId: 's', content: sanitizePageContent({ business: 'Smile Co', headline: 'Brighter teeth', subheadline: 'Whitening in Lagos', ...o }) });
type Meta = { title: { absolute: string }; alternates: { canonical: string }; openGraph: { siteName: string; url: string; images: Array<{ url: string }> }; robots: { index: boolean }; keywords: unknown; manifest: unknown };
const meta = (o: Record<string, unknown> = {}, mode: 'live' | 'preview' = 'live') => campaignMetadata(page(o, mode)) as unknown as Meta;

describe('landing page metadata', () => {
  it('speaks as the business, inherits nothing of RUNVAX and is not indexed by default', () => {
    const m = meta();
    expect(m.title).toEqual({ absolute: 'Brighter teeth | Smile Co' });
    expect(m.openGraph.siteName).toBe('Smile Co');
    expect(m.openGraph.images[0].url).toBe(`${SITE_URL}/c/smile/share-image?v=7`);
    expect(m.robots.index).toBe(false);
    expect([m.keywords, m.manifest]).toEqual([null, null]);
    expect(JSON.stringify(m).split(SITE_URL).join('')).not.toMatch(/runvax/i);
  });
  it('uses what the business wrote, preferring the sharing picture over the page picture', () => {
    const m = meta({ heroImage: { url: 'https://img.example/hero.jpg' }, seo: { title: 'My title', imageUrl: 'https://img.example/share.jpg' } });
    expect(m.title.absolute).toBe('My title'); expect(m.openGraph.images[0].url).toBe('https://img.example/share.jpg');
    expect(meta({ heroImage: { url: 'https://img.example/hero.jpg' } }).openGraph.images[0].url).toBe('https://img.example/hero.jpg');
  });
  it('allows another canonical address only for an indexable page, never one on our own domain; og:url stays the page', () => {
    const own = `${SITE_URL}/c/smile`;
    const c = (seo: object) => canonicalFor(sanitizePageContent({ seo }), own);
    expect(c({ canonicalUrl: 'https://smile.example/x' })).toBe(own);
    expect(c({ indexable: true, canonicalUrl: 'https://smile.example/x' })).toBe('https://smile.example/x');
    expect(c({ indexable: true, canonicalUrl: `https://${new URL(SITE_URL).host.split(':')[0]}/c/someone-else` })).toBe(own);
    expect(meta({ seo: { indexable: true, canonicalUrl: 'https://smile.example/x' } }).openGraph.url).toBe(own);
    expect(meta({ seo: { indexable: true } }, 'preview').robots.index).toBe(false);
  });
  it('drops unsafe addresses and cannot break out of structured data', () => {
    const c = sanitizePageContent({ logoUrl: 'javascript:alert(1)', seo: { imageUrl: 'http://insecure.example/a.png', faviconUrl: 'data:image/png;base64,x' } });
    expect([c.logoUrl, c.seo.imageUrl, c.seo.faviconUrl]).toEqual(['', '', '']);
    expect(structuredData(page().content, 'u')).toBeNull();
    expect(structuredData(sanitizePageContent({ business: '</script><script>x', headline: 'h', seo: { indexable: true } }), 'u')).not.toContain('<');
    expect(seoValues(sanitizePageContent({})).siteName).toBe('Enquiries');
  });
});

describe('migration 44', () => {
  it('only adds or relaxes: nothing is dropped or deleted', () => {
    const up = fs.readFileSync('prisma/migrations/44_campaign_forms/migration.sql', 'utf8');
    expect(up).not.toMatch(/\bDROP\b|\bDELETE FROM\b|\bTRUNCATE\b/);
    expect(up).toContain('`CampaignEvent_formId_eventId_key`');
  });
});
