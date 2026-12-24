'use client';

import { useState } from 'react';
import { Data, Header, Notice, RangePicker, Stat, Table, num, pct, useAdminData } from '@/components/growth/ui';
import type { Section } from '@/lib/growth/metrics';
import type { conversionData } from '@/lib/growth/conversion';

type Conv = Awaited<ReturnType<typeof conversionData>>;
const rate = (a: number, b: number) => (b ? pct(a / b) : '–');

export default function ConversionPage() {
  const [days, setDays] = useState(28);
  const { data, error, loading, reload } = useAdminData<{ conversion: Section<Conv> }>(`/api/growth/conversion?days=${days}`);
  return (
    <div className="gc-page">
      <Header title="Conversion Optimisation" right={<RangePicker days={days} set={setDays} loading={loading} reload={() => void reload()} />}>
        Where people drop out between visiting and paying.
      </Header>
      {error && <Notice>{error}</Notice>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 16 }}>Loading…</p>}
      {data && <Data of={data.conversion} name="Account data">{(c) => <>
        {!c.trackingSince && <Notice><b>No visits recorded yet</b>, so only the account steps have numbers.</Notice>}
        <div className="gc-grid" style={{ marginTop: 16 }}>
          <Stat label="Visitors" value={num(c.funnel.visitors)} />
          <Stat label="Opened sign-up" value={num(c.funnel.signupPage)} note={`${rate(c.funnel.signupPage, c.funnel.visitors)} of visitors`} />
          <Stat label="Accounts created" value={num(c.funnel.accounts)} note="All new accounts, tracked or not" />
          <Stat label="Verified email" value={num(c.funnel.verified)} note={`${rate(c.funnel.verified, c.funnel.accounts)} of accounts`} />
          <Stat label="Used the product" value={num(c.funnel.activated)} note={`${rate(c.funnel.activated, c.funnel.accounts)} ran a search or saved a prospect`} />
          <Stat label="Paid" value={num(c.funnel.paying)} note={`${rate(c.funnel.paying, c.funnel.accounts)} of accounts, to date`} />
        </div>
        <p className="gc-muted" style={{ marginTop: 8 }}>Visitor steps count only people who were signed out and allow tracking; account steps count every new account. So accounts can be higher than sign-up page visitors.</p>
        <h2 className="gc-h2">What to fix</h2>
        <div className="gc-card">{c.insights.length ? <ul style={{ listStyle: 'disc', paddingLeft: 18, display: 'grid', gap: 6, fontSize: 13 }}>{c.insights.map((i) => <li key={i}>{i}</li>)}</ul> : <p className="gc-muted">Nothing stands out, or there is not yet enough traffic to say anything reliable (at least 50 visitors to a page, 10 new accounts).</p>}</div>
        <h2 className="gc-h2">Landing pages</h2>
        <div className="gc-card"><Table head={['Page', 'Visitors', 'Opened sign-up', 'Rate', 'Accounts']} empty="No landings in this period." rows={c.pages.map((p) => [p.path, num(p.visitors), num(p.reached), rate(p.reached, p.visitors), num(p.accounts)])} /></div>
      </>}</Data>}
    </div>
  );
}
