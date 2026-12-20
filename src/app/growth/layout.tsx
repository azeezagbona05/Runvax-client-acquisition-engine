import type { Metadata } from 'next';
import GrowthShell from '@/components/growth/GrowthShell';
import './growth.css';

export const metadata: Metadata = { title: 'Growth Command Centre', robots: { index: false, follow: false } };

export default function GrowthLayout({ children }: { children: React.ReactNode }) {
  return <GrowthShell>{children}</GrowthShell>;
}
