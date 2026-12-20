'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card } from '@/components/acq/ui';
import { SITE_URL } from '@/lib/seo';

interface Row { id: string; name: string; outreachCampaignId: string | null; page: { slug: string; status: string } | null; _count: { submissions: number } }

/** On a campaign: the landing pages connected to it. Shows nothing where Campaign Studio is switched off. */
export default function CampaignLandingPages({ campaignId, campaignName }: { campaignId: string; campaignName: string }) {
  const { data, reload } = useApi<{ pages: Row[] }>('/api/studio/campaigns');
  const [msg, setMsg] = useState('');
  if (!data) return null;
  const here = data.pages.filter((p) => p.outreachCampaignId === campaignId);
  const free = data.pages.filter((p) => !p.outreachCampaignId);
  const connect = async (id: string, to: string | null) => {
    const r = await api(`/api/studio/campaigns/${id}`, { method: 'PATCH', body: { outreachCampaignId: to } });
    setMsg(r.ok ? '' : r.error); if (r.ok) reload();
  };
  // Tagged so the page's results show which visits and enquiries came from this campaign's emails.
  const link = (slug: string) => `${SITE_URL}/c/${slug}?utm_source=email&utm_medium=campaign&utm_campaign=${encodeURIComponent(campaignName.slice(0, 80))}`;
  return (
    <Card title="Landing page" pad>
      {here.length === 0 && <p className="acq-sub" style={{ fontSize: 13, marginTop: 0 }}>Connect a page so people can read your offer and send an enquiry.</p>}
      {here.map((p) => (
        <div key={p.id} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid #ede9fe' }}>
          <Link href={`/client-acquisition/campaign-studio/${p.id}`} className="acq-link" style={{ fontWeight: 600 }}>{p.name}</Link>
          <span className="acq-sub" style={{ fontSize: 12, marginRight: 'auto' }}>{p.page?.status === 'published' ? 'Published' : 'Not published yet'} · {p._count.submissions} enquir{p._count.submissions === 1 ? 'y' : 'ies'}</span>
          {p.page?.status === 'published' && <button type="button" className="acq-btn" onClick={() => { void navigator.clipboard?.writeText(link(p.page!.slug)); setMsg('Link copied. Paste it into your email.'); }}>Copy link for emails</button>}
          <button type="button" className="acq-btn" onClick={() => void connect(p.id, null)}>Disconnect</button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
        {free.length > 0 && (
          <select className="acq-input" aria-label="Connect an existing landing page" value="" onChange={(e) => { if (e.target.value) void connect(e.target.value, campaignId); }} style={{ maxWidth: 320 }}>
            <option value="">Connect an existing page…</option>
            {free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <Link href={`/client-acquisition/campaign-studio?campaign=${encodeURIComponent(campaignId)}`} className="acq-btn">Create a landing page</Link>
        {msg && <span role="status" style={{ fontSize: 13 }}>{msg}</span>}
      </div>
    </Card>
  );
}
