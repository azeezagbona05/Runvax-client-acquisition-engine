import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { NOT_INHERITED } from '@/lib/studio/page/seo';
import './book.css';

export const metadata: Metadata = { ...NOT_INHERITED, title: { absolute: 'Page not found' }, description: null, alternates: {}, openGraph: null, twitter: null, robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function BookLayout({ children }: { children: ReactNode }) { return children; }
