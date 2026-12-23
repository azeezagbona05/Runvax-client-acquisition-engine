import { whatsappStudioEnabled } from '@/lib/whatsapp/flag';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '../client-acquisition/acq.css';
import './crm.css';
import AcqProvider from '@/components/acq/AcqProvider';
import AcqShell from '@/components/acq/AcqShell';
import { OrgProvider } from '@/context/OrgContext';
import Labels from '@/components/crm/Labels';
import { crmCoreEnabled } from '@/lib/crm/core/flag';

export const metadata: Metadata = { title: 'CRM', robots: { index: false, follow: false } };

/** The CRM uses the same shell as the rest of the product: one menu, one organization switcher. */
export default function CrmLayout({ children }: { children: ReactNode }) {
  return (
    <OrgProvider>
      <AcqProvider>
        <AcqShell crm={crmCoreEnabled()} whatsapp={whatsappStudioEnabled()}><div className="crm"><Labels>{children}</Labels></div></AcqShell>
      </AcqProvider>
    </OrgProvider>
  );
}
