'use client';

import { usePathname } from 'next/navigation';
import { SITE_URL, BRAND, SHORT_DESCRIPTION, TAGLINE } from '@/lib/seo';

// Only facts that are true and visible somewhere on the site. No ratings, reviews, prices, awards or customer counts.
// sameAs is left out until there are verified social profiles to list.
const ORG_ID = `${SITE_URL}/#organization`;
const SITE_ID = `${SITE_URL}/#website`;

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': ORG_ID,
      name: BRAND,
      alternateName: 'Runvax',
      legalName: 'Runvax',
      url: SITE_URL,
      slogan: TAGLINE,
      description: SHORT_DESCRIPTION,
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/icon-512.png`, width: 512, height: 512 },
      contactPoint: { '@type': 'ContactPoint', email: 'info@runvax.com', contactType: 'customer support' },
      address: { '@type': 'PostalAddress', addressLocality: 'Lagos', addressCountry: 'NG' },
      foundingDate: '2024',
    },
    {
      '@type': 'WebSite',
      '@id': SITE_ID,
      name: BRAND,
      alternateName: 'Runvax',
      url: SITE_URL,
      description: SHORT_DESCRIPTION,
      publisher: { '@id': ORG_ID },
      inLanguage: 'en',
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${SITE_URL}/#software`,
      name: BRAND,
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Customer acquisition software',
      operatingSystem: 'Web',
      url: SITE_URL,
      description: SHORT_DESCRIPTION,
      publisher: { '@id': ORG_ID },
      featureList: [
        'Prospecting: find local and B2B businesses to approach, with contact details where available',
        'Campaign Studio: marketing campaign strategy, ad copy, landing pages and lead capture forms',
        'Email campaign sequences with follow-ups, sent from your own mailbox',
        'AI Receptionist: a chat agent that answers enquiries, qualifies leads and books appointments',
        'CRM: leads, contacts, conversations, appointments, tasks and sales pipeline',
        'Automated follow-ups for leads and enquiries',
        'Visibility Agent: scheduled, search-friendly articles published to your site, WordPress or RSS',
      ],
    },
  ],
};

/** RUNVAX's own structured data, on RUNVAX's own pages. A business's campaign page (/c/) describes only that business. */
export default function SiteJsonLd() {
  if (/^\/(c|book)\//.test(usePathname() ?? '')) return null;
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />;
}
