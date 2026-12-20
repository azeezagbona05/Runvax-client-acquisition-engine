import type { Metadata } from 'next';
import { SITE_URL } from '@/lib/seo';
import { visibleSections, type PageContent } from './content';
import { seoValues } from './seo-values';
import type { PublicPage } from './store';

/** RUNVAX's site-wide metadata that a business's page must not inherit from the root layout. */
export const NOT_INHERITED: Metadata = { keywords: null, authors: null, creator: null, publisher: null, manifest: null, appleWebApp: null };

const host = (u: string) => new URL(u).hostname.replace(/^www\./, '');

/**
 * The one canonical address. It is the page's own address unless the business named another one for an indexable page (for example the same offer on
 * their own website). An address on RUNVAX's own domain is refused, so one business can never point search engines at another's page.
 */
export function canonicalFor(c: PageContent, pageUrl: string): string {
  const own = c.seo.canonicalUrl;
  return c.seo.indexable && own && host(own) !== host(SITE_URL) ? own : pageUrl;
}

export function shareImage(c: PageContent, slug: string, version: number): { url: string; width?: number; height?: number; alt: string } {
  const alt = seoValues(c).socialTitle;
  const chosen = c.seo.imageUrl || c.heroImage?.url;
  // `v` changes on every publish, so platforms that cache by image address fetch the new picture.
  return chosen ? { url: chosen, alt } : { url: `${SITE_URL}/c/${slug}/share-image?v=${version}`, width: 1200, height: 630, alt };
}

export function campaignMetadata(page: PublicPage): Metadata {
  const c = page.content; const s = seoValues(c); const live = page.mode === 'live';
  const url = `${SITE_URL}/c/${page.slug}`;
  const image = shareImage(c, page.slug, page.version);
  const icon = c.seo.faviconUrl || `${SITE_URL}/c/${page.slug}/favicon-image?v=${page.version}`;
  const index = live && c.seo.indexable;
  return {
    ...NOT_INHERITED,
    title: { absolute: s.title },
    description: s.description,
    applicationName: s.siteName,
    alternates: { canonical: live ? canonicalFor(c, url) : url },
    // og:url is always this page, so a shared link previews this page even when search engines are pointed elsewhere.
    openGraph: { type: 'website', url, siteName: s.siteName, title: s.socialTitle, description: s.socialDescription, images: [image] },
    twitter: { card: 'summary_large_image', title: s.socialTitle, description: s.socialDescription, images: [image.url] },
    icons: { icon, shortcut: icon, apple: icon },
    robots: { index, follow: index },
    // A preview is never indexed and never leaks its token through the Referer header.
    referrer: live ? undefined : 'no-referrer',
  };
}

/** Structured data only for a page that asked to be indexed, and only facts the page itself shows. */
export function structuredData(c: PageContent, url: string): string | null {
  if (!c.seo.indexable || !c.business) return null;
  const contact = visibleSections(c).contact;
  const data = {
    '@context': 'https://schema.org', '@type': 'WebPage', url, name: seoValues(c).title, description: seoValues(c).description,
    about: { '@type': 'Organization', name: c.business, ...(c.logoUrl ? { logo: c.logoUrl } : {}), ...(contact && c.contact.phone ? { telephone: c.contact.phone } : {}), ...(contact && c.contact.email ? { email: c.contact.email } : {}) },
  };
  return JSON.stringify(data).replace(/</g, '\\u003c'); // business text can never close the script tag
}
