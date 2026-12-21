import type { Metadata } from 'next';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { SITE_URL, SITE_NAME } from '@/lib/seo';

const TITLE = 'AI Market Brief | Local Business Opportunities in Any City | RUNVAX';
const DESC = 'Get an AI-generated market brief for any city and industry. Understand local business demand, the opportunities and lead volume before you start prospecting.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESC,
  alternates: { canonical: `${SITE_URL}/market-brief` },
  keywords: [
    'AI market brief', 'local market analysis tool', 'web design opportunity finder',
    'AI business insights by city', 'web design market research',
    'local business landscape analysis', 'lead market data by city',
  ],
  openGraph: {
    title: TITLE, description: DESC,
    url: `${SITE_URL}/market-brief`, siteName: SITE_NAME,
    images: [{ url: `${SITE_URL}/og`, width: 1200, height: 630 }],
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESC, images: [`${SITE_URL}/og`] },
};

export default async function MarketBriefLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect('/auth/signin');
  return <>{children}</>;
}
