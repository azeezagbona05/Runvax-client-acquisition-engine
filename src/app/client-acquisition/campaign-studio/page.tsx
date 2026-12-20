'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card, EmptyState, Skeleton, fmtDate } from '@/components/acq/ui';

interface Row { id: string; name: string; status: string; source: string; updatedAt: string; brief: { offer?: string; location?: string } | null }
const EXAMPLE = "I want to promote my dental clinic's teeth whitening service in Lagos. My target customers are adults who want brighter teeth. I want to generate appointment enquiries.";

export default function CampaignStudioHome() {
  const router = useRouter();
  const { data, error, loading } = useApi<{ campaigns: Row[] }>('/api/studio/campaigns');
  const [prompt, setPrompt] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const create = async () => {
    setBusy(true); setErr('');
    const r = await api<{ id: string }>('/api/studio/campaigns', { method: 'POST', body: { prompt } });
    setBusy(false);
    if (r.ok) router.push(`/client-acquisition/campaign-studio/${r.j.id}`); else setErr(r.error);
  };
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>
        <h1 className="acq-page-title">Campaign Studio</h1>
        <p className="acq-sub" style={{ marginTop: 2 }}>Describe a campaign in plain words. RUNVAX plans it and writes the ad copy for you to use on Meta, Google, TikTok or LinkedIn. RUNVAX does not publish ads for you. <Link href="/client-acquisition/campaign-studio/tracking" style={{ textDecoration: 'underline' }}>Default tracking IDs</Link></p>
      </div>
      <Card title="1 · Describe the campaign" pad>
        <textarea className="acq-input" aria-label="Describe the campaign" rows={4} maxLength={1500} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={EXAMPLE} style={{ width: '100%', resize: 'vertical' }} />
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="acq-btn acq-btn-primary" disabled={busy || prompt.trim().length < 15} onClick={create}>{busy ? 'Planning…' : 'Plan my campaign'}</button>
          <button className="acq-btn" type="button" onClick={() => setPrompt(EXAMPLE)}>Use an example</button>
          {err && <span role="alert" style={{ color: '#b91c1c', fontSize: 13 }}>{err}</span>}
        </div>
      </Card>
      <Card title="Your campaigns" pad>
        {loading && <Skeleton h={48} />}
        {error && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
        {data && data.campaigns.length === 0 && <EmptyState title="No campaigns yet" body="Describe your first campaign above." />}
        {data?.campaigns.map((c) => (
          <Link key={c.id} href={`/client-acquisition/campaign-studio/${c.id}`} className="acq-nav-item" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 4px', borderTop: '1px solid #ede9fe' }}>
            <span><strong>{c.name}</strong><br /><span className="acq-sub" style={{ fontSize: 12 }}>{[c.brief?.offer, c.brief?.location].filter(Boolean).join(' · ')}</span></span>
            <span className="acq-sub" style={{ fontSize: 12, textAlign: 'right' }}>{c.status === 'draft' ? 'Draft' : c.status === 'active' ? 'Active' : c.status}<br />{fmtDate(c.updatedAt)}</span>
          </Link>
        ))}
      </Card>
      <p className="acq-sub" style={{ fontSize: 12 }}>Already have an email sequence in mind? The <Link href="/client-acquisition/automation" style={{ textDecoration: 'underline' }}>Automation Builder</Link> still works as before.</p>
    </div>
  );
}
