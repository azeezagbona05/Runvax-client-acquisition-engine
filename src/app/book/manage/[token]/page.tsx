import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import ManageBooking from '@/components/booking/ManageBooking';
import { loadManaged } from '@/lib/crm/scheduling/bookingPage';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { absolute: 'Your appointment' } };
export default async function ManagePage({ params }: { params: { token: string } }) {
  const m = await loadManaged(params.token); if (!m) notFound();
  return <ManageBooking token={params.token} first={m} />;
}
