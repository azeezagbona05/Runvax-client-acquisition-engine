import type { Metadata } from 'next';
import FinderHome from '@/components/home/FinderHome';

export const metadata: Metadata = {
  title: 'Find businesses that need your service | RUNVAX',
  description:
    'Search by industry, location, reviews and online presence to discover businesses you can confidently approach. Works in 249 countries.',
  alternates: { canonical: '/' },
  robots: { index: false, follow: true }, // a second copy of the home finder; the home page is the one to index
};

/**
 * The original one-screen finder: hero, the classic country-chip search form and results,
 * with no public-site sections around it. The original version is at /; the redesign preview is at /home-new.
 * Search, saving, outreach and exports are the same code as the home page (FinderHome).
 */
export default function FindPage() {
  return <FinderHome classic />;
}
