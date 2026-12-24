'use client';
import { useState } from 'react';
import { api, useSchedConfig, fmtIn, minToTime, timeToMin, WEEKDAYS, type SchedConfig } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

type Staff = SchedConfig['staff'][number];
interface Draft { id?: string; name: string; email: string; gcalCalendarId: string; serviceIds: string[]; rules: { kind: string; weekday: number; startMin: number; endMin: number }[] }
const blankDraft = (): Draft => ({ name: '', email: '', gcalCalendarId: '', serviceIds: [], rules: [1, 2, 3, 4, 5].map((weekday) => ({ kind: 'hours', weekday, startMin: 540, endMin: 1020 })) });
const post = (body: Record<string, unknown>) => api('/api/crm-core/scheduling/config', { method: 'POST', body });

export default function Availability() {
  const { data, error, reload } = useSchedConfig();
  const [d, setD] = useState<Draft | null>(null); const [err, setErr] = useState(''); const [saved, setSaved] = useState('');
  const [blk, setBlk] = useState({ staffId: '', startsAt: '', endsAt: '', reason: '' });
  const run = async (body: Record<string, unknown>, msg = '') => { const r = await post(body); if (r.ok) { setErr(''); setSaved(msg); reload(); return true; } setErr(r.error); return false; };
  const edit = (s: Staff) => setD({ id: s.id, name: s.name, email: s.email ?? '', gcalCalendarId: s.gcalCalendarId ?? '', serviceIds: s.services.map((x) => x.serviceId), rules: s.rules.map(({ kind, weekday, startMin, endMin }) => ({ kind, weekday, startMin, endMin })) });
  const setRule = (i: number, patch: Partial<Draft['rules'][number]>) => setD({ ...d!, rules: d!.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const st = data?.settings;
  const setting = (k: keyof SchedConfig['settings'], label: string, type = 'number') => st && <label className="acq-faint" style={{ fontSize: 12.5 }}>{label}<input className="acq-input" type={type} defaultValue={st[k] as string | number} onBlur={(e) => { const v = type === 'number' ? Number(e.target.value) : e.target.value; if (v !== st[k]) void run({ kind: 'settings', [k]: v }, 'Settings saved.'); }} /></label>;
  return (
    <>
      <Title title="Availability & Staff" sub="Only times inside a person's working hours, outside breaks and blocked time, and not already booked are ever offered to customers or the AI Receptionist." right={<button className="acq-btn acq-btn-primary" onClick={() => setD(blankDraft())}>Add team member</button>} />
      <Err msg={error || err} />
      {saved && <div role="status" className="acq-sub" style={{ marginBottom: 8 }}>{saved}</div>}
      {st && <Card title="Booking rules"><div className="crm-fields" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {setting('timezone', 'Time zone (e.g. Africa/Lagos)', 'text')}{setting('minNoticeMinutes', 'Minimum notice (minutes)')}{setting('maxAdvanceDays', 'Book up to (days ahead)')}{setting('slotStepMinutes', 'Slot spacing (minutes)')}{setting('cancelNoticeHours', 'Customer cancel notice (hours)')}{setting('reminderHoursBefore', 'Reminder (hours before)')}
        <label className="acq-faint" style={{ fontSize: 12.5 }}>New bookings<select className="acq-input" value={st.confirmationPolicy} onChange={(e) => void run({ kind: 'settings', confirmationPolicy: e.target.value }, 'Settings saved.')}><option value="auto">Confirmed automatically</option><option value="staff">Wait for staff to confirm</option></select></label>
      </div></Card>}
      {data && <Card title="Google Calendar">
        {!data.gcal.connected ? <p className="acq-sub">{data.gcal.error ?? 'Not connected.'} An owner or admin connects Google Calendar under <a href="/client-acquisition/integrations" style={{ textDecoration: 'underline' }}>Integrations</a>. Nothing is sent to Google until you switch sync on here.</p> : <>
          <p className="acq-sub">Connected{data.gcal.email ? ` as ${data.gcal.email}` : ''}. With sync on, appointments appear on Google Calendar (unconfirmed ones as tentative), and events already on the calendar count as busy time, so nobody is offered a clashing time. Edits made directly in Google to an appointment are not read back into the CRM.</p>
          <label style={{ display: 'block', marginTop: 6 }}><input type="checkbox" checked={!!st?.gcalSync} onChange={(e) => void run({ kind: 'settings', gcalSync: e.target.checked }, e.target.checked ? 'Sync is on. Upcoming appointments will be added to Google within the hour.' : 'Sync is off. Events already on Google are left in place.')} /> Sync appointments with Google Calendar</label>
          {st?.gcalSync && <label style={{ display: 'block', marginTop: 6 }}><input type="checkbox" checked={!!st.gcalInvite} onChange={(e) => void run({ kind: 'settings', gcalInvite: e.target.checked }, 'Saved.')} /> Also invite the customer from Google (they will get a Google invitation as well as RUNVAX&apos;s email)</label>}
          {st?.gcalSync && <div style={{ marginTop: 8 }}><button className="acq-btn" onClick={async () => { const r = await post({ kind: 'gcalCheck' }); if (r.ok) { setErr(''); setSaved(String(r.j.message ?? '')); } else setErr(r.error); }}>Test connection</button> <button className="acq-btn" onClick={async () => { const r = await post({ kind: 'gcalResync' }); if (r.ok) { setErr(''); setSaved(`Sent ${Number(r.j.pushed ?? 0)} appointment(s) to Google.`); reload(); } else setErr(r.error); }}>Send upcoming appointments now</button>{data.gcal.failedPushes > 0 && <span className="acq-faint" style={{ marginLeft: 8 }}>{data.gcal.failedPushes} could not be sent and will be retried hourly.</span>}</div>}
        </>}
      </Card>}
      {d && <Card title={d.id ? 'Edit team member' : 'New team member'}><div className="crm-form">
        <input className="acq-input" aria-label="Name" placeholder="Name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        <input className="acq-input" aria-label="Email" placeholder="Email for notifications (optional)" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} />
        {st?.gcalSync && <input className="acq-input" aria-label="Google calendar" placeholder="Google calendar for this person (optional, e.g. name@gmail.com). Empty uses the main calendar." value={d.gcalCalendarId} onChange={(e) => setD({ ...d, gcalCalendarId: e.target.value })} />}
        <div><b style={{ fontSize: 13 }}>Offers</b><div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{data?.services.map((s) => <label key={s.id}><input type="checkbox" checked={d.serviceIds.includes(s.id)} onChange={(e) => setD({ ...d, serviceIds: e.target.checked ? [...d.serviceIds, s.id] : d.serviceIds.filter((x) => x !== s.id) })} /> {s.name}</label>)}{data?.services.length === 0 && <span className="acq-sub">Add a service first under Services.</span>}</div></div>
        <div><b style={{ fontSize: 13 }}>Weekly hours and breaks</b>
          {d.rules.map((r, i) => <div key={i} className="crm-rule" style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <select className="acq-input" aria-label="Day" value={r.weekday} onChange={(e) => setRule(i, { weekday: Number(e.target.value) })} style={{ width: 'auto' }}>{WEEKDAYS.map((w, n) => <option key={w} value={n}>{w}</option>)}</select>
            <select className="acq-input" aria-label="Kind" value={r.kind} onChange={(e) => setRule(i, { kind: e.target.value })} style={{ width: 'auto' }}><option value="hours">Working</option><option value="break">Break</option></select>
            <input className="acq-input" aria-label="From" type="time" value={minToTime(r.startMin)} onChange={(e) => setRule(i, { startMin: timeToMin(e.target.value) })} style={{ width: 'auto' }} />–
            <input className="acq-input" aria-label="To" type="time" value={minToTime(r.endMin === 1440 ? 1439 : r.endMin)} onChange={(e) => setRule(i, { endMin: timeToMin(e.target.value) })} style={{ width: 'auto' }} />
            <button className="acq-btn" onClick={() => setD({ ...d, rules: d.rules.filter((_, j) => j !== i) })}>Remove</button></div>)}
          <button className="acq-btn" style={{ marginTop: 6 }} onClick={() => setD({ ...d, rules: [...d.rules, { kind: 'hours', weekday: 1, startMin: 540, endMin: 1020 }] })}>Add hours or break</button></div>
        <div><button className="acq-btn acq-btn-primary" onClick={async () => { if (await run({ kind: 'staff', ...d }, 'Team member saved.')) setD(null); }}>Save</button> <button className="acq-btn" onClick={() => setD(null)}>Cancel</button></div>
      </div></Card>}
      <Card title="Team">
        {!data && !error ? <Skeleton h={80} /> : data && data.staff.length === 0 ? <EmptyState title="No team members" body="Add who takes appointments, with their hours. Without hours no times are offered." /> : data && data.staff.map((s) => (
          <div key={s.id} style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
            <b>{s.name}</b>{!s.active && <span className="acq-faint"> · off</span>}
            <div className="acq-faint" style={{ fontSize: 12.5 }}>{s.rules.filter((r) => r.kind === 'hours').map((r) => `${WEEKDAYS[r.weekday].slice(0, 3)} ${minToTime(r.startMin)}–${minToTime(r.endMin)}`).join(', ') || 'No working hours set'} · offers {s.services.length} service{s.services.length === 1 ? '' : 's'}</div>
            <button className="acq-btn" onClick={() => edit(s)}>Edit</button> <button className="acq-btn" onClick={() => void run({ kind: 'staff', id: s.id, active: !s.active })}>{s.active ? 'Turn off' : 'Turn on'}</button>
          </div>))}
      </Card>
      <Card title="Blocked time (holidays, leave, closures)">
        <div className="crm-bar">
          <select className="acq-input" aria-label="Who" value={blk.staffId} onChange={(e) => setBlk({ ...blk, staffId: e.target.value })} style={{ width: 'auto' }}><option value="">Whole business</option>{data?.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <span className="crm-phone-only">From</span>
          <input className="acq-input" aria-label="From" type="datetime-local" value={blk.startsAt} onChange={(e) => setBlk({ ...blk, startsAt: e.target.value })} style={{ width: 'auto' }} />
          <span className="crm-phone-only">Until</span>
          <input className="acq-input" aria-label="Until" type="datetime-local" value={blk.endsAt} onChange={(e) => setBlk({ ...blk, endsAt: e.target.value })} style={{ width: 'auto' }} />
          <input className="acq-input" aria-label="Reason" placeholder="Reason" value={blk.reason} onChange={(e) => setBlk({ ...blk, reason: e.target.value })} style={{ flex: 1 }} />
          <button className="acq-btn" onClick={async () => { if (!blk.startsAt || !blk.endsAt) return setErr('Choose a start and an end.'); if (await run({ kind: 'blocked', ...blk, startsAt: new Date(blk.startsAt).toISOString(), endsAt: new Date(blk.endsAt).toISOString() }, 'Time blocked.')) setBlk({ staffId: '', startsAt: '', endsAt: '', reason: '' }); }}>Block</button>
        </div>
        <p className="acq-faint" style={{ fontSize: 12 }}>Times you enter here use your browser&apos;s time zone.</p>
        {data?.blocked.map((b) => <div key={b.id} style={{ display: 'flex', gap: 8, padding: '6px 0', borderTop: '1px solid var(--line)' }}><span style={{ flex: 1 }}>{data.staff.find((s) => s.id === b.staffId)?.name ?? 'Whole business'}: {fmtIn(b.startsAt, st?.timezone ?? 'UTC')} → {fmtIn(b.endsAt, st?.timezone ?? 'UTC')}{b.reason ? ` · ${b.reason}` : ''}</span><button className="acq-btn" onClick={async () => { const r = await api('/api/crm-core/scheduling/config', { method: 'DELETE', body: { id: b.id } }); if (r.ok) reload(); else setErr(r.error); }}>Remove</button></div>)}
      </Card>
    </>
  );
}
