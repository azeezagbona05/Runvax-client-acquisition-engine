'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card, Skeleton } from '@/components/acq/ui';

type Variant = { primaryText: string; headline: string; description: string; cta: string };
interface Campaign {
  outreachCampaignId: string | null; id: string; name: string; status: string; prompt: string | null; source: string;
  brief: { business: string; offer: string; objective: string; location: string; audience: string; notes: string };
  strategy: { name: string; audience: string; geo: string[]; painPoints: string[]; valueProposition: string; cta: string; channels: { channel: string; why: string }[]; messaging: string[]; objective: string };
  adContent: { primaryText: string[]; headlines: string[]; descriptions: string[]; ctas: string[]; creativeConcepts: string[]; imagePrompts: string[]; videoConcepts: string[]; platforms: Record<string, { variants: Variant[] }> };
}
const CHANNEL: Record<string, string> = { meta: 'Meta (Facebook and Instagram)', google: 'Google Ads', tiktok: 'TikTok', linkedin: 'LinkedIn' };
const OBJ = [['enquiries', 'Get enquiries'], ['appointments', 'Book appointments'], ['sales', 'Make sales'], ['signups', 'Get sign-ups'], ['calls', 'Get phone calls']];
const LISTS: Array<[keyof Campaign['adContent'], string]> = [['headlines', 'Headlines'], ['primaryText', 'Primary text'], ['descriptions', 'Descriptions'], ['ctas', 'Calls to action'], ['creativeConcepts', 'Creative concepts'], ['imagePrompts', 'Image-generation prompts'], ['videoConcepts', 'Video concepts']];
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

function Copy({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return <button type="button" className="acq-btn" style={{ padding: '2px 10px', fontSize: 12 }} onClick={() => { void navigator.clipboard?.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); }}>{ok ? 'Copied' : 'Copy'}</button>;
}

