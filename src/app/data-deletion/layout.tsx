import type { Metadata } from 'next';
import { SITE_URL, SITE_NAME } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Data deletion',
  description: 'How to disconnect WhatsApp from Runvax and ask for your WhatsApp data to be deleted.',
  alternates: { canonical: `${SITE_URL}/data-deletion` },
  openGraph: { title: 'Data deletion', siteName: SITE_NAME, url: `${SITE_URL}/data-deletion` },
  robots: { index: true, follow: true },
};

export default function DataDeletionLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
