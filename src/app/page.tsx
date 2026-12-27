import type { Metadata } from 'next';
import MarketingPage from '@/components/marketing/MarketingPage';
import { homePricing } from '@/components/marketing/pricing';
import { HOME_TITLE, SITE_DESCRIPTION, SITE_URL } from '@/lib/seo';

/**
 * The public home page. Signed-in people never see it: the middleware draws the app at `/` for them (lib/appPaths.ts).
 * The prospect finder that used to be here now lives at /find, unchanged.
 */
export const revalidate = 300;

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: SITE_DESCRIPTION,
  alternates: { canonical: SITE_URL },
};

export default async function HomePage() {
  return <MarketingPage pricing={await homePricing()} />;
}
