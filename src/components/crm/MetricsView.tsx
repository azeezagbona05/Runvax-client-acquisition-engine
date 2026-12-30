'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err, Title, sourceLabel, statusLabel } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';

interface Metric { id: string; label: string; value: number | null; unit: 'count' | 'percent' | 'hours' | 'minutes'; available: boolean; reason?: string; previous?: number | null; note?: string; href?: string; drill?: string }
interface Group { id: string; label: string; enabled: boolean; hidden: boolean; setup?: string; metrics: Metric[] }
type Bucket = { key: string; count: number }; type Day = { date: string; count: number };
interface Staff { staffId: string; name: string; booked: number; completed: number; noShow: number; cancelled: number; showRate: number | null; bookedHours: number; scheduledHours: number; utilisation: number | null }
interface Team { userId: string | null; name: string; leads: number; converted: number; conversion: number | null; tasksDone: number; dealsWon: number }
interface Data {
  range: { preset: string; from: string; to: string; days: number }; timezone: string; businessType: string; terms: { customers: string; appointments: string }; scope: 'all' | 'mine'; truncated: boolean;
  today: Metric[]; groups: Group[]; series: Record<'leads' | 'appointments' | 'conversations' | 'emails' | 'customers', Day[]>;
  breakdowns: Record<'leadSources' | 'leadStatus' | 'appointmentsByService' | 'appointmentsByStatus' | 'appointmentsByWeekday' | 'leadQualification' | 'openByStage' | 'wonBySource' | 'activityByKind' | 'lostReasons', Bucket[]>; stageDays: { stage: string; days: number; moves: number }[];
  staff: Staff[] | null; team: Team[] | null; businessTypes: { id: string; label: string }[];
}
const PRESETS: [string, string][] = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['month', 'This month'], ['last_month', 'Last month'], ['custom', 'Custom']];

const fmt = (m: Metric) => (m.value === null ? '—' : m.unit === 'percent' ? `${m.value}%` : m.unit === 'minutes' ? `${m.value} min` : m.unit === 'hours' ? `${m.value} h` : m.value.toLocaleString());
function Delta({ m }: { m: Metric }) {
  if (m.previous === undefined || m.previous === null || m.value === null) return null;
  const d = Math.round((m.value - m.previous) * 10) / 10;
  const unit = m.unit === 'percent' ? ' pts' : '';
  return <small style={{ display: 'block', color: 'var(--sub)', fontSize: 12 }}>{d === 0 ? 'No change' : `${d > 0 ? '▲ +' : '▼ '}${d}${unit}`} vs previous period ({m.unit === 'percent' ? `${m.previous}%` : m.previous})</small>;
}
const records = (metric: string, period: string) => `/crm/reports/records?metric=${encodeURIComponent(metric)}&${period}`;
function Tile({ m, period }: { m: Metric; period: string }) {
  const href = m.drill ? records(m.drill, period) : m.href;
  const label = href ? <Link href={href} style={{ textDecoration: 'underline' }}>{m.label}</Link> : m.label;
  return (
    <div className="crm-stat" style={m.available ? undefined : { background: 'var(--brand-faint)' }}>
      <b aria-label={m.available ? undefined : 'Not available'}>{fmt(m)}</b><span>{label}</span>
      <Delta m={m} />
      {m.note && m.available && <small style={{ display: 'block', color: 'var(--sub)', fontSize: 12 }}>{m.note}</small>}
      {(!m.available || (m.value === null && m.reason)) && <small style={{ display: 'block', color: 'var(--sub)', fontSize: 12 }}>{m.reason}</small>}
    </div>
  );
}

