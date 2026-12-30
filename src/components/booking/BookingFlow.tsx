'use client';
import { useEffect, useRef, useState } from 'react';
import Shell from './Shell';
import Times, { inZone, type Time } from './Times';

interface Service { id: string; name: string; description: string | null; durationMin: number; staff: { id: string; name: string }[] }
interface Page { slug: string; business: string; logoUrl: string | null; intro: string | null; timezone: string; confirms: boolean; services: Service[] }
interface Done { appointment: { status: string; service: string | null; start: string; staff: string | null }; manage: string; emailed: boolean; canChange: boolean; changeUntilHours: number }
const newId = () => { try { return crypto.randomUUID().replace(/-/g, ''); } catch { return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join(''); } };
const long = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`);

/** Service, then time, then details. The server checks the time again when it is booked. */
export default function BookingFlow({ page }: { page: Page }) {
  const [svc, setSvc] = useState<Service | null>(page.services.length === 1 ? page.services[0] : null), [staff, setStaff] = useState(''), [time, setTime] = useState<Time | null>(null);
  const [f, setF] = useState({ name: '', email: '', phone: '', note: '', website: '' }), [bad, setBad] = useState<string[]>([]), [err, setErr] = useState('');
  const [busy, setBusy] = useState(false), [done, setDone] = useState<Done | null>(null), [refresh, setRefresh] = useState(0);
  const id = useRef(''), top = useRef<HTMLHeadingElement>(null);
  const step = done ? 'done' : !svc ? 'service' : !time ? 'time' : 'details', seen = useRef(step);
  useEffect(() => { if (seen.current !== step) { seen.current = step; top.current?.focus(); } }, [step]);
  const choose = (t: Time) => { id.current = newId(); setErr(''); setBad([]); setTime(t); }; // a new choice is a new booking
  const send = async () => {
    if (busy || !svc || !time) return; setBusy(true); setErr(''); setBad([]);
    try {
      const r = await fetch(`/api/book/${page.slug}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...f, service: svc.id, staff: time.staffId, start: time.start, submissionId: id.current }) }), j = await r.json();
      if (r.ok && j.appointment) setDone(j);
      else { setErr(j.error ?? 'Something went wrong. Please try again.'); setBad(j.fields ?? []); if (r.status === 409) { setTime(null); setRefresh((n) => n + 1); } }
    } catch { setErr('We could not reach the server. Your details are still here: please try again.'); }
    finally { setBusy(false); }
  };
  const field = (k: 'name' | 'email' | 'phone', label: string, o: { type?: string; auto: string }) => <label className="bk-field">{label}<input name={k} type={o.type ?? 'text'} autoComplete={o.auto} value={f[k]} aria-invalid={bad.includes(k) || undefined} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  if (page.services.length === 0) return <Shell {...page} title={`Book with ${page.business}`}><p className="bk-soft">There is nothing to book online at the moment. Please contact us directly.</p></Shell>;
  if (done) {
    const a = done.appointment, sure = a.status === 'confirmed';
    return (
      <Shell {...page} intro={null} title={sure ? 'You are booked' : 'Request received'}>
        <section className="bk-done" role="status"><h2 ref={top} tabIndex={-1}>{a.service}{a.staff ? ` with ${a.staff}` : ''}</h2><p><b>{inZone(a.start, page.timezone)}</b></p>
          <p>{sure ? 'Your appointment is confirmed.' : `${page.business} will confirm it shortly. This time is held for you until then.`}{done.emailed ? ' We are sending you an email about it.' : ''}</p></section>
        {done.canChange ? <><p><a className="bk-btn bk-ghost" href={done.manage}>Change or cancel</a></p><p className="bk-soft">Keep that link: you can change this appointment online up to {done.changeUntilHours} hours before.</p></>
          : <p className="bk-soft">It is too close to the time to change this online. If you cannot make it, please contact {page.business} directly.</p>}
      </Shell>);
  }
  return (
    <Shell {...page} title={`Book with ${page.business}`}>
      {svc && page.services.length > 1 && <p className="bk-sum"><span><b>{svc.name}</b> · {long(svc.durationMin)}</span><button type="button" className="bk-link" onClick={() => { setSvc(null); setStaff(''); setTime(null); setErr(''); }}>Change</button></p>}
      {svc && time && <p className="bk-sum"><span><b>{inZone(time.start, page.timezone)}</b> with {svc.staff.find((s) => s.id === time.staffId)?.name}</span><button type="button" className="bk-link" onClick={() => setTime(null)}>Change</button></p>}
      {err && <div role="alert" className="bk-err">{err}</div>}
      {!svc && <section><h2 ref={top} tabIndex={-1}>What would you like to book?</h2><div className="bk-list">{page.services.map((s) => <button key={s.id} type="button" onClick={() => setSvc(s)}><b>{s.name}</b><span>{long(s.durationMin)}</span>{s.description && <small>{s.description}</small>}</button>)}</div></section>}
      {svc && !time && <section><h2 ref={top} tabIndex={-1}>Choose a time</h2>
        {svc.staff.length > 1 && <label className="bk-field">With<select value={staff} onChange={(e) => setStaff(e.target.value)}><option value="">Anyone who is free</option>{svc.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        <Times url={`/api/book/${page.slug}?service=${svc.id}&staff=${staff}`} picked={null} pick={choose} refresh={refresh} /></section>}
      {svc && time && <form onSubmit={(e) => { e.preventDefault(); void send(); }} noValidate><h2 ref={top} tabIndex={-1}>Your details</h2>
        {field('name', 'Name', { auto: 'name' })}{field('email', 'Email', { type: 'email', auto: 'email' })}{field('phone', f.email ? 'Phone (optional)' : 'Phone (or leave an email address)', { type: 'tel', auto: 'tel' })}
        <label className="bk-field">Anything we should know? (optional)<textarea name="note" rows={3} maxLength={600} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <div className="bk-trap" aria-hidden="true"><label>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label></div>
        <button className="bk-btn" disabled={busy}>{busy ? 'Booking…' : page.confirms ? 'Book this time' : 'Request this time'}</button>
        <p className="bk-soft">{page.business} will use these details to arrange this appointment and reply to you.</p></form>}
    </Shell>
  );
}
