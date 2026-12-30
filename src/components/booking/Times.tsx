'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface Time { start: string; staffId: string }
interface Free { days: { date: string; times: Time[] }[]; from: string; next: string | null; timezone: string }
export const inZone = (iso: string, tz: string, o: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(new Date(iso));
const dayName = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${d}T12:00:00Z`));

/** Free times, two weeks at a time. `url` already names the service (or the appointment being moved); changing `refresh` reads them again. */
export default function Times({ url, picked, pick, refresh = 0 }: { url: string; picked: string | null; pick: (t: Time) => void; refresh?: number }) {
  const [data, setData] = useState<Free | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [day, setDay] = useState('');
  const [trail, setTrail] = useState<string[]>([]), [mine, setMine] = useState('');
  const asked = useRef(0);
  const load = useCallback(async (from: string) => {
    const n = ++asked.current; setBusy(true); setErr('');
    try {
      const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}from=${from}`, { cache: 'no-store' }), j = await r.json();
      if (n !== asked.current) return;
      if (r.ok) { setData(j); setDay((d) => (j.days.some((x: { date: string }) => x.date === d) ? d : j.days[0]?.date ?? '')); } else setErr(j.error ?? 'Could not load the times.');
    } catch { if (n === asked.current) setErr('Could not load the times. Check your connection and try again.'); }
    finally { if (n === asked.current) setBusy(false); }
  }, [url]);
  useEffect(() => { setData(null); setTrail([]); void load(''); }, [load]);
  useEffect(() => { if (refresh) void load(trail[trail.length - 1] ?? ''); }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { setMine(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { /* unknown */ } }, []);
  if (err) return <div role="alert" className="bk-err">{err} <button type="button" className="bk-link" onClick={() => void load(trail[trail.length - 1] ?? '')}>Try again</button></div>;
  if (!data) return <p className="bk-soft" role="status">Finding free times…</p>;
  const open = data.days.find((d) => d.date === day), city = data.timezone.split('/').pop()!.replace(/_/g, ' ');
  return (
    <div aria-busy={busy}>
      {data.days.length === 0 ? <p className="bk-soft">No free times from {dayName(data.from)} for two weeks.{data.next ? '' : ' Please contact us directly.'}</p> : <>
        <div className="bk-days" role="group" aria-label="Day">{data.days.map((d) => <button key={d.date} type="button" aria-pressed={d.date === day} aria-label={dayName(d.date)} onClick={() => setDay(d.date)}><span>{dayName(d.date).slice(0, 3)}</span><b>{Number(d.date.slice(8))}</b><span>{dayName(d.date).split(' ').pop()!.slice(0, 3)}</span></button>)}</div>
        {open && <><h3>{dayName(open.date)}</h3><div className="bk-times" role="group" aria-label="Time">{open.times.map((t) => <button key={t.start} type="button" aria-pressed={picked === t.start} onClick={() => pick(t)}>{inZone(t.start, data.timezone, { hour: '2-digit', minute: '2-digit' })}</button>)}</div></>}
      </>}
      <div className="bk-row">
        {trail.length > 0 && <button type="button" className="bk-link" disabled={busy} onClick={() => { const t = trail.slice(0, -1); setTrail(t); void load(t[t.length - 1] ?? ''); }}>← Earlier dates</button>}
        {data.next && <button type="button" className="bk-link" disabled={busy} onClick={() => { setTrail([...trail, data.next!]); void load(data.next!); }}>Later dates →</button>}
      </div>
      <p className="bk-soft">Times are in {city} time{mine && mine !== data.timezone ? ', which may differ from yours' : ''}.</p>
    </div>
  );
}
