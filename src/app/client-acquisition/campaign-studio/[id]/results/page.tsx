'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card, Skeleton, fmtNum } from '@/components/acq/ui';
import CampaignFunnel from '@/components/acq/CampaignFunnel';
import type { CampaignResults } from '@/lib/studio/results/load';

const RANGE = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All time']];
const pct = (v: number | null) => (v === null ? 'Not enough data' : `${(v * 100).toFixed(1)}%`);
const money = (v: number, cur: string | null) => `${cur ?? ''} ${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div style={{ border: '1px solid #ede9fe', borderRadius: 14, padding: '12px 14px', background: '#fff' }}>
      <div className="acq-sub" style={{ fontSize: 12 }}>{label}</div>
      <div style={{ fontSize: typeof value === 'number' ? 26 : 18, fontWeight: 800, color: '#111827' }}>{typeof value === 'number' ? fmtNum(value) : value}</div>
      {note && <div className="acq-sub" style={{ fontSize: 11 }}>{note}</div>}
    </div>
  );
}
const Grid = ({ children }: { children: React.ReactNode }) => <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>{children}</div>;
function Table({ head, rows }: { head: string[]; rows: Array<Array<string | number>> }) {
  return (
    <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
      <thead><tr>{head.map((h) => <th key={h} scope="col" style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid #ede9fe' }}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={{ padding: '6px 8px', borderBottom: '1px solid #f5f3ff', wordBreak: 'break-word' }}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

export default function Results() {
  const { id } = useParams<{ id: string }>();
  const [range, setRange] = useState('30');
  const { data, error, reload } = useApi<CampaignResults>(`/api/studio/campaigns/${id}/results?days=${range}`);
  const [amount, setAmount] = useState(''); const [currency, setCurrency] = useState('NGN'); const [msg, setMsg] = useState('');
  useEffect(() => { if (data) { setAmount(data.spend.amount === null ? '' : String(data.spend.amount)); if (data.spend.currency) setCurrency(data.spend.currency); } }, [data]);
  if (error) return <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>;
  if (!data || data.range !== range) return <Skeleton h={240} />;
  const t = data.traffic, e = data.enquiries, o = data.outcomes, m = data.email, w = data.website;
  const hasPage = !!data.page; const hasSite = w.submissions > 0 || (w.formViews ?? 1) > 0;
  const max = Math.max(1, ...data.daily.map((d) => d.views));
  const saveSpend = async () => { setMsg(''); const r = await api(`/api/studio/campaigns/${id}/spend`, { method: 'PUT', body: { amount, currency } }); setMsg(r.ok ? 'Saved.' : r.error); if (r.ok) reload(); };

  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>
        <Link href={`/client-acquisition/campaign-studio/${id}`} className="acq-sub" style={{ fontSize: 13 }}>← Back to the campaign</Link>
        <h1 className="acq-page-title">{data.name}: results</h1>
        <p className="acq-sub">Counted from your landing page, your website form and your CRM. RUNVAX cannot see your advertising accounts, so impressions, reach, ad clicks and cost per click are not shown.</p>
        <select className="acq-input" aria-label="Period" value={range} onChange={(ev) => setRange(ev.target.value)} style={{ width: 'auto' }}>{RANGE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      {data.page && data.page.status !== 'published' && <p role="note" style={{ background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 12, padding: '10px 14px' }}>The landing page is not published, so nothing new is being counted.</p>}
      {t.views === 0 && e.submissions === 0 && !hasSite && <p className="acq-sub">No activity recorded in this period yet.</p>}

      <Card title="Enquiries" pad><Grid>
        <Stat label="Form submissions" value={e.submissions} />
        <Stat label="People who enquired" value={e.people} note={`${fmtNum(e.newContacts)} were new to your CRM`} />
        <Stat label="New leads opened" value={e.newLeads} />
        <Stat label="Conversion rate" value={pct(e.conversionRate)} note="Daily visitors who sent the form" />
      </Grid></Card>

      {hasSite && (
        <Card title="Form on your website" pad>
          <Grid>
            <Stat label="Form views" value={w.formViews ?? 'Not measured'} note={w.formViews === null ? 'Visitors asked not to be tracked' : 'Times the form was shown'} />
            <Stat label="People who saw the form" value={w.formViewers ?? 'Not measured'} note="Counted per day" />
            <Stat label="Enquiries" value={w.submissions} />
            <Stat label="Conversion rate" value={pct(w.conversionRate)} note="People who sent the form ÷ people who saw it. Not the same as the landing page rate." />
          </Grid>
          {w.pages.length > 0 && <Table head={['Page the form was on', 'Form views', 'Enquiries']} rows={w.pages.map((p) => [p.url, p.views, p.enquiries])} />}
          <p className="acq-sub" style={{ fontSize: 12 }}>Page views of your own website are not counted: RUNVAX only sees the form. Visitors whose browser asks not to be tracked are not counted in views, but their enquiries are.</p>
        </Card>
      )}

      {(hasPage || !hasSite) && <Card title="Landing page" pad>
        <Grid>
          <Stat label="Page views" value={t.views} />
          <Stat label="Daily unique visitors" value={t.dailyVisitors} note="The same person on two days counts twice" />
          <Stat label="Saw the form" value={t.formViews} />
          <Stat label="Button clicks" value={t.ctaClicks} />
          <Stat label="WhatsApp clicks" value={t.whatsappClicks} />
          <Stat label="Phone clicks" value={t.phoneClicks} />
          <Stat label="Email clicks" value={t.emailClicks} />
        </Grid>
        <p className="acq-sub" style={{ fontSize: 12 }}>Visitors whose browser asks not to be tracked, and automated visitors, are not counted here. Their enquiries are still counted above.</p>
        {data.daily.length > 0 && <Table head={['Day (UTC)', 'Views', '', 'Enquiries']} rows={data.daily.slice(-30).reverse().map((d) => [d.day, d.views, '▇'.repeat(Math.round((d.views / max) * 20)), d.enquiries])} />}
      </Card>}

      <CampaignFunnel id={id} range={range} />

      <Card title="What happened next" pad><Grid>
        <Stat label="Appointment requests" value={o.appointmentRequests} note="Sent through the page. A request is not a booking." />
        <Stat label="Appointments in your CRM" value={o.appointmentsBooked} note="For people after they enquired" />
        <Stat label="Confirmed or completed" value={o.appointmentsConfirmed} />
        <Stat label="Became customers" value={o.customers} note="Marked as customer after enquiring" />
      </Grid></Card>

      <Card title="Follow-up emails (CRM automations)" pad><Grid>
        <Stat label="Sent" value={m.sent} />
        <Stat label="Waiting for your approval" value={m.awaitingApproval} />
        <Stat label="Scheduled" value={m.scheduled} />
        <Stat label="Skipped or failed" value={m.skippedOrFailed} />
      </Grid></Card>

      <Card title="Where visitors came from" pad>
        {data.sources.length ? <Table head={['Source', 'Views', 'Daily visitors', 'Enquiries']} rows={data.sources.map((s) => [s.source, s.views, s.visitors, s.enquiries])} /> : <p className="acq-sub">Nothing yet.</p>}
        <p className="acq-sub" style={{ fontSize: 12 }}>Taken from your link&apos;s utm_source, or else the site the visitor came from, as reported by their browser.</p>
      </Card>
      <Card title="Enquiries by UTM tags" pad>
        {data.utm.length ? <Table head={['Source', 'Medium', 'Campaign', 'Content', 'Term', 'Enquiries']} rows={data.utm.map((u) => [u.source || '-', u.medium || '-', u.campaign || '-', u.content || '-', u.term || '-', u.enquiries])} />
          : <p className="acq-sub">None yet. Add UTM tags to the link you use in each ad, for example <code>?utm_source=facebook&amp;utm_medium=paid&amp;utm_campaign=my-offer</code>.</p>}
      </Card>

      <Card title="Ad spend (you report it)" pad>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="acq-input" aria-label="Amount spent" inputMode="decimal" placeholder="Total spent so far" value={amount} onChange={(ev) => setAmount(ev.target.value)} style={{ width: 180 }} />
          <input className="acq-input" aria-label="Currency" maxLength={3} value={currency} onChange={(ev) => setCurrency(ev.target.value.toUpperCase())} style={{ width: 80 }} />
          <button className="acq-btn" onClick={() => void saveSpend()}>Save</button>{msg && <span role="status" style={{ fontSize: 13 }}>{msg}</span>}
        </div>
        {data.spend.amount !== null && (
          <div style={{ marginTop: 10 }}>
            <Grid>
              <Stat label="Spend (reported by you)" value={money(data.spend.amount, data.spend.currency)} />
              <Stat label="Cost per person who enquired" value={data.spend.costPerEnquirer === null ? (range === 'all' ? 'Not enough data' : 'Choose "All time"') : money(data.spend.costPerEnquirer, data.spend.currency)} />
              <Stat label="Cost per customer" value={data.spend.costPerCustomer === null ? (range === 'all' ? 'No customers yet' : 'Choose "All time"') : money(data.spend.costPerCustomer, data.spend.currency)} />
            </Grid>
            <p className="acq-sub" style={{ fontSize: 12 }}>Based on the figure you typed, which covers only this campaign&apos;s landing page results. RUNVAX has not checked it.</p>
          </div>
        )}
      </Card>
    </div>
  );
}
