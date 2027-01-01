import { whatsappStudioEnabled } from '@/lib/whatsapp/flag';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './acq.css';
import AcqProvider from '@/components/acq/AcqProvider';
import AcqShell from '@/components/acq/AcqShell';
import { OrgProvider } from '@/context/OrgContext';
import { crmCoreEnabled } from '@/lib/crm/core/flag';
import { crmSalesEnabled } from '@/lib/crm/sales/flag';
import { PRE_PAINT_SCRIPT } from '@/lib/unveil/core';
import '@/components/acq/unveil/unveil.css';

export const metadata: Metadata = {
  title: 'Client Acquisition',
  robots: { index: false, follow: false },
};

export default function ClientAcquisitionLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: PRE_PAINT_SCRIPT }} />
      <OrgProvider>
        <AcqProvider>
          <AcqShell crm={crmCoreEnabled()} sales={crmSalesEnabled()} whatsapp={whatsappStudioEnabled()}>{children}</AcqShell>
        </AcqProvider>
      </OrgProvider>
    </>
  );
}
