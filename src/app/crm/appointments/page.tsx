'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CalendarDays, List } from 'lucide-react';
import { NewAppointment, Reschedule } from '@/components/crm/Booking';
import { api, useApi, useSchedConfig, fmtIn, APPT_LABEL, apptTone, type Appt } from '@/components/crm/api';
import { Err, Pill, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { FilterBar } from '@/components/crm/Responsive';
import { CalendarBoard } from '@/components/crm/CalendarBoard';

interface Listing { appointments: Appt[]; counts: { byStatus: Record<string, number>; upcomingConfirmed: number; awaitingConfirmation: number; requested: number } }

export default function Appointments() {
  const { data: cfg } = useSchedConfig(); const tz = cfg?.settings.timezone ?? 'UTC';
  const [scope, setScope] = useState('upcoming'); const [status, setStatus] = useState(''); const [staffId, setStaffId] = useState(''); const [q, setQ] = useState(''); const [adding, setAdding] = useState(false);
  const [err, setErr] = useState(''); const [moving, setMoving] = useState<string | null>(null); const [serviceId, setServiceId] = useState(''); const [forContact, setForContact] = useState('');
  const [section, setSection] = useState<'calendar' | 'list'>('calendar'); const [version, setVersion] = useState(0);
  useEffect(() => { const c = new URLSearchParams(window.location.search).get('contact'); if (c) { setForContact(c); setAdding(true); } }, []);
  const { data, error, reload } = useApi<Listing>(`/api/crm-core/scheduling/appointments?scope=${scope === 'all' ? '' : scope}&status=${status}&staffId=${staffId}&serviceId=${serviceId}&q=${encodeURIComponent(q)}`);
  const act = async (id: string, body: Record<string, unknown>) => { const r = await api(`/api/crm-core/scheduling/appointments/${id}`, { method: 'PATCH', body }); if (!r.ok) setErr(r.error); else { setErr(''); setMoving(null); reload(); setVersion((v) => v + 1); } };
  const c = data?.counts;
  return (
    <>
      <Title title="Appointments" sub={`Times are shown in ${tz}. A request, an unfinished booking and a confirmed appointment are kept apart.`} right={<button className="acq-btn acq-btn-primary" onClick={() => setAdding((v) => !v)}>New appointment</button>} />
      {adding && <NewAppointment tz={tz} contactId={forContact || undefined} done={() => { setAdding(false); reload(); setVersion((v) => v + 1); }} />}
      <Err msg={error || err} />
      <div className="crm-sections" role="group" aria-label="Show appointments as">
        <button type="button" aria-pressed={section === 'calendar'} onClick={() => setSection('calendar')}><CalendarDays size={16} aria-hidden="true" /> Calendar</button>
        <button type="button" aria-pressed={section === 'list'} onClick={() => setSection('list')}><List size={16} aria-hidden="true" /> List</button>
      </div>
      {section === 'calendar' ? <CalendarBoard version={version} /> : <>
      {c && <div className="crm-grid" style={{ marginBottom: 14 }}>
        <div className="crm-stat"><b>{c.upcomingConfirmed}</b><span>Confirmed, upcoming</span></div><div className="crm-stat"><b>{c.awaitingConfirmation}</b><span>Awaiting confirmation</span></div>
        <div className="crm-stat"><b>{c.requested}</b><span>Requests with no time</span></div><div className="crm-stat"><b>{c.byStatus.cancelled ?? 0}</b><span>Cancelled</span></div><div className="crm-stat"><b>{c.byStatus.no_show ?? 0}</b><span>No-shows</span></div>
      </div>}
      <Card>
        <FilterBar active={[scope !== 'upcoming', status, serviceId, staffId].filter(Boolean).length} search={<input className="acq-input" aria-label="Search customer" placeholder="Search customer" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 200 }} />}>
          <select className="acq-input" aria-label="When" value={scope} onChange={(e) => setScope(e.target.value)} style={{ width: 'auto' }}><option value="upcoming">Upcoming</option><option value="past">Past</option><option value="all">All</option></select>
          <select className="acq-input" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}><option value="">Any status</option>{Object.entries(APPT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select className="acq-input" aria-label="Service" value={serviceId} onChange={(e) => setServiceId(e.target.value)} style={{ width: 'auto' }}><option value="">All services</option>{cfg?.services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <select className="acq-input" aria-label="Staff" value={staffId} onChange={(e) => setStaffId(e.target.value)} style={{ width: 'auto' }}><option value="">Everyone</option>{cfg?.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </FilterBar>
        {!data && !error ? <Skeleton h={100} /> : data && data.appointments.length === 0 ? <EmptyState title="No appointments" body={cfg && cfg.services.length === 0 ? 'Set up a service and a team member under Services and Availability & Staff first.' : 'Nothing matches. Create one with New appointment.'} /> : data && (
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>When</th><th>Customer</th><th>Service</th><th>With</th><th>Status</th><th /></tr></thead><tbody>
            {data.appointments.map((a) => (
              <tr key={a.id}>
                <td data-primary><Link href={`/crm/appointments/${a.id}`} style={{ textDecoration: 'underline' }}>{a.startsAt ? fmtIn(a.startsAt, tz) : 'No time chosen'}</Link></td>
                <td data-wide><a href={`/crm/contacts/${a.contactId}`} style={{ fontWeight: 600 }}>{a.contact?.name || a.contact?.email || a.contact?.phone || 'Unknown'}</a><div className="acq-faint" style={{ fontSize: 12.5 }}>{[a.contact?.email, a.contact?.phone].filter(Boolean).join(' · ')}{a.source === 'ai_receptionist' ? ' · booked by the AI Receptionist' : ''}{a.gcalSyncState === 'error' ? ' · not yet sent to Google Calendar' : ''}</div>{a.notes && <div style={{ fontSize: 12.5 }}>{a.notes}</div>}</td>
                <td data-label="Service">{a.serviceName ?? '—'}</td><td data-label="With">{a.staffName ?? '—'}</td><td data-label="Status"><Pill tone={apptTone(a.status)}>{APPT_LABEL[a.status] ?? a.status}</Pill></td>
                <td data-actions style={{ whiteSpace: 'nowrap' }}>{a.canChange === false ? null : <>
                  {a.status === 'requested' && <Link className="acq-btn" href={`/crm/appointments/${a.id}`}>Choose a time</Link>}{' '}
                  {a.status === 'pending_confirmation' && <button className="acq-btn acq-btn-green" onClick={() => void act(a.id, { action: 'confirm' })}>Confirm</button>}{' '}
                  {['pending_confirmation', 'confirmed'].includes(a.status) && <button className="acq-btn" onClick={() => setMoving(moving === a.id ? null : a.id)}>Reschedule</button>}{' '}
                  {a.status === 'confirmed' && a.startsAt && new Date(a.startsAt) <= new Date() && <><button className="acq-btn" onClick={() => void act(a.id, { action: 'complete' })}>Completed</button> <button className="acq-btn" onClick={() => void act(a.id, { action: 'no_show' })}>No-show</button> </>}
                  {['requested', 'pending_confirmation', 'confirmed'].includes(a.status) && <button className="acq-btn acq-btn-danger" onClick={() => { const r = prompt('Reason for cancelling (optional)'); if (r !== null) void act(a.id, { action: 'cancel', reason: r }); }}>Cancel</button>}
                  {moving === a.id && <Reschedule appt={a} tz={tz} onPick={(start, staffId) => void act(a.id, { action: 'reschedule', start, staffId })} />}
                </>}</td>
              </tr>))}
          </tbody></table></div>
        )}
      </Card>
      </>}
    </>
  );
}

