'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';

import TrackingForm from '@/components/studio/TrackingForm';

export default function CampaignTrackingPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}><Link href={`/client-acquisition/campaign-studio/${id}`} className="acq-sub" style={{ fontSize: 13 }}>← Back to the campaign</Link>
        <h1 className="acq-page-title">Tracking for this campaign</h1><p className="acq-sub">Only fill in what differs from your <Link href="/client-acquisition/campaign-studio/tracking" style={{ textDecoration: 'underline' }}>default tracking</Link>.</p></div>
      <TrackingForm url={`/api/studio/campaigns/${id}/tracking`} campaign />
    </div>
  );
}
