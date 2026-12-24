import { Suspense } from 'react';
import LeadsView from '@/components/crm/LeadsView';
import { Skeleton } from '@/components/acq/ui';
import { crmLeads } from '@/lib/crm/core/firstPaint';

// Private, per-person data: never built ahead of time or shared.
export const dynamic = 'force-dynamic';

type Query = { status?: string | string[]; source?: string | string[] };
const one = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v);

async function Leads({ query }: { query: Query }) {
  return <LeadsView initial={await crmLeads({ status: one(query.status), source: one(query.source) })} />;
}

export default function Page({ searchParams }: { searchParams: Query }) {
  return <Suspense fallback={<Skeleton h={120} />}><Leads query={searchParams} /></Suspense>;
}
