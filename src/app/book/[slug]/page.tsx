import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import BookingFlow from '@/components/booking/BookingFlow';
import { loadBookingPage } from '@/lib/crm/scheduling/bookingPage';

export const dynamic = 'force-dynamic';
type P = { params: { slug: string } };
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const p = await loadBookingPage(params.slug);
  return p ? { title: { absolute: `Book with ${p.business}` }, description: p.intro ?? `Choose a time with ${p.business}.` } : {};
}
export default async function BookPage({ params }: P) {
  const p = await loadBookingPage(params.slug); if (!p) notFound();
  const { orgId: _, ...page } = p; // the organization's id stays on the server
  return <BookingFlow page={page} />;
}
