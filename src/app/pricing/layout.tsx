import type { Metadata } from 'next';
import { getSiteSettings } from '@/lib/siteSettings';
import { redirect } from 'next/navigation';
import { SITE_URL, SITE_NAME } from '@/lib/seo';

const TITLE = 'RUNVAX Pricing: Plans to Acquire, Convert and Grow Customers';
const DESC = 'Start free with no card. Upgrade when you need more.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESC,
  alternates: { canonical: `${SITE_URL}/pricing` },
  keywords: [
    'Runvax pricing', 'lead gen tool for agencies pricing',
    'AI prospect finder plans', 'free lead generation tool for web designers',
    'affordable lead generation software', 'web design client finder cost',
    'agency prospecting tool pricing', 'cold outreach tool plans',
  ],
  openGraph: {
    title: TITLE, description: DESC,
    url: `${SITE_URL}/pricing`, siteName: SITE_NAME,
    images: [{ url: `${SITE_URL}/og`, width: 1200, height: 630 }],
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESC, images: [`${SITE_URL}/og`] },
};

export default async function PricingLayout({ children }: { children: React.ReactNode }) {
  // Pricing is switched off for the launch — see src/lib/promo.ts. The home page's pricing section shows the launch plans meanwhile.
  if (!(await getSiteSettings()).pricingVisible) redirect('/#pricing');
  return <>{children}</>;
}