export default function StudioCampaign() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useApi<{ campaign: Campaign; missing: string[]; emailCampaigns: Array<{ id: string; name: string }> }>(`/api/studio/campaigns/${id}`);
  const [c, setC] = useState<Campaign | null>(null); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false);
  useEffect(() => { if (data) { setC(data.campaign); setDirty(false); } }, [data]);
  if (error) return <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>;
  if (!c || !data) return <Skeleton h={200} />;

  const set = (f: (x: Campaign) => Campaign) => { setC(f(c)); setDirty(true); };
  const save = async () => {
    setBusy(true);
    const r = await api<{ campaign: Campaign }>(`/api/studio/campaigns/${id}`, { method: 'PATCH', body: { name: c.name, brief: c.brief, strategy: c.strategy, adContent: c.adContent } });
    setBusy(false); setMsg(r.ok ? 'Saved.' : r.error); if (r.ok) { setDirty(false); reload(); }
  };
  const again = async () => {
    if (dirty && !confirm('Writing the plan again replaces your edits to the strategy and ad copy. Continue?')) return;
    setBusy(true); setMsg('');
    const r = await api<{ notice?: string }>(`/api/studio/campaigns/${id}`, { method: 'POST', body: { prompt: c.prompt ?? '' } });
    setBusy(false); setMsg(r.ok ? r.j.notice ?? 'Plan written again.' : r.error); if (r.ok) reload();
  };
  const field = (label: string, v: string, on: (s: string) => void, rows = 0) => (
    <label style={{ display: 'block', marginBottom: 10 }}><span className="acq-sub" style={{ fontSize: 12 }}>{label}</span>
      {rows ? <textarea className="acq-input" rows={rows} value={v} onChange={(e) => on(e.target.value)} style={{ width: '100%' }} /> : <input className="acq-input" value={v} onChange={(e) => on(e.target.value)} style={{ width: '100%' }} />}</label>
  );
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>
        <Link href="/client-acquisition/campaign-studio" className="acq-sub" style={{ fontSize: 13 }}>← Landing pages</Link>
        <h1 className="acq-page-title">{c.name}</h1>
        <p className="acq-sub">Edit the page, connect it to a campaign, and copy the ad copy {c.source === 'ai' ? 'written by AI' : 'drafted by the built-in planner'} into your advertising platform. Ads are not published for you.</p>
      </div>
      {data.missing.length > 0 && <div role="note" style={{ background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 12, padding: '10px 14px', fontSize: 14 }}><strong>Tell us more to make this stronger.</strong> We do not guess these: {data.missing.join(', ')}. Fill them in under About this page and write the plan again.</div>}

      <Card title="Your page" pad>
        <ul style={{ margin: '0 0 12px', paddingLeft: 18, lineHeight: 1.9 }}>
          <li><Link href={`/client-acquisition/campaign-studio/${id}/landing`} style={{ textDecoration: 'underline', fontWeight: 600 }}>Edit and publish the landing page</Link></li>
          <li><Link href={`/client-acquisition/campaign-studio/${id}/forms`} style={{ textDecoration: 'underline', fontWeight: 600 }}>Website form</Link>: a form to paste into your own website instead of, or as well as, this page.</li>
          <li><Link href={`/client-acquisition/campaign-studio/${id}/results`} style={{ textDecoration: 'underline' }}>Results</Link>: visits, enquiries and what happened next.</li>
          <li><Link href={`/client-acquisition/campaign-studio/${id}/tracking`} style={{ textDecoration: 'underline' }}>Tracking</Link>: your Meta, Google, TikTok or LinkedIn IDs.</li>
        </ul>
        <label style={{ display: 'block' }}><span className="acq-sub" style={{ fontSize: 12 }}>Connected campaign</span>
          <select className="acq-input" value={data.campaign.outreachCampaignId ?? ''} disabled={busy} style={{ width: '100%', maxWidth: 420 }} onChange={async (e) => {
            const r = await api(`/api/studio/campaigns/${id}`, { method: 'PATCH', body: { outreachCampaignId: e.target.value || null } });
            setMsg(r.ok ? 'Campaign connection saved.' : r.error); if (r.ok) reload();
          }}>
            <option value="">Not connected</option>
            {data.emailCampaigns.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select></label>
        {data.campaign.outreachCampaignId && <p style={{ fontSize: 13, margin: '6px 0 0' }}><Link href={`/client-acquisition/campaigns/${data.campaign.outreachCampaignId}`} style={{ textDecoration: 'underline' }}>Open the campaign</Link></p>}
      </Card>

      <Card title="About this page" pad>
        {field('Page name', c.name, (s) => set((x) => ({ ...x, name: s })))}
        {field('Business name', c.brief.business, (s) => set((x) => ({ ...x, brief: { ...x.brief, business: s } })))}
        {field('What you are promoting', c.brief.offer, (s) => set((x) => ({ ...x, brief: { ...x.brief, offer: s } })))}
        {field('Who the customers are', c.brief.audience, (s) => set((x) => ({ ...x, brief: { ...x.brief, audience: s }, strategy: { ...x.strategy, audience: s } })))}
        {field('Where', c.brief.location, (s) => set((x) => ({ ...x, brief: { ...x.brief, location: s }, strategy: { ...x.strategy, geo: s ? [s] : [] } })))}
        <label style={{ display: 'block' }}><span className="acq-sub" style={{ fontSize: 12 }}>What you want customers to do</span>
          <select className="acq-input" value={c.brief.objective} onChange={(e) => set((x) => ({ ...x, brief: { ...x.brief, objective: e.target.value }, strategy: { ...x.strategy, objective: e.target.value } }))}>{OBJ.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </Card>

      <Card title="Strategy" pad>
        {field('Value proposition', c.strategy.valueProposition, (s) => set((x) => ({ ...x, strategy: { ...x.strategy, valueProposition: s } })), 2)}
        {field('Call to action', c.strategy.cta, (s) => set((x) => ({ ...x, strategy: { ...x.strategy, cta: s } })))}
        {field('Customer pain points (one per line)', c.strategy.painPoints.join('\n'), (s) => set((x) => ({ ...x, strategy: { ...x.strategy, painPoints: lines(s) } })), 3)}
        {field('Messaging (one per line)', c.strategy.messaging.join('\n'), (s) => set((x) => ({ ...x, strategy: { ...x.strategy, messaging: lines(s) } })), 3)}
        <p className="acq-sub" style={{ fontSize: 12, margin: '4px 0' }}>Suggested channels. You run the ads yourself on the platform you choose.</p>
        <ul style={{ margin: 0, paddingLeft: 18 }}>{c.strategy.channels.map((ch) => <li key={ch.channel}><strong>{CHANNEL[ch.channel]}</strong>: {ch.why}</li>)}</ul>
      </Card>

      <Card title="Ad copy" pad>
        {LISTS.map(([k, label]) => (
          <div key={k} style={{ marginBottom: 12 }}>
            {field(`${label} (one per line)`, (c.adContent[k] as string[]).join('\n'), (s) => set((x) => ({ ...x, adContent: { ...x.adContent, [k]: lines(s) } })), Math.min(6, Math.max(2, (c.adContent[k] as string[]).length)))}
            <Copy text={(c.adContent[k] as string[]).join('\n')} />
          </div>
        ))}
        {Object.entries(c.adContent.platforms).map(([ch, p]) => (
          <div key={ch} style={{ borderTop: '1px solid #ede9fe', paddingTop: 10, marginTop: 10 }}>
            <strong>{CHANNEL[ch]}</strong> <span className="acq-sub" style={{ fontSize: 12 }}>(cut to the platform&apos;s length limits)</span>
            {p.variants.map((v, i) => (
              <div key={i} style={{ margin: '8px 0', fontSize: 14 }}>
                {v.headline && <div><strong>{v.headline}</strong></div>}{v.primaryText && <div>{v.primaryText}</div>}{v.description && <div className="acq-sub">{v.description}</div>}
                <Copy text={[v.headline, v.primaryText, v.description].filter(Boolean).join('\n')} />
              </div>
            ))}
          </div>
        ))}
      </Card>

      <div style={{ position: 'sticky', bottom: 0, background: '#fff', borderTop: '1px solid #ede9fe', padding: '10px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="acq-btn acq-btn-primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Working…' : 'Save changes'}</button>
        <button className="acq-btn" disabled={busy} onClick={again}>Write the plan again</button>
        {msg && <span role="status" style={{ fontSize: 13 }}>{msg}</span>}
      </div>
    </div>
  );
}
