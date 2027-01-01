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
import { crmSalesEnabled } from '@/lib/crm/sales/flag';
import { SalesFlag } from '@/components/crm/sales/Flag';

export const metadata: Metadata = { title: 'CRM', robots: { index: false, follow: false } };

/** The CRM uses the same shell as the rest of the product: one menu, one organization switcher. */
export default function CrmLayout({ children }: { children: ReactNode }) {
  return (
    <OrgProvider>
      <AcqProvider>
        <AcqShell crm={crmCoreEnabled()} sales={crmSalesEnabled()} whatsapp={whatsappStudioEnabled()}><div className="crm"><SalesFlag on={crmSalesEnabled()}><Labels>{children}</Labels></SalesFlag></div></AcqShell>
      </AcqProvider>
    </OrgProvider>
  );
}
