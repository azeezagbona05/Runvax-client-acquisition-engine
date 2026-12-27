import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Find businesses that need your service',
  description:
    'Search by industry and location to discover businesses you can confidently approach, with ratings, website status and contact details where available.',
  alternates: { canonical: '/find' },
};

export default function FindLayout({ children }: { children: React.ReactNode }) {
  return children;
}
