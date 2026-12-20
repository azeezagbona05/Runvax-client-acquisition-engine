import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { NOT_INHERITED } from '@/lib/studio/page/seo';
import './c.css';

// What a missing or unpublished campaign address says. A live page replaces all of this with the business's own.
export const metadata: Metadata = { ...NOT_INHERITED, title: { absolute: 'Page not found' }, description: null, alternates: {}, openGraph: null, twitter: null, robots: { index: false, follow: false } };

export default function CampaignPageLayout({ children }: { children: ReactNode }) { return children; }
