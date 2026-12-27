'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useApi, useSchedConfig, fmtIn, APPT_LABEL, apptTone, type Appt } from '@/components/crm/api';
import { Err, Pill } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import { addDays, dayKey, daysFor, lanes, minuteOfDay, step, weekday, type View } from './calendarLayout';
import './calendar.css';

const PALETTE = ['#2563eb', '#0d9488', '#ea580c', '#db2777', '#16a34a', '#ca8a04', '#0891b2', '#dc2626'];
const CAMPAIGN = '#9333ea';
const HOUR = 56;
const WEEKDAY_HEADS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const VIEWS: View[] = ['month', 'week', 'day', 'agenda'];
/** Formats a 'YYYY-MM-DD' key, which is already a calendar date and needs no zone shift. */
const say = (key: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(new Date(`${key}T00:00:00Z`));
const who = (a: Appt) => a.contact?.name || a.contact?.email || a.contact?.phone || 'Customer';
const href = (a: Appt) => (a.status === 'campaign' ? `/client-acquisition/campaigns/${a.source}` : `/crm/appointments/${a.id}`);
const state = (s: string) => (s === 'pending_confirmation' ? ' is-pending' : s === 'cancelled' || s === 'no_show' ? ' is-off' : s === 'completed' ? ' is-done' : '');

function until(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 60) return `in ${Math.max(min, 1)} min`;
  if (min < 48 * 60) return `in ${Math.round(min / 60)} h`;
  return `in ${Math.round(min / 1440)} days`;
}

