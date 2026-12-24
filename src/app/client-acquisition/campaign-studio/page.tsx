'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card, EmptyState, Skeleton, fmtDate } from '@/components/acq/ui';

interface Row { id: string; name: string; updatedAt: string; outreachCampaignId: string | null; page: { slug: string; status: string } | null; forms?: Array<{ status: string }>; _count: { submissions: number } }
const EXAMPLE = "I want to promote my dental clinic's teeth whitening service in Lagos. My target customers are adults who want brighter teeth. I want to generate appointment enquiries.";
const STATUS: Record<string, string> = { draft: 'Draft', published: 'Published', unpublished: 'Unpublished' };

export default function LandingPages() {
  const router = useRouter();
  const { data, error, loading } = useApi<{ pages: Row[]; emailCampaigns: Array<{ id: string; name: string }>; embed?: boolean }>('/api/studio/campaigns');
  const [prompt, setPrompt] = useState(''); const [campaignId, setCampaignId] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  // "Create a page" on a campaign arrives here with that campaign already chosen.
  useEffect(() => { setCampaignId(new URLSearchParams(window.location.search).get('campaign') ?? ''); }, []);
  const create = async (kind: 'page' | 'form' = 'page') => {
    setBusy(true); setErr('');
    const r = await api<{ id: string }>('/api/studio/campaigns', { method: 'POST', body: { prompt, ...(kind === 'page' ? { page: true } : { form: true }), campaignId: campaignId || undefined } });
    setBusy(false);
    if (r.ok) router.push(`/client-acquisition/campaign-studio/${r.j.id}/${kind === 'page' ? 'landing' : 'forms'}`); else setErr(r.error);
  };
  const campaignName = (id: string | null) => (id ? data?.emailCampaigns.find((c) => c.id === id)?.name ?? 'Connected to a campaign' : 'Not connected to a campaign');
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>
        <h1 className="acq-page-title">Landing pages</h1>
        <p className="acq-sub" style={{ marginTop: 2 }}>A page that collects enquiries into your CRM. Connect it to a campaign, or share its link in your adverts. <Link href="/client-acquisition/campaign-studio/tracking" style={{ textDecoration: 'underline' }}>Default tracking IDs</Link></p>
      </div>
      <Card title="Create a landing page" pad>
        <textarea className="acq-input" aria-label="What is the page for?" rows={4} maxLength={1500} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={EXAMPLE} style={{ width: '100%', resize: 'vertical' }} />
        <label style={{ display: 'block', marginTop: 10 }}><span className="acq-sub" style={{ fontSize: 12 }}>Connect to a campaign (optional, you can do this later)</span>
          <select className="acq-input" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} style={{ width: '100%', maxWidth: 420 }}>
            <option value="">No campaign</option>
            {data?.emailCampaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="acq-btn acq-btn-primary" disabled={busy || prompt.trim().length < 15} onClick={() => void create('page')}>{busy ? 'Creating…' : 'Create page'}</button>
          {data?.embed && <button className="acq-btn" disabled={busy || prompt.trim().length < 15} onClick={() => void create('form')} title="No RUNVAX page. You get a form to paste into your own website.">Only a form for my own website</button>}
          <button className="acq-btn" type="button" onClick={() => setPrompt(EXAMPLE)}>Use an example</button>
          {err && <span role="alert" style={{ color: '#b91c1c', fontSize: 13 }}>{err}</span>}
        </div>
      </Card>
      <Card title="Your pages" pad>
        {loading && <Skeleton h={48} />}
        {error && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
        {data && data.pages.length === 0 && <EmptyState title="No landing pages yet" body="Describe your first page above." />}
        {data?.pages.map((p) => (
          <Link key={p.id} href={`/client-acquisition/campaign-studio/${p.id}`} className="acq-nav-item" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 4px', height: 'auto', flexWrap: 'wrap', whiteSpace: 'normal', overflowWrap: 'anywhere', borderTop: '1px solid #ede9fe' }}>
            <span style={{ minWidth: 0 }}><strong>{p.name}</strong><br /><span className="acq-sub" style={{ fontSize: 12 }}>{[campaignName(p.outreachCampaignId), p.page ? `/c/${p.page.slug}` : ''].filter(Boolean).join(' · ')}</span></span>
            <span className="acq-sub" style={{ fontSize: 12, textAlign: 'right', marginLeft: 'auto' }}>{p.page ? STATUS[p.page.status] ?? p.page.status : p.forms?.length ? `Website form: ${p.forms.some((f) => f.status === 'published') ? 'live' : 'not live yet'}` : 'No page yet'} · {p._count.submissions} enquir{p._count.submissions === 1 ? 'y' : 'ies'}<br />{fmtDate(p.updatedAt)}</span>
          </Link>
        ))}
      </Card>
    </div>
  );
}
