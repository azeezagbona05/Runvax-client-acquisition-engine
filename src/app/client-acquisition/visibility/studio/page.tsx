import { Suspense } from 'react';
import ContentStudio from '@/components/acq/content/ContentStudio';

export const metadata = { title: 'Content Studio' };

export default function Page() {
  return <Suspense fallback={null}><ContentStudio /></Suspense>;
}
