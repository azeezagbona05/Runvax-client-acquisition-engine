'use client';
import { useState } from 'react';
import Shell from './Shell';
import Times, { inZone, type Time } from './Times';

interface Managed { business: string; logoUrl: string | null; timezone: string; appointment: { status: string; service: string | null; start: string | null; staff: string | null }; canChange: boolean; tooLate: boolean; noticeHours: number; bookAgain: string | null }
const STATUS: Record<string, string> = { requested: 'Requested', pending_confirmation: 'Waiting to be confirmed', confirmed: 'Confirmed', cancelled: 'Cancelled', completed: 'Completed', no_show: 'Missed' };

export default function ManageBooking({ token, first }: { token: string; first: Managed }) {
  const [m, setM] = useState(first), [mode, setMode] = useState<'' | 'move' | 'cancel'>(''), [time, setTime] = useState<Time | null>(null);
  const [err, setErr] = useState(''), [said, setSaid] = useState(''), [busy, setBusy] = useState(false), [refresh, setRefresh] = useState(0);
  const a = m.appointment;
  const send = async (body: object, ok: string) => {
    if (busy) return; setBusy(true); setErr('');
    try {
      const r = await fetch(`/api/book/manage/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json();
      if (r.ok) { setM(j); setMode(''); setTime(null); setSaid(ok); } else { setErr(j.error ?? 'Something went wrong. Please try again.'); setTime(null); setRefresh((n) => n + 1); }
    } catch { setErr('We could not reach the server. Please try again.'); }
    finally { setBusy(false); }
  };
  return (
    <Shell business={m.business} logoUrl={m.logoUrl} title="Your appointment">
      <section className="bk-done"><h2>{a.service ?? 'Appointment'}{a.staff ? ` with ${a.staff}` : ''}</h2>{a.start && <p><b>{inZone(a.start, m.timezone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</b></p>}<p>{STATUS[a.status] ?? a.status}</p></section>
      {said && <p role="status" className="bk-ok">{said}</p>}{err && <div role="alert" className="bk-err">{err}</div>}
      {m.tooLate && <p className="bk-soft">Appointments can only be changed online up to {m.noticeHours} hours before. Please contact {m.business} directly.</p>}
      {m.canChange && !mode && <div className="bk-row"><button type="button" className="bk-btn" onClick={() => { setMode('move'); setSaid(''); }}>Choose another time</button><button type="button" className="bk-btn bk-ghost" onClick={() => { setMode('cancel'); setSaid(''); }}>Cancel appointment</button></div>}
      {m.canChange && mode === 'cancel' && <section><h2>Cancel this appointment?</h2><p className="bk-soft">The time will be offered to somebody else.</p><div className="bk-row"><button type="button" className="bk-btn" disabled={busy} onClick={() => void send({ action: 'cancel' }, 'Your appointment is cancelled.')}>{busy ? 'Cancelling…' : 'Yes, cancel it'}</button><button type="button" className="bk-btn bk-ghost" onClick={() => setMode('')}>Keep it</button></div></section>}
      {m.canChange && mode === 'move' && <section><h2>Choose another time</h2><Times url={`/api/book/manage/${token}`} picked={time?.start ?? null} pick={setTime} refresh={refresh} />
        <div className="bk-row"><button type="button" className="bk-btn" disabled={!time || busy} onClick={() => void send({ action: 'move', start: time!.start }, 'Your appointment has been moved.')}>{busy ? 'Moving…' : time ? `Move to ${inZone(time.start, m.timezone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Pick a time above'}</button><button type="button" className="bk-btn bk-ghost" onClick={() => { setMode(''); setTime(null); }}>Keep the old time</button></div></section>}
      {!m.canChange && !m.tooLate && m.bookAgain && <p><a className="bk-btn" href={m.bookAgain}>Book another time</a></p>}
    </Shell>
  );
}
