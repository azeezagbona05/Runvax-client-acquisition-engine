import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import '../client-acquisition/acq.css';
import '../crm/crm.css';
import './portal.css';
import { crmSalesEnabled } from '@/lib/crm/sales/flag';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { absolute: 'Customer portal' }, robots: { index: false, follow: false }, referrer: 'no-referrer' };
/** For the customers of an organization. It shares nothing with the team's screens but their styles. */
export default function PortalLayout({ children }: { children: ReactNode }) { if (!crmSalesEnabled()) notFound(); return <div className="acq-root crm portal">{children}</div>; }
