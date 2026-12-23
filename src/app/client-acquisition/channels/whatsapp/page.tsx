import { notFound } from 'next/navigation';
import WhatsAppStudio from '@/components/acq/channels/WhatsAppStudio';
import { whatsappStudioEnabled } from '@/lib/whatsapp/flag';

export const metadata = { title: 'WhatsApp' };
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!whatsappStudioEnabled()) notFound();
  return <WhatsAppStudio />;
}
