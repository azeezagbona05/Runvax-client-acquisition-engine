import { Suspense } from 'react';
import HomeView from '@/components/crm/HomeView';
import { Skeleton } from '@/components/acq/ui';
import { crmHome } from '@/lib/crm/core/firstPaint';

// Private, per-person data: never built ahead of time or shared.
export const dynamic = 'force-dynamic';

async function Home() {
  return <HomeView initial={await crmHome()} />;
}

export default function CrmOverview() {
  return <Suspense fallback={<Skeleton h={160} />}><Home /></Suspense>;
}
