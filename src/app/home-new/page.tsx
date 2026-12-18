import type { Metadata } from 'next';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import FinderHome from '@/components/home/FinderHome';
import MarketingHeader from '@/components/home/MarketingHeader';
import HomeHero from '@/components/home/HomeHero';
import DiscoverIntro from '@/components/home/DiscoverIntro';
import HomeStory from '@/components/home/HomeStory';

// Preview of the redesign; kept out of search engines while / is the live home page.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * The redesigned home page (preview). Signed-in people get the discovery workspace straight away; signed-out
 * visitors get the public site around the same, fully working workspace: hero, discovery,
 * the acquisition journey, the AI growth team, the product tour and the closing call.
 * The session is read on the server so the right version is in the first HTML (no flash,
 * and search engines see the real page).
 */
export default async function HomePage() {
  const session = await getServerSession(authOptions).catch(() => null);
  const signedIn = !!session?.user;

  return (
    <FinderHome
      signedIn={signedIn}
      header={signedIn ? null : <MarketingHeader />}
      hero={signedIn ? null : <HomeHero />}
      intro={signedIn ? null : <DiscoverIntro />}
      story={signedIn ? null : <HomeStory />}
    />
  );
}