/** Plain inline-SVG bars: one per day, with a text summary and a hidden data table for screen readers. */
function BarChart({ title, data }: { title: string; data: Day[] }) {
  const total = data.reduce((s, x) => s + x.count, 0), max = Math.max(1, ...data.map((x) => x.count)), w = 100 / Math.max(1, data.length);
  return (
    <figure style={{ margin: 0 }}>
      <figcaption style={{ fontSize: 13, fontWeight: 600 }}>{title} <span style={{ fontWeight: 400, color: 'var(--sub)' }}>· {total} in total</span></figcaption>
      {total === 0 ? <p className="acq-sub" style={{ margin: '6px 0 0' }}>Nothing in this period.</p> : (
        <svg role="img" aria-label={`${title}: ${total} in total, busiest day ${max}`} viewBox="0 0 100 40" preserveAspectRatio="none" style={{ width: '100%', height: 90, marginTop: 6 }}>
          {data.map((x, i) => <rect key={x.date} x={i * w + w * 0.1} width={w * 0.8} y={40 - (x.count / max) * 38} height={(x.count / max) * 38} fill="var(--brand, #2563eb)"><title>{`${x.date}: ${x.count}`}</title></rect>)}
        </svg>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--sub)' }}><span>{data[0]?.date}</span><span>{data[data.length - 1]?.date}</span></div>
    </figure>
  );
}
function Breakdown({ title, rows, label, link }: { title: string; rows: Bucket[]; label?: (k: string) => string; link?: (k: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div>
      <h4 style={{ margin: '0 0 6px', fontSize: 13 }}>{title}</h4>
      {rows.length === 0 || rows.every((r) => r.count === 0) ? <p className="acq-sub" style={{ margin: 0 }}>Nothing in this period.</p> : (
        <table className="crm-table"><tbody>{rows.map((r) => (
          <tr key={r.key}><td style={{ width: '38%' }}>{link ? <Link href={link(r.key)} style={{ textDecoration: 'underline' }}>{label ? label(r.key) : r.key}</Link> : label ? label(r.key) : r.key}</td>
            <td><div aria-hidden style={{ height: 8, borderRadius: 4, background: 'var(--brand, #2563eb)', width: `${(r.count / max) * 100}%`, minWidth: r.count ? 4 : 0 }} /></td>
            <td style={{ textAlign: 'right', width: 48 }}><b>{r.count}</b></td></tr>))}</tbody></table>
      )}
    </div>
  );
}
const words = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ').replace('No show', 'No-show');
const pctText = (v: number | null) => (v === null ? '—' : `${v}%`);

export default function MetricsView() {
  const [preset, setPreset] = useState('30d'), [from, setFrom] = useState(''), [to, setTo] = useState('');
  const qs = preset === 'custom' ? (from && to ? `from=${from}&to=${to}` : null) : `preset=${preset}`;
  const { data: d, error, reload } = useApi<Data>(qs ? `/api/crm-core/metrics?${qs}` : null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const manager = d?.scope === 'all';
  // Drill-down uses the dates the figures were counted over, so the two always agree.
  const period = d ? `from=${d.range.from}&to=${d.range.to}` : '';
  const by = (metric: string) => (k: string) => records(`${metric}:${k}`, period);
  const save = async (body: { businessType?: string; hiddenGroups?: string[] }) => {
    setBusy(true); setMsg('');
    const r = await api('/api/crm-core/metrics/settings', { method: 'POST', body }); setBusy(false);
    if (r.ok) reload(); else setMsg(r.error);
  };
  const toggle = (g: Group) => { if (!d) return; const hidden = d.groups.filter((x) => x.hidden && x.id !== g.id).map((x) => x.id); if (!g.hidden) hidden.push(g.id); void save({ hiddenGroups: hidden }); };

  return (
    <>
      <Title title="Reports" sub="Every figure is counted from your organization's own records. Anything that cannot be counted says so instead of showing a guess." />
      <div role="group" aria-label="Date range" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '4px 0 14px' }}>
        <div className="crm-presets">{PRESETS.map(([id, label]) => <button key={id} type="button" className={`acq-btn${preset === id ? ' acq-btn-primary' : ''}`} aria-pressed={preset === id} onClick={() => setPreset(id)}>{label}</button>)}</div>
        {preset === 'custom' && <>
          <label className="crm-date" style={{ fontSize: 13 }}>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="crm-date" style={{ fontSize: 13 }}>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </>}
        {d && <span className="acq-faint" style={{ fontSize: 12.5 }}>{d.range.from} to {d.range.to} · {d.timezone}</span>}
      </div>
      <Err msg={error || msg} />
      {preset === 'custom' && !qs && <p className="acq-sub">Choose a start and end date.</p>}
      {!d && !error && qs && <Skeleton h={120} />}
      {d && (
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          {d.scope === 'mine' && <p className="acq-faint" style={{ fontSize: 12.5 }}>You are seeing the {d.terms.customers.toLowerCase()} and conversations assigned to you or to nobody. Appointment and follow-up figures cover the whole organization.</p>}
          {d.truncated && <p role="alert" className="crm-err">This period has more records than can be charted at once, so charts may be incomplete. Pick a shorter range.</p>}

          <Card title="Today"><div className="crm-grid">{d.today.map((m) => <Tile key={m.id} m={m} period="preset=today" />)}</div></Card>

          {d.groups.filter((g) => !g.hidden).map((g) => (
            <Card key={g.id} title={g.label}>
              {!g.enabled ? <p className="acq-sub">{g.setup}</p> : <div className="crm-grid">{g.metrics.map((m) => <Tile key={m.id} m={m} period={period} />)}</div>}
            </Card>
          ))}

          <>
            <Card title="Trends"><div style={{ display: 'grid', gap: 18, gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))' }}>
              <BarChart title="New leads per day" data={d.series.leads} /><BarChart title={`${d.terms.appointments} per day`} data={d.series.appointments} />
              <BarChart title="Conversations per day" data={d.series.conversations} /><BarChart title="Automated emails sent per day" data={d.series.emails} />
              <BarChart title={`New ${d.terms.customers.toLowerCase()} per day`} data={d.series.customers} />
            </div></Card>
            <Card title="Breakdowns"><div style={{ display: 'grid', gap: 18, gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))' }}>
              <Breakdown title="Leads by source" rows={d.breakdowns.leadSources} label={sourceLabel} link={by('leadSource')} /><Breakdown title="Leads by status" rows={d.breakdowns.leadStatus} label={statusLabel} link={by('leadStatus')} />
              <Breakdown title="Leads by qualification" rows={d.breakdowns.leadQualification} label={words} link={by('qualification')} />
              <Breakdown title="Open opportunities by stage" rows={d.breakdowns.openByStage} /><Breakdown title="Sales won by source" rows={d.breakdowns.wonBySource} label={sourceLabel} />
              <Breakdown title="Why opportunities were lost" rows={d.breakdowns.lostReasons} link={by('lostReason')} />
              <div><h4 style={{ margin: '0 0 6px', fontSize: 13 }}>Average time in each stage</h4>
                {d.stageDays.length === 0 ? <p className="acq-sub" style={{ margin: 0 }}>No opportunity with a recorded start left a stage in this period. Stage moves are recorded from the day this was switched on.</p> : (
                  <table className="crm-table"><tbody>{d.stageDays.map((s, i) => <tr key={i}><td>{s.stage}</td><td style={{ textAlign: 'right' }}><b>{s.days} day{s.days === 1 ? '' : 's'}</b> <span className="acq-faint">over {s.moves} move{s.moves === 1 ? '' : 's'}</span></td></tr>)}</tbody></table>)}</div>
              <Breakdown title="Activity by type" rows={d.breakdowns.activityByKind} label={words} link={by('activityKind')} />
              <Breakdown title={`${d.terms.appointments} by service`} rows={d.breakdowns.appointmentsByService} /><Breakdown title={`${d.terms.appointments} by weekday`} rows={d.breakdowns.appointmentsByWeekday} />
              <Breakdown title={`${d.terms.appointments} by status`} rows={d.breakdowns.appointmentsByStatus} label={words} />
            </div></Card>
          </>

          {manager && d.staff && (
            <Card title="Staff performance">
              {d.staff.length === 0 ? <p className="acq-sub">Add team members under Availability &amp; Staff.</p> : (
                <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Team member</th><th>Booked</th><th>Completed</th><th>No-shows</th><th>Cancelled</th><th>Show rate</th><th>Booked hours</th><th>Rostered hours</th><th>Utilisation</th></tr></thead>
                  <tbody>{d.staff.map((s) => <tr key={s.staffId}><td data-primary><b>{s.name}</b></td><td data-label="Booked">{s.booked}</td><td data-label="Completed">{s.completed}</td><td data-label="No-shows">{s.noShow}</td><td data-label="Cancelled">{s.cancelled}</td><td data-label="Show rate">{pctText(s.showRate)}</td><td data-label="Booked hours">{s.bookedHours}</td><td data-label="Rostered hours">{s.scheduledHours}</td><td data-label="Utilisation">{pctText(s.utilisation)}</td></tr>)}</tbody></table>
                  <p className="acq-faint" style={{ fontSize: 12 }}>Utilisation is booked hours of started appointments divided by the hours the person is rostered; time off is not subtracted.</p></div>
              )}
            </Card>
          )}
          {manager && d.team && (
            <Card title="Team">
              {d.team.length === 0 ? <p className="acq-sub">Nothing in this period.</p> : <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Owner</th><th>Leads</th><th>Converted</th><th>Conversion</th><th>Tasks done</th><th>Sales won</th></tr></thead>
                <tbody>{d.team.map((t) => <tr key={t.userId ?? 'none'}><td data-primary><b>{t.name}</b></td><td data-label="Leads">{t.leads}</td><td data-label="Converted">{t.converted}</td><td data-label="Conversion">{pctText(t.conversion)}</td><td data-label="Tasks done">{t.tasksDone}</td><td data-label="Sales won">{t.dealsWon}</td></tr>)}</tbody></table></div>}
            </Card>
          )}

          {manager && (
            <Card title="Download as CSV">
              <p className="acq-sub" style={{ marginTop: 0 }}>For the date range above. Opens in Excel or Google Sheets.</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {([['leads', 'Leads'], ['appointments', 'Appointments'], ['conversations', 'Conversations'], ['emails', 'Automated emails'], ['email_activity', 'All email activity']] as const).map(([r, label]) => <a key={r} className="acq-btn" href={`/api/crm-core/reports/export?report=${r}&${qs}`}>{label}</a>)}
              </div>
            </Card>
          )}

          {manager && (
            <Card title="Report settings">
              <div style={{ display: 'grid', gap: 12 }}>
                <label style={{ fontSize: 13 }}>Business type (changes wording only){' '}
                  <select value={d.businessType} disabled={busy} onChange={(e) => void save({ businessType: e.target.value })}>{d.businessTypes.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select>
                </label>
                <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend style={{ fontSize: 13 }}>Show these sections</legend>
                  <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>{d.groups.map((g) => <label key={g.id} style={{ fontSize: 13 }}><input type="checkbox" checked={!g.hidden} disabled={busy} onChange={() => toggle(g)} /> {g.label}</label>)}</div>
                </fieldset>
              </div>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
