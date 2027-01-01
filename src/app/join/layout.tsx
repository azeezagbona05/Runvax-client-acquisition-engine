import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '../client-acquisition/acq.css';
import '../crm/crm.css';
import '../portal/portal.css';
export const metadata: Metadata = { title: 'Join a team', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function JoinLayout({ children }: { children: ReactNode }) { return <div className="acq-root crm portal">{children}</div>; }
