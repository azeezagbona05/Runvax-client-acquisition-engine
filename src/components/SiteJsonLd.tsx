'use client';

import { usePathname } from 'next/navigation';
import { SITE_URL, SITE_NAME, SITE_DESCRIPTION } from '@/lib/seo';

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      name: 'Runvax',
      legalName: 'Runvax',
      url: SITE_URL,
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/icon-512.png`, width: 512, height: 512 },
      contactPoint: { '@type': 'ContactPoint', email: 'info@runvax.com', contactType: 'customer support' },
      address: { '@type': 'PostalAddress', addressLocality: 'Lagos', addressCountry: 'NG' },
      foundingDate: '2024',
      sameAs: [],
    },
    {
      '@type': 'WebSite',
      name: SITE_NAME,
      url: SITE_URL,
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: `${SITE_URL}/?industry={search_term_string}` },
        'query-input': 'required name=search_term_string',
      },
    },
    {
      '@type': 'HowTo',
      name: 'How to Find Local Businesses to Approach',
      description: 'Use Runvax to find local businesses in any city and generate AI cold outreach in seconds.',
      totalTime: 'PT2M',
      step: [
        {
          '@type': 'HowToStep',
          position: 1,
          name: 'Search any industry in any city',
          text: 'Select your target industry (restaurant, salon, law firm, clinic, gym, etc.) and type any city in Nigeria, Ghana, Kenya, South Africa, UK, USA, or Canada.',
          url: `${SITE_URL}/`,
        },
        {
          '@type': 'HowToStep',
          position: 2,
          name: 'Review the opportunity',
          text: 'Runvax scores each business as an opportunity and shows its contact details, so you can see who is worth approaching first.',
          url: `${SITE_URL}/`,
        },
        {
          '@type': 'HowToStep',
          position: 3,
          name: 'Send AI-generated cold outreach',
          text: 'Click Generate to create a personalized cold email, WhatsApp message, or business proposal tailored to the specific business name, industry, and location.',
          url: `${SITE_URL}/`,
        },
      ],
    },
    {
      '@type': 'SoftwareApplication',
      name: SITE_NAME,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      description: SITE_DESCRIPTION,
      url: SITE_URL,
      featureList: [
        'Search any business type in any city worldwide',
        'Find local businesses that could be your next customers',
        'AI-generated cold emails personalized to each prospect',
        'AI-generated WhatsApp outreach messages',
        'AI-generated business proposals',
        'Lead pipeline and prospect management',
        'Supported in Nigeria, Ghana, Kenya, South Africa, UK, USA, Canada',
      ],
      offers: { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: 'USD', description: '5 searches per day, 20 results, 15 AI calls' },
    },
    {
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What is Runvax?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Runvax is an AI client-acquisition tool for freelancers, agencies and businesses. It searches any business type in any city worldwide and surfaces local businesses that could be your next customers, so you can find them in seconds.',
          },
        },
        {
          '@type': 'Question',
          name: 'How do I find local businesses to approach?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Runvax searches Google\'s real-time global business index for any industry and location, then returns every matching listing with its phone number, address and rating. You can filter by industry — restaurants, salons, law firms, clinics, gyms, hotels, and 16 more categories — and by city or country.',
          },
        },
        {
          '@type': 'Question',
          name: 'How do freelancers and agencies find web design clients?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'The fastest way is to search for local businesses in your target industry. Runvax does this automatically — search any city, select an industry, and get a list of businesses with phone numbers, addresses and ratings so you know exactly who to approach.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can Runvax generate cold outreach emails and WhatsApp messages?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. For every prospect found, Runvax generates a personalized cold email, WhatsApp message, and formal proposal using AI. The messages are written in a natural tone, tailored to the specific business, and avoid generic AI-sounding language.',
          },
        },
        {
          '@type': 'Question',
          name: 'What industries can I search for leads?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Runvax covers 22+ industries including Restaurants & Eateries, Beauty Salons & Spas, Barbers & Hair Salons, Schools & Private Tutors, Clinics & Hospitals, Pharmacies, Real Estate Agencies, Hotels & Guesthouses, Event Centers, Law Firms, Auto Workshops, Fashion & Boutiques, Photography Studios, Gyms, Construction, Catering Services, Churches, Travel Agencies, Supermarkets, Laundry Services, Printing & Design Shops, and Accounting Firms. You can also type any custom industry.',
          },
        },
        {
          '@type': 'Question',
          name: 'Which countries does Runvax support?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Runvax supports Nigeria, Ghana, Kenya, South Africa, Uganda, Tanzania, Rwanda, Senegal, Cameroon, United States, United Kingdom, and Canada. Any city within these countries can be searched for business leads.',
          },
        },
        {
          '@type': 'Question',
          name: 'How do I find web design clients in Nigeria or Ghana?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Select Nigeria or Ghana from the country selector, enter any city (Lagos, Abuja, Port Harcourt, Accra, Kumasi, etc.), choose an industry, and Runvax returns local businesses in that city with their contact details and ratings, ready to approach.',
          },
        },
        {
          '@type': 'Question',
          name: 'What is the best lead generation tool for web designers?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Runvax is purpose-built for freelancers, agencies and businesses who want to find local customers to approach. Unlike generic B2B databases, it searches in real time for any city worldwide, scores each business as an opportunity, and generates personalized cold outreach in one click.',
          },
        },
        {
          '@type': 'Question',
          name: 'How do I generate leads for a digital marketing agency?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Use Runvax to search any industry and city for businesses with low or no online presence. You can search multiple industries (restaurants, salons, law firms, etc.) across multiple cities, save prospects to a pipeline, and send AI-generated cold emails or WhatsApp messages directly from the platform.',
          },
        },
        {
          '@type': 'Question',
          name: 'Is Runvax free?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Runvax has a free plan with no credit card required: 5 searches per day, 20 results per search and 15 AI messages per day.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I find restaurant, salon, or law firm leads with Runvax?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Runvax includes dedicated categories for restaurants, beauty salons, barbers, law firms, clinics, gyms, real estate agencies, hotels, and 14+ more industries. Search any of these in any city to get a targeted list of leads with contact info and website status.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does AI cold email generation work in Runvax?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'After finding a business, click Generate and Runvax\'s AI writes a personalized cold email using the business name, industry, location, and your agency details from your profile. The email is natural, conversational, avoids spam triggers, and ends with your full professional signature.',
          },
        },
        {
          '@type': 'Question',
          name: 'What is the best way to find local businesses to approach?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'The most efficient method is to use a tool like Runvax that queries Google\'s business index and returns real local businesses with their contact details. This surfaces hundreds of potential clients per search that you can contact directly with a personalized pitch.',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I manage prospects and track outreach in Runvax?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Runvax includes a built-in pipeline where you can save businesses, move them through stages (Found, Contacted, Interested, Proposal Sent, Won, Lost), add notes, set reminders, and track all outreach conversations in one place.',
          },
        },
        {
          '@type': 'Question',
          name: 'Is Runvax available in the UK and USA?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Runvax supports cities in the United Kingdom (London, Manchester, Birmingham) and the United States (New York, Houston, Chicago, Los Angeles) in addition to Nigeria, Ghana, Kenya, South Africa, Uganda, Tanzania, Rwanda, Senegal, and Cameroon.',
          },
        },
      ],
    },
  ],
};

/** RUNVAX's own structured data, on RUNVAX's own pages. A business's campaign page (/c/) describes only that business. */
export default function SiteJsonLd() {
  if (usePathname()?.startsWith('/c/')) return null;
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />;
}
