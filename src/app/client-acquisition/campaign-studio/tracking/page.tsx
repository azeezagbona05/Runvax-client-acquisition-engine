'use client';

import Link from 'next/link';
import TrackingForm from '@/components/studio/TrackingForm';

export default function OrgTracking() {
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}><Link href="/client-acquisition/campaign-studio" className="acq-sub" style={{ fontSize: 13 }}>← Campaign Studio</Link>
        <h1 className="acq-page-title">Default tracking</h1><p className="acq-sub">Used on every campaign landing page unless a campaign sets its own.</p></div>
      <TrackingForm url="/api/studio/tracking" campaign={false} />
    </div>
  );
}
