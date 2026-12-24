'use client';

import { useState } from 'react';
import { Header, Notice, Table, TableMissing, inputStyle, num, useAction, useAdminData } from '@/components/growth/ui';
import { CAMPAIGN_CHANNELS, utmUrl } from '@/lib/growth/campaignShared';

interface Campaign { id: string; name: string; channel: string; utmSource: string; utmMedium: string; utmCampaign: string; status: string; spendCents: number; visitors: number; signups: number; assisted: number; paying: number; costPerSignup: number | null; costPerCustomer: number | null }
const usd = (c: number | null) => (c === null ? '–' : `$${(c / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);

export default function CampaignManagementPage() {
  const { data, error, loading, reload } = useAdminData<{ campaigns: Campaign[]; tableMissing: boolean; site: string }>('/api/growth/campaigns');
  const { busy, msg, setMsg, act } = useAction('/api/growth/campaigns', reload);
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<string>('linkedin');
  const [path, setPath] = useState('/');

  return (
    <div className="gc-page">
      <Header title="Campaign Management">Tagged links for each campaign, and what they brought in.</Header>
      {error && <Notice>{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 16 }}>Loading…</p>}
      {data?.tableMissing && <TableMissing />}
      {data && !data.tableMissing && <>
        <form onSubmit={(e) => { e.preventDefault(); void act('add', { action: 'add', name, channel }).then((r) => { if (r) setName(''); }); }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
          <input aria-label="Campaign name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Campaign name" style={{ ...inputStyle, minWidth: 240 }} />
          <select aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)} style={inputStyle}>{CAMPAIGN_CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <button type="submit" className="gc-btn" disabled={!!busy || name.trim().length < 2}>Create campaign</button>
          <label className="gc-muted" style={{ alignSelf: 'center', marginLeft: 8 }}>Links point to <input aria-label="Page the links open" value={path} onChange={(e) => setPath(e.target.value)} style={{ ...inputStyle, width: 160 }} /></label>
        </form>
        <div className="gc-card" style={{ marginTop: 12 }}>
          <Table head={['Campaign', 'Visitors', 'Accounts', 'Also assisted', 'Paid', 'Spend (USD)', 'Per account', 'Per customer', 'Status', '']} empty="No campaigns yet." rows={data.campaigns.map((c) => [
            <div key="n" style={{ textAlign: 'left' }}><b>{c.name}</b><div className="gc-muted">{c.channel} · {c.utmCampaign}</div>
              <button type="button" className="gc-link" onClick={() => void navigator.clipboard.writeText(utmUrl(data.site, path, { source: c.utmSource, medium: c.utmMedium, campaign: c.utmCampaign })).then(() => setMsg('Link copied.'))}>Copy link</button></div>,
            num(c.visitors), num(c.signups), num(c.assisted), num(c.paying),
            <input key={`s${c.spendCents}`} aria-label={`Spend for ${c.name}`} type="number" min="0" step="0.01" defaultValue={(c.spendCents / 100).toString()} disabled={!!busy} onBlur={(e) => { if (Math.round(Number(e.target.value) * 100) !== c.spendCents) void act('spend', { action: 'update', id: c.id, spend: e.target.value }); }} style={{ ...inputStyle, width: 90, textAlign: 'right' }} />,
            usd(c.costPerSignup), usd(c.costPerCustomer),
            <select key="st" aria-label={`Status of ${c.name}`} value={c.status} disabled={!!busy} onChange={(e) => void act('status', { action: 'update', id: c.id, status: e.target.value })} style={inputStyle}><option value="active">Active</option><option value="paused">Paused</option><option value="ended">Ended</option></select>,
            <button key="r" type="button" className="gc-btn" disabled={!!busy} onClick={() => { if (confirm('Remove this campaign? Recorded visits stay.')) void act('remove', { action: 'remove', id: c.id }); }}>Remove</button>,
          ])} />
        </div>
        <p className="gc-muted" style={{ marginTop: 8 }}>Visitors are counted once per day. An account is credited to the campaign on the person’s first visit; “also assisted” counts those whose last visit was this campaign. Spend is what you type in. Status is a note for you: it does not stop a link from working.</p>
      </>}
    </div>
  );
}
