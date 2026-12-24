'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { SlidersHorizontal } from 'lucide-react';
import { useApi, useSchedConfig, fmtIn, APPT_LABEL, type Appt } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import { NewAppointment } from '@/components/crm/Booking';

type View = 'day' | 'week' | 'month' | 'list';
const ymd = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
const colour = (s: string) => (s === 'confirmed' ? '#dcfce7' : s === 'pending_confirmation' ? '#fef3c7' : s === 'completed' ? '#dbeafe' : '#f1f5f9');

export default function Calendar() {
  const { data: cfg } = useSchedConfig(); const tz = cfg?.settings.timezone ?? 'UTC';
  const [view, setView] = useState<View>('week'); const [anchor, setAnchor] = useState(() => new Date()); const [staffId, setStaffId] = useState('');
  const [serviceId, setServiceId] = useState(''); const [locationId, setLocationId] = useState(''); const [cancelled, setCancelled] = useState(false); const [adding, setAdding] = useState(false); const [filtersOpen, setFiltersOpen] = useState(false);
  // The visible range is computed from the anchor date as a calendar date in the organization's zone, widened by a day each side to cover zone offsets.
  const range = useMemo(() => {
    const [y, m, d] = ymd(anchor, tz).split('-').map(Number);
    let a: Date, b: Date;
    if (view === 'day') { a = new Date(Date.UTC(y, m - 1, d)); b = new Date(Date.UTC(y, m - 1, d + 1)); }
    else if (view === 'week') { const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); a = new Date(Date.UTC(y, m - 1, d - ((wd + 6) % 7))); b = new Date(a.getTime() + 7 * 86_400_000); }
    else if (view === 'month') { a = new Date(Date.UTC(y, m - 1, 1)); b = new Date(Date.UTC(y, m, 1)); }
    else { a = new Date(Date.UTC(y, m - 1, d)); b = new Date(a.getTime() + 30 * 86_400_000); }
    return { a, b, from: new Date(a.getTime() - 86_400_000).toISOString(), to: new Date(b.getTime() + 86_400_000).toISOString() };
  }, [anchor, view, tz]);
  const { data, error, reload } = useApi<{ appointments: Appt[]; campaign: { id: string; campaignId: string; who: string; startsAt: string }[] }>(`/api/crm-core/scheduling/appointments?from=${range.from}&to=${range.to}&staffId=${staffId}&serviceId=${serviceId}&locationId=${locationId}&limit=500`);
  const live = (data?.appointments ?? []).filter((a) => a.startsAt && (cancelled || a.status !== 'cancelled') && a.status !== 'requested');
  // Campaign meetings have no service, staff member or location, so any of those filters leaves them out.
  const meetings: Appt[] = staffId || serviceId || locationId ? [] : (data?.campaign ?? []).map((m) => ({ id: m.id, status: 'campaign', startsAt: m.startsAt, endsAt: null, serviceName: 'Campaign meeting', staffId: null, staffName: null, source: m.campaignId, notes: null, contactId: '', contact: { id: '', name: m.who, email: null, phone: null } }));
  const shown = [...live, ...meetings].sort((x, y) => (x.startsAt! < y.startsAt! ? -1 : 1));
  const inRange = shown.filter((a) => { const k = ymd(new Date(a.startsAt!), tz); return k >= range.a.toISOString().slice(0, 10) && k < range.b.toISOString().slice(0, 10); });
  const byDay = new Map<string, Appt[]>(); inRange.forEach((a) => { const k = ymd(new Date(a.startsAt!), tz); byDay.set(k, [...(byDay.get(k) ?? []), a]); });
  const days: string[] = []; for (let t = range.a.getTime(); t < range.b.getTime(); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
  const move = (n: number) => { const x = new Date(anchor); if (view === 'month') x.setMonth(x.getMonth() + n); else x.setDate(x.getDate() + n * (view === 'week' ? 7 : view === 'list' ? 30 : 1)); setAnchor(x); };
  const title = view === 'month' ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(range.a) : view === 'day' ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }).format(range.a) : `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(range.a)} – ${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(range.b.getTime() - 86_400_000))}`;
  const item = (a: Appt) => <Link className="crm-cal-item" key={a.id} href={a.status === 'campaign' ? `/client-acquisition/campaigns/${a.source}` : `/crm/appointments/${a.id}`} title={`${APPT_LABEL[a.status] ?? 'Campaign meeting'} · ${a.contact?.name ?? ''}`} style={{ display: 'block', background: a.status === 'campaign' ? '#f3e8ff' : colour(a.status), textDecoration: a.status === 'cancelled' ? 'line-through' : 'none', borderRadius: 6, padding: '3px 6px', fontSize: 12, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><b>{fmtIn(a.startsAt, tz, { hour: '2-digit', minute: '2-digit' })}</b> {a.contact?.name || a.contact?.email || 'Customer'} · {a.serviceName}{a.staffName ? ` · ${a.staffName}` : ''}</Link>;
  return (
    <>
      <Title title="Calendar" sub={`Showing ${tz} time. Requests without a time are in the list. Campaign meetings are in purple and do not block booking slots.`} right={<button className="acq-btn acq-btn-primary" onClick={() => setAdding((v) => !v)}>New appointment</button>} />
      {adding && <NewAppointment tz={tz} done={() => { setAdding(false); reload(); }} />}
      <Err msg={error} />
      <Card>
        <div className="crm-bar crm-cal-bar">
          <button className="acq-btn" onClick={() => move(-1)} aria-label="Previous">←</button><button className="acq-btn" onClick={() => setAnchor(new Date())}>Today</button><button className="acq-btn" onClick={() => move(1)} aria-label="Next">→</button>
          <b className="crm-cal-title" style={{ margin: '0 8px' }}>{title}</b>
          <span className="crm-cal-space" style={{ flex: 1 }} />
          {(['day', 'week', 'month', 'list'] as View[]).map((v) => <button key={v} className={`acq-btn crm-cal-view${view === v ? ' acq-btn-primary' : ''}`} aria-pressed={view === v} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}
          <button type="button" className="acq-btn crm-filter-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)}><SlidersHorizontal size={16} aria-hidden="true" /> Filters{[staffId, serviceId, locationId, cancelled].filter(Boolean).length ? ` (${[staffId, serviceId, locationId, cancelled].filter(Boolean).length})` : ''}</button>
          <div className={`crm-filter-fields${filtersOpen ? ' open' : ''}`}>
          <select className="acq-input" aria-label="Staff" value={staffId} onChange={(e) => setStaffId(e.target.value)} style={{ width: 'auto' }}><option value="">All staff</option>{cfg?.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select className="acq-input" aria-label="Service" value={serviceId} onChange={(e) => setServiceId(e.target.value)} style={{ width: 'auto' }}><option value="">All services</option>{cfg?.services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          {(cfg?.locations.length ?? 0) > 0 && <select className="acq-input" aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)} style={{ width: 'auto' }}><option value="">All locations</option>{cfg!.locations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
          <label className="acq-faint" style={{ fontSize: 12.5, display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={cancelled} onChange={(e) => setCancelled(e.target.checked)} /> Show cancelled</label>
          </div>
        </div>
        {!data && !error ? <Skeleton h={200} /> : view === 'month' ? (
          <div className="crm-month" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0,1fr))', gap: 4 }}>
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="acq-faint" style={{ fontSize: 12, fontWeight: 700 }}>{d}</div>)}
            {Array.from({ length: (new Date(range.a).getUTCDay() + 6) % 7 }).map((_, i) => <div key={'p' + i} />)}
            {days.map((k) => <div className="crm-day" key={k} style={{ border: '1px solid var(--line)', borderRadius: 8, minHeight: 92, padding: 4 }}>{byDay.has(k) && <span className="crm-day-count" aria-hidden="true">{byDay.get(k)!.length}</span>}<button type="button" className="acq-faint" aria-label={`Open ${k}${byDay.has(k) ? `, ${byDay.get(k)!.length} booked` : ''}`} onClick={() => { setAnchor(new Date(`${k}T12:00:00Z`)); setView('day'); }} style={{ fontSize: 12, background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>{+k.slice(8)}</button>{(byDay.get(k) ?? []).slice(0, 3).map(item)}{(byDay.get(k)?.length ?? 0) > 3 && <button type="button" className="acq-faint" onClick={() => { setAnchor(new Date(`${k}T12:00:00Z`)); setView('day'); }} style={{ fontSize: 11.5, background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>+{byDay.get(k)!.length - 3} more</button>}</div>)}
          </div>
        ) : view === 'week' ? (
          <div className="crm-week" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
            {days.map((k) => <div key={k} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 8, minHeight: 140 }}><b style={{ fontSize: 13 }}>{new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(k))}</b>{(byDay.get(k) ?? []).map(item)}</div>)}
          </div>
        ) : view === 'day' ? (
          (byDay.get(days[0]) ?? []).length === 0 ? <p className="acq-sub">Nothing booked this day.</p> : <div>{(byDay.get(days[0]) ?? []).map(item)}</div>
        ) : (
          inRange.length === 0 ? <p className="acq-sub">Nothing booked in the next 30 days.</p> : <div>{days.filter((k) => byDay.get(k)).map((k) => <div key={k} style={{ marginBottom: 10 }}><b>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(k))}</b>{byDay.get(k)!.map(item)}</div>)}</div>
        )}
      </Card>
    </>
  );
}
