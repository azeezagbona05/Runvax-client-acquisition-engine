'use client';
import { useEffect, useState } from 'react';
import { api, useApi, useSchedConfig, fmtIn, type Appt } from '@/components/crm/api';
import { Err } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';

/** Booking and rescheduling. Every time offered comes from the scheduling engine, which checks it again when it is chosen. */
interface SlotRes { calendarWarning?: string | null; timezone: string; slots: { staffId: string; staffName: string; start: string; end: string }[] }

export function SlotPicker({ serviceId, staffId, tz, onPick }: { serviceId: string; staffId?: string; tz: string; onPick: (start: string, staffId: string) => void }) {
  const [from, setFrom] = useState('');
  const { data, error } = useApi<SlotRes>(serviceId ? `/api/crm-core/scheduling/slots?serviceId=${serviceId}&staffId=${staffId ?? ''}&days=7&from=${from}` : null);
  const byDay = new Map<string, SlotRes['slots']>();
  data?.slots.forEach((s) => { const k = fmtIn(s.start, tz, { weekday: 'long', day: 'numeric', month: 'short' }); byDay.set(k, [...(byDay.get(k) ?? []), s]); });
  return (
    <div style={{ marginTop: 8 }}>
      <label className="acq-faint" style={{ fontSize: 12.5 }}>Starting from <input className="acq-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto', display: 'inline-block' }} /></label>
      <Err msg={error} />
      {data?.calendarWarning && <div role="status" className="acq-sub" style={{ marginTop: 6 }}>{data.calendarWarning}</div>}
      {!data && !error ? <Skeleton h={40} /> : byDay.size === 0 ? <p className="acq-sub" style={{ marginTop: 6 }}>No free times in this period. Check the team&apos;s hours under Availability &amp; Staff, or try later dates.</p> : Array.from(byDay).map(([day, slots]) => (
        <div key={day} style={{ marginTop: 8 }}><b style={{ fontSize: 13 }}>{day}</b><div className="crm-slots" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>{slots.map((s) => <button key={s.start + s.staffId} className="acq-btn" style={{ height: 32 }} onClick={() => onPick(s.start, s.staffId)}>{fmtIn(s.start, tz, { hour: '2-digit', minute: '2-digit' })} · {s.staffName}</button>)}</div></div>
      ))}
    </div>
  );
}

export function Reschedule({ appt, tz, onPick }: { appt: Appt; tz: string; onPick: (start: string, staffId: string) => void }) {
  const { data: cfg } = useSchedConfig(); const svc = cfg?.services.find((s) => s.name === appt.serviceName);
  return <div className="acq-card acq-card-pad crm-resched" style={{ marginTop: 8, minWidth: 320, whiteSpace: 'normal' }}><b>Choose a new time</b>{svc ? <SlotPicker serviceId={svc.id} tz={tz} onPick={onPick} /> : <p className="acq-sub">This service no longer exists.</p>}</div>;
}

export function NewAppointment({ tz, done, contactId }: { tz: string; done: () => void; contactId?: string }) {
  const { data: cfg } = useSchedConfig();
  const [q, setQ] = useState(''); const [contact, setContact] = useState<{ id: string; label: string } | null>(null); const [serviceId, setServiceId] = useState(''); const [staffId, setStaffId] = useState(''); const [err, setErr] = useState(''); const [notes, setNotes] = useState('');
  // Opened from a customer's record: they are already chosen.
  const preset = useApi<{ contact: { id: string; name: string | null; email: string | null; phone: string | null } }>(contactId ? `/api/crm-core/contacts/${contactId}` : null);
  useEffect(() => { const c = preset.data?.contact; if (c) setContact({ id: c.id, label: c.name || c.email || c.phone || 'Customer' }); }, [preset.data]);
  const found = useApi<{ contacts: { id: string; name: string | null; email: string | null; phone: string | null }[] }>(q.trim().length >= 2 && !contact ? `/api/crm-core/contacts?q=${encodeURIComponent(q)}&limit=6` : null);
  const eligible = cfg?.staff.filter((s) => s.active && s.services.some((x) => x.serviceId === serviceId)) ?? [];
  const pick = async (start: string, sid: string) => { const r = await api('/api/crm-core/scheduling/appointments', { method: 'POST', body: { contactId: contact!.id, serviceId, staffId: sid, start, notes } }); if (r.ok) done(); else setErr(r.error); };
  return (
    <Card title="New appointment">
      <Err msg={err} />
      <div className="crm-form">
        {contact ? <p><b>{contact.label}</b> <button className="acq-btn" onClick={() => setContact(null)}>Change</button></p> : <>
          <input className="acq-input" aria-label="Find customer" placeholder="Find the customer (name, email or phone)" value={q} onChange={(e) => setQ(e.target.value)} />
          {found.data?.contacts.map((c) => <button key={c.id} className="acq-btn" style={{ justifyContent: 'flex-start' }} onClick={() => setContact({ id: c.id, label: c.name || c.email || c.phone || 'Customer' })}>{c.name || c.email || c.phone} <span className="acq-faint">{[c.email, c.phone].filter(Boolean).join(' · ')}</span></button>)}
          {q.trim().length >= 2 && found.data && found.data.contacts.length === 0 && <p className="acq-sub">No match. Add them under Contacts first.</p>}
        </>}
        <select className="acq-input" aria-label="Service" value={serviceId} onChange={(e) => { setServiceId(e.target.value); setStaffId(''); }}><option value="">Choose a service</option>{cfg?.services.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.durationMin} min)</option>)}</select>
        {serviceId && <select className="acq-input" aria-label="Staff" value={staffId} onChange={(e) => setStaffId(e.target.value)}><option value="">Anyone available</option>{eligible.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        <input className="acq-input" aria-label="Notes" placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      {contact && serviceId && <SlotPicker serviceId={serviceId} staffId={staffId || undefined} tz={tz} onPick={(s, sid) => void pick(s, sid)} />}
      {serviceId && eligible.length === 0 && <p className="acq-sub" style={{ marginTop: 8 }}>Nobody offers this service yet. Add a team member under Availability &amp; Staff.</p>}
    </Card>
  );
}
