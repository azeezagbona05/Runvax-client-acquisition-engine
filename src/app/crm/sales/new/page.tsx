'use client';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useApi } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Skeleton } from '@/components/acq/ui';
import SaleForm, { type Origin } from '@/components/crm/sales/SaleForm';

/** /crm/sales/new, optionally with ?contact= or ?opportunity= to carry over who and what it came from. */
function NewSale() {
  const sp = useSearchParams(), router = useRouter(), contact = sp.get('contact'), deal = sp.get('opportunity');
  const d = useApi<{ opportunity: { id: string; assigneeId: string | null; contactId: string; contact: { name: string | null; email: string | null; phone: string | null } } }>(deal ? `/api/crm-core/opportunities/${encodeURIComponent(deal)}` : null);
  const c = useApi<{ contact: { id: string; name: string | null; email: string | null; phone: string | null } }>(!deal && contact ? `/api/crm-core/contacts/${encodeURIComponent(contact)}` : null);
  const o = d.data?.opportunity, from: Origin = o ? { contact: { ...o.contact, id: o.contactId }, opportunityId: o.id, ...(o.assigneeId ? { salespersonId: o.assigneeId } : {}) } : c.data ? { contact: c.data.contact } : {};
  const waiting = (deal && !d.data && !d.error) || (!deal && contact && !c.data && !c.error);
  return (
    <>
      <Title title="Record a sale" sub="Products, quantities and prices are copied onto the sale, so later price changes never alter it." />
      <Err msg={d.error || c.error} />
      {waiting ? <Skeleton h={240} /> : <SaleForm from={from} done={(id) => router.push(`/crm/sales/${id}`)} cancel={() => router.back()} />}
    </>
  );
}
export default function Page() { return <Suspense><NewSale /></Suspense>; }