/** The appointment calendar. `version` changes when the page books something, so the calendar asks again. */
export function CalendarBoard({ version = 0 }: { version?: number }) {
  const { data: cfg } = useSchedConfig(); const tz = cfg?.settings.timezone ?? 'UTC';
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t); }, []);
  const today = dayKey(now, tz);
  const [view, setView] = useState<View>('month'); const [picked, setPicked] = useState<string | null>(null);
  const anchor = picked ?? today;
  const [staffId, setStaffId] = useState(''); const [serviceId, setServiceId] = useState(''); const [locationId, setLocationId] = useState('');
  const [cancelled, setCancelled] = useState(false); const [filtersOpen, setFiltersOpen] = useState(false);

  const days = daysFor(anchor, view);
  // Widened by a day each side to cover zone offsets.
  const from = `${addDays(days[0], -1)}T00:00:00.000Z`; const to = `${addDays(days[days.length - 1], 2)}T00:00:00.000Z`;
  const { data, error } = useApi<{ appointments: Appt[]; campaign: { id: string; campaignId: string; who: string; startsAt: string }[] }>(`/api/crm-core/scheduling/appointments?from=${from}&to=${to}&staffId=${staffId}&serviceId=${serviceId}&locationId=${locationId}&limit=500&v=${version}`);
  // The next booking is looked up on its own, so it is right whichever month is on screen.
  const { data: upcoming } = useApi<{ appointments: Appt[] }>(`/api/crm-core/scheduling/appointments?scope=upcoming&limit=50&v=${version}`);

  const colourOf = (a: Appt) => {
    if (a.status === 'campaign') return CAMPAIGN;
    if (!a.serviceName) return '#64748b';
    const i = cfg?.services.findIndex((s) => s.name === a.serviceName) ?? -1;
    return PALETTE[(i < 0 ? (a.serviceName ?? '').split('').reduce((n, c) => n + c.charCodeAt(0), 0) : i) % PALETTE.length];
  };
  const tint = (a: Appt) => ({ '--c': colourOf(a) }) as React.CSSProperties;
  const time = (a: Appt) => fmtIn(a.startsAt, tz, { hour: '2-digit', minute: '2-digit' });

  const live = (data?.appointments ?? []).filter((a) => a.startsAt && (cancelled || a.status !== 'cancelled') && a.status !== 'requested');
  // Campaign meetings have no service, staff member or location, so any of those filters leaves them out.
  const meetings: Appt[] = staffId || serviceId || locationId ? [] : (data?.campaign ?? []).map((m) => ({ id: m.id, status: 'campaign', startsAt: m.startsAt, endsAt: null, serviceName: 'Campaign meeting', staffId: null, staffName: null, source: m.campaignId, notes: null, contactId: '', contact: { id: '', name: m.who, email: null, phone: null } }));
  const byDay = new Map<string, Appt[]>(days.map((d) => [d, []]));
  [...live, ...meetings].sort((x, y) => Date.parse(x.startsAt!) - Date.parse(y.startsAt!)).forEach((a) => byDay.get(dayKey(new Date(a.startsAt!), tz))?.push(a));
  const on = (d: string) => byDay.get(d) ?? [];
  const total = days.reduce((n, d) => n + on(d).length, 0);
  const max = Math.max(1, ...days.map((d) => on(d).length));
  const busiest = total ? days.reduce((b, d) => (on(d).length > on(b).length ? d : b)) : null;
  const next = (upcoming?.appointments ?? []).find((a) => a.startsAt && Date.parse(a.startsAt) > now.getTime() && (a.status === 'confirmed' || a.status === 'pending_confirmation'));
  const selected = view === 'month' && !days.includes(anchor) ? days[0] : anchor;

  const title = view === 'month' ? say(anchor, { month: 'long', year: 'numeric' }) : view === 'day' ? say(anchor, { weekday: 'long', day: 'numeric', month: 'long' })
    : `${say(days[0], { day: 'numeric', month: 'short' })} – ${say(days[days.length - 1], { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const legend = Array.from(new Map(days.flatMap(on).map((a) => [a.serviceName ?? 'Appointment', colourOf(a)])));
  const filterCount = [staffId, serviceId, locationId, cancelled].filter(Boolean).length;

  /** A booking as a full card: used in the day panel, the agenda and the phone week view. */
  const card = (a: Appt) => (
    <Link key={a.id} href={href(a)} className={`cal-card${state(a.status)}`} style={tint(a)}>
      <span className="cal-card-time">{time(a)}{a.endsAt && <small>{fmtIn(a.endsAt, tz, { hour: '2-digit', minute: '2-digit' })}</small>}</span>
      <span className="cal-card-body">
        <b>{who(a)}</b>
        <span>{a.serviceName ?? 'Appointment'}{a.staffName ? ` · with ${a.staffName}` : ''}{a.source === 'ai_receptionist' ? ' · booked by AI' : ''}</span>
        {a.status !== 'campaign' && <Pill tone={apptTone(a.status)}>{APPT_LABEL[a.status] ?? a.status}</Pill>}
      </span>
    </Link>
  );

  const grid = () => {
    const blocks = days.map((d) => lanes(on(d).map((a) => {
      const start = minuteOfDay(new Date(a.startsAt!), tz);
      const length = a.endsAt ? (Date.parse(a.endsAt) - Date.parse(a.startsAt!)) / 60000 : 30;
      return { a, from: start, to: Math.min(start + Math.max(length, 30), 1440) };
    })));
    const first = Math.min(8, ...blocks.flat().map((b) => Math.floor(b.from / 60)));
    const last = Math.max(18, ...blocks.flat().map((b) => Math.ceil(b.to / 60)));
    const hours = Array.from({ length: last - first }, (_, i) => first + i);
    const nowMin = minuteOfDay(now, tz);
    return (
      <div className="cal-time" style={{ '--cols': days.length, '--hour': `${HOUR}px` } as React.CSSProperties}>
        <div className="cal-time-head"><span />{days.map((d) => (
          <button key={d} type="button" className={`${d === today ? 'is-today' : ''}${d === selected ? ' is-picked' : ''}`} onClick={() => setPicked(d)}><small>{say(d, { weekday: 'short' })}</small><b>{say(d, { day: 'numeric' })}</b></button>))}
        </div>
        <div className="cal-time-body">
          <div className="cal-hours">{hours.map((h) => <span key={h}>{String(h).padStart(2, '0')}:00</span>)}</div>
          {days.map((d, i) => (
            <div key={d} className={`cal-col${d === today ? ' is-today' : ''}`} style={{ height: hours.length * HOUR }}>
              {blocks[i].map(({ a, from: s, to: e, lane, lanes: n }) => (
                <Link key={a.id} href={href(a)} className={`cal-block${state(a.status)}`} title={`${time(a)} · ${who(a)} · ${a.serviceName ?? ''}`}
                  style={{ ...tint(a), top: ((s - first * 60) / 60) * HOUR, height: Math.max(((e - s) / 60) * HOUR - 2, 26), left: `calc(${(lane / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)` }}>
                  {e - s < 45 ? <b>{time(a)} {who(a)}</b> : <><b>{who(a)}</b><span>{time(a)} · {a.serviceName}</span></>}
                </Link>))}
              {d === today && nowMin >= first * 60 && nowMin <= last * 60 && <i className="cal-now" style={{ top: ((nowMin - first * 60) / 60) * HOUR }} aria-hidden="true" />}
            </div>))}
        </div>
      </div>
    );
  };

  const stack = (list: string[]) => list.map((d) => (
    <section key={d} className="cal-agenda-day">
      <div className={`cal-agenda-date${d === today ? ' is-today' : ''}`}><b>{say(d, { day: 'numeric' })}</b><small>{say(d, { weekday: 'short', month: 'short' })}</small></div>
      <div className="cal-agenda-items">{on(d).map(card)}</div>
    </section>));
  const booked = days.filter((d) => on(d).length > 0);

  return (
    <div className="cal">
      <div className="cal-hero">
        <div className="cal-next">
          <span className="cal-next-label"><Sparkles size={14} aria-hidden="true" /> Next up</span>
          {next ? <Link href={href(next)}><b>{who(next)}</b><span>{next.serviceName ?? 'Appointment'} · {fmtIn(next.startsAt, tz)}</span><em>{until(Date.parse(next.startsAt!) - now.getTime())}</em></Link>
            : <p>{upcoming ? 'Nothing coming up yet.' : 'Loading…'}</p>}
        </div>
        <div className="cal-stat"><CalendarDays size={16} aria-hidden="true" /><b>{data ? total : '–'}</b><span>{view === 'month' ? 'this month' : view === 'week' ? 'this week' : view === 'day' ? 'this day' : 'next 30 days'}</span></div>
        <div className="cal-stat"><Clock size={16} aria-hidden="true" /><b>{data && busiest ? say(busiest, { weekday: 'short', day: 'numeric' }) : '–'}</b><span>busiest day</span></div>
      </div>
      <Err msg={error} />
      <Card>
        <div className="cal-bar">
          <div className="cal-nav">
            <button type="button" className="acq-btn" onClick={() => setPicked(step(anchor, view, -1))} aria-label="Previous"><ChevronLeft size={16} /></button>
            <button type="button" className="acq-btn" onClick={() => setPicked(null)}>Today</button>
            <button type="button" className="acq-btn" onClick={() => setPicked(step(anchor, view, 1))} aria-label="Next"><ChevronRight size={16} /></button>
          </div>
          <h3 className="cal-title">{title}</h3>
          <div className="cal-views" role="group" aria-label="Calendar view">{VIEWS.map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}</div>
          <button type="button" className="acq-btn" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)}><SlidersHorizontal size={16} aria-hidden="true" /> Filters{filterCount ? ` (${filterCount})` : ''}</button>
        </div>
        {filtersOpen && <div className="cal-filters">
          <select className="acq-input" aria-label="Staff" value={staffId} onChange={(e) => setStaffId(e.target.value)}><option value="">All staff</option>{cfg?.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select className="acq-input" aria-label="Service" value={serviceId} onChange={(e) => setServiceId(e.target.value)}><option value="">All services</option>{cfg?.services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          {(cfg?.locations.length ?? 0) > 0 && <select className="acq-input" aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}><option value="">All locations</option>{cfg!.locations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
          <label className="acq-faint"><input type="checkbox" checked={cancelled} onChange={(e) => setCancelled(e.target.checked)} /> Show cancelled</label>
        </div>}

        {!data && !error ? <Skeleton h={360} /> : view === 'agenda' ? (
          booked.length === 0 ? <p className="acq-sub">Nothing booked in the next 30 days.</p> : <div className="cal-agenda">{stack(booked)}</div>
        ) : (
          <div className="cal-body">
            {view === 'month' ? (
              <div className="cal-month">
                {WEEKDAY_HEADS.map((d) => <span key={d} className="cal-head">{d}</span>)}
                {Array.from({ length: weekday(days[0]) }, (_, i) => <span key={`pad${i}`} />)}
                {days.map((d) => { const list = on(d); return (
                  <button key={d} type="button" className={`cal-day${d === today ? ' is-today' : ''}${d === selected ? ' is-picked' : ''}${d < today ? ' is-past' : ''}`}
                    style={{ '--heat': list.length / max } as React.CSSProperties} aria-pressed={d === selected} aria-label={`${say(d, { weekday: 'long', day: 'numeric', month: 'long' })}, ${list.length} booked`} onClick={() => setPicked(d)}>
                    <span className="cal-num">{say(d, { day: 'numeric' })}</span>
                    {list.slice(0, 3).map((a) => <span key={a.id} className={`cal-chip${state(a.status)}`} style={tint(a)}><b>{time(a)}</b> {who(a)}</span>)}
                    {list.length > 3 && <span className="cal-more">+{list.length - 3} more</span>}
                    <span className="cal-dots" aria-hidden="true">{list.slice(0, 4).map((a) => <i key={a.id} style={tint(a)} />)}</span>
                  </button>); })}
              </div>
            ) : (
              <>
                {grid()}
                <div className="cal-phone cal-agenda">{booked.length === 0 ? <p className="acq-sub">Nothing booked.</p> : stack(booked)}</div>
              </>
            )}
            {view === 'month' && (
              <aside className="cal-side">
                <h4>{selected === today ? 'Today' : say(selected, { weekday: 'long' })}<span>{say(selected, { day: 'numeric', month: 'long' })}</span></h4>
                {on(selected).length === 0 ? <p className="acq-sub">A free day. Nothing is booked.</p> : on(selected).map(card)}
              </aside>
            )}
          </div>
        )}

        <div className="cal-legend">
          {legend.map(([name, c]) => <span key={name}><i style={{ background: c }} />{name}</span>)}
          <span className="cal-key">Dashed = awaiting confirmation · Times in {tz} · Campaign meetings do not block booking slots</span>
        </div>
      </Card>
    </div>
  );
}
