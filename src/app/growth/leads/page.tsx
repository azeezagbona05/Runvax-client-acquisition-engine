'use client';

import { useState } from 'react';
import { Data, Header, Notice, RangePicker, Stat, Table, inputStyle, num, useAdminData } from '@/components/growth/ui';
import type { Section } from '@/lib/growth/metrics';
import type { Lead, revenueBySource, searchesBehindSignups } from '@/lib/growth/leads';
import { CHANNEL_LABELS, CHANNELS, type Channel } from '@/lib/growth/sources';
import { formatMoney, STAGE_LABEL, STAGES, type Stage } from '@/lib/growth/revenueShared';

interface Payload {
  list: Section<{ leads: Lead[]; truncated: boolean }>;
  revenue: Section<Awaited<ReturnType<typeof revenueBySource>>>;
  searches: Section<Awaited<ReturnType<typeof searchesBehindSignups>>>;
}
const channel = (c: string | null) => (c ? CHANNEL_LABELS[c as Channel] ?? (c === 'unknown' ? 'No recorded source' : c) : 'No recorded source');
const SHOWN = 100;

export default function LeadsPage() {
  const [days, setDays] = useState(28);
  const [touch, setTouch] = useState<'first' | 'last'>('first');
  const [source, setSource] = useState('');
  const [stage, setStage] = useState('');
  const { data, error, loading, reload } = useAdminData<Payload>(`/api/growth/leads?days=${days}&touch=${touch}`);
  const leads = data?.list.status === 'ok' ? data.list.data.leads : [];
  const shown = leads.filter((l) => (!source || (source === 'none' ? !l.firstChannel : l.firstChannel === source)) && (!stage || l.stage === stage));

  return (
    <div className="gc-page">
      <Header title="Leads & Attribution" right={<RangePicker days={days} set={setDays} loading={loading} reload={() => void reload()} options={[7, 28, 90, 365]} />}>
        Every new account, where it came from, how far it got, and which sources bring money.
      </Header>
      {error && <Notice>{error}</Notice>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 16 }}>Loading…</p>}
      {data && <>
        <div style={{ display: 'flex', gap: 6, marginTop: 16, alignItems: 'center' }} role="group" aria-label="Which visit gets the credit">
          <span className="gc-muted">Credit the</span>
          {(['first', 'last'] as const).map((t) => <button key={t} type="button" className="gc-btn" aria-pressed={touch === t} onClick={() => setTouch(t)}>{t === 'first' ? 'first visit' : 'last visit'}</button>)}
        </div>

        <Data of={data.revenue} name="Payment data">{(r) => <>
          <h2 className="gc-h2">Money received in this period</h2>
          <div className="gc-grid">
            <Stat label="After refunds" value={<span style={{ fontSize: 22 }}>{formatMoney(r.total)}</span>} note="Each currency is kept separate" />
            <Stat label="Paying customers" value={num(r.customers)} />
            <Stat label="Payments" value={num(r.payments)} />
          </div>
          <div className="gc-two" style={{ marginTop: 12 }}>
            <div className="gc-card"><div className="gc-label">By channel</div><Table head={['Channel', 'Customers', 'Money']} empty="No payments in this period." rows={r.byChannel.map((x) => [channel(x.key), num(x.customers), formatMoney(x.revenue)])} /></div>
            <div className="gc-card"><div className="gc-label">By landing page</div><Table head={['Page', 'Customers', 'Money']} empty="No payments from a tracked landing page." rows={r.byLanding.map((x) => [x.key, num(x.customers), formatMoney(x.revenue)])} /></div>
            <div className="gc-card"><div className="gc-label">By campaign</div><Table head={['Campaign', 'Customers', 'Money']} empty="No payments from a tagged campaign." rows={r.byCampaign.map((x) => [x.key, num(x.customers), formatMoney(x.revenue)])} /></div>
            <div className="gc-card"><div className="gc-label">Searches behind sign-ups (estimate)</div>
              <Data of={data.searches} name="Google Search Console">{(s) => <Table head={['Landing page', 'Accounts', 'Top searches for that page']} empty="No accounts came from organic search in this period." rows={s.map((x) => [x.page, num(x.accounts), <span key="q" style={{ textAlign: 'left', display: 'block' }}>{x.queries.join(', ') || 'Google shows none'}</span>])} />}</Data>
              <p className="gc-muted" style={{ marginTop: 6 }}>Google never says which search a particular person used. These are the searches that led people to the page they signed up from.</p>
            </div>
          </div>
        </>}</Data>

        <Data of={data.list} name="Account data">{(list) => <>
          <h2 className="gc-h2">New accounts</h2>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            <select aria-label="Filter by first channel" value={source} onChange={(e) => setSource(e.target.value)} style={inputStyle}><option value="">All sources</option>{CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}<option value="none">No recorded source</option></select>
            <select aria-label="Filter by stage" value={stage} onChange={(e) => setStage(e.target.value)} style={inputStyle}><option value="">All stages</option>{STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s as Stage]}</option>)}</select>
            <a className="gc-btn" href={`/api/growth/leads?days=${days}&format=csv`}>Download CSV</a>
            <span className="gc-muted">{num(shown.length)} of {num(leads.length)}{list.truncated ? ' (newest 2,000 only)' : ''}</span>
          </div>
          <div className="gc-card">
            <Table head={['Account', 'Joined', 'Stage', 'First source', 'Landing page', 'Campaign', 'Last source', 'Paid to date']} empty="No accounts match." rows={shown.slice(0, SHOWN).map((l) => [
              <div key="a" style={{ textAlign: 'left' }}><b>{l.name || '—'}</b><div className="gc-muted">{l.email}</div></div>,
              l.joined, STAGE_LABEL[l.stage], <span key="s">{channel(l.firstChannel)}{l.referrer ? <span className="gc-muted"> · {l.referrer}</span> : null}</span>, l.landing ?? '–', l.campaign ?? '–', l.lastChannel ? channel(l.lastChannel) : '–', formatMoney(l.revenue),
            ])} />
            {shown.length > SHOWN && <p className="gc-muted" style={{ marginTop: 8 }}>Showing the newest {SHOWN}. The CSV has all of them.</p>}
          </div>
          <p className="gc-muted" style={{ marginTop: 8 }}>The download contains names and email addresses. It is recorded in the audit log; handle the file as personal data.</p>
        </>}</Data>
      </>}
    </div>
  );
}
