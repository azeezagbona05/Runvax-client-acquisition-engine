'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import OutreachLink from '@/components/OutreachLink';
import { useParams } from 'next/navigation';
import { api, useApi, useMembers, useSchedConfig, fmtIn, when, APPT_LABEL, apptTone, type Appt } from '@/components/crm/api';
import { Err, Pill, Title, sourceLabel } from '@/components/crm/parts';
import { Reschedule, SlotPicker } from '@/components/crm/Booking';
import { Timeline, type Event } from '@/components/crm/History';
import { Card, Skeleton } from '@/components/acq/ui';

interface Detail {
  appointment: Appt & { locationName: string | null; cancelReason: string | null; createdAt: string };
  history: Event[]; conversationId: string | null; canOpenContact: boolean; canChange: boolean;
}

export default function AppointmentPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useApi<Detail>(`/api/crm-core/scheduling/appointments/${id}`);
  const { data: cfg } = useSchedConfig(); const tz = cfg?.settings.timezone ?? 'UTC';
  const { name } = useMembers();
  const [err, setErr] = useState(''), [moving, setMoving] = useState(false), [serviceId, setServiceId] = useState('');
  if (!data) return error ? <Err msg={error} /> : <Skeleton h={160} />;
  const a = data.appointment;
  const act = async (body: Record<string, unknown>) => { const r = await api(`/api/crm-core/scheduling/appointments/${id}`, { method: 'PATCH', body }); if (r.ok) { setErr(''); setMoving(false); reload(); } else setErr(r.error); };
  const who = a.contact?.name || a.contact?.email || a.contact?.phone || 'Customer';
  const time = (iso: string | null) => fmtIn(iso, tz, { hour: '2-digit', minute: '2-digit' });
  const rows: Array<[string, React.ReactNode]> = [
    ['Customer', data.canOpenContact ? <Link href={`/crm/contacts/${a.contactId}`} style={{ textDecoration: 'underline', fontWeight: 600 }}>{who}</Link> : who],
    ['Contact', [a.contact?.email, a.contact?.phone].filter(Boolean).join(' · ') || '—'],
    ['Service', a.serviceName ?? '—'], ['With', a.staffName ?? '—'],
    ['Date', a.startsAt ? fmtIn(a.startsAt, tz, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'No time chosen'],
    ['Time', a.startsAt ? `${time(a.startsAt)} to ${time(a.endsAt)} (${tz})` : '—'],
    ['Location', a.locationName ?? '—'], ['Booked through', sourceLabel(a.source)],
    ...(a.cancelReason ? [['Why cancelled', a.cancelReason] as [string, React.ReactNode]] : []),
    ...(data.conversationId ? [['Conversation', <Link key="c" href={`/crm/conversations/${data.conversationId}`} style={{ textDecoration: 'underline' }}>Open the conversation it came from</Link>] as [string, React.ReactNode]] : []),
  ];
  const past = !!a.startsAt && new Date(a.startsAt) <= new Date();
  return (
    <>
      <Title title={`${a.serviceName ?? 'Appointment'} · ${who}`} sub={a.startsAt ? fmtIn(a.startsAt, tz) : 'Requested, with no time yet'} right={<Link className="acq-btn" href="/crm/calendar">← Calendar</Link>} />
      <Err msg={err} />
      {(a.contact?.phone || a.contact?.email) && (
        <div className="crm-quick">
          {a.contact.phone && <OutreachLink sameTab className="acq-btn" url={`tel:${a.contact.phone.replace(/[^\d+]/g, '')}`} target={{ phone: a.contact.phone }}><Phone size={18} aria-hidden="true" />Call</OutreachLink>}
          {a.contact.email && <OutreachLink sameTab className="acq-btn" url={`mailto:${a.contact.email}`} target={{ email: a.contact.email }}><Mail size={18} aria-hidden="true" />Email</OutreachLink>}
          {a.contact.phone?.startsWith('+') && <OutreachLink className="acq-btn" url={`https://wa.me/${a.contact.phone.replace(/\D/g, '')}`} target={{ phone: a.contact.phone }}><MessageCircle size={18} aria-hidden="true" />WhatsApp</OutreachLink>}
        </div>
      )}
      <div className="crm-cols">
        <div style={{ order: 1, minWidth: 0, display: 'grid', gap: 16 }}>
          <Card title="Appointment" right={<Pill tone={apptTone(a.status)}>{APPT_LABEL[a.status] ?? a.status}</Pill>}>
            <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(96px, max-content) minmax(0, 1fr)', gap: '6px 16px', margin: 0 }}>
              {rows.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt className="acq-faint" style={{ fontSize: 13 }}>{k}</dt><dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{v}</dd></div>)}
            </dl>
            {!data.canChange && <p className="acq-sub" style={{ marginTop: 14 }}>You can view this appointment. The person it belongs to, or a manager, can change it.</p>}
            {data.canChange && <div className="crm-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
              {a.status === 'pending_confirmation' && <button className="acq-btn acq-btn-green" onClick={() => void act({ action: 'confirm' })}>Confirm</button>}
              {['pending_confirmation', 'confirmed'].includes(a.status) && <button className="acq-btn" onClick={() => setMoving((v) => !v)}>Reschedule</button>}
              {a.status === 'confirmed' && past && <><button className="acq-btn" onClick={() => void act({ action: 'complete' })}>Completed</button><button className="acq-btn" onClick={() => void act({ action: 'no_show' })}>No-show</button></>}
              {['requested', 'pending_confirmation', 'confirmed'].includes(a.status) && <button className="acq-btn acq-btn-danger" onClick={() => { const r = prompt('Reason for cancelling (optional)'); if (r !== null) void act({ action: 'cancel', reason: r }); }}>Cancel</button>}
            </div>}
            {moving && <Reschedule appt={a} tz={tz} onPick={(start, staffId) => void act({ action: 'reschedule', start, staffId })} />}
          </Card>
          {data.canChange && a.status === 'requested' && (
            <Card title="Choose a time">
              <select className="acq-input" aria-label="Service for this request" value={serviceId || cfg?.services.find((s) => s.name === a.serviceName)?.id || ''} onChange={(e) => setServiceId(e.target.value)}><option value="">Choose a service</option>{cfg?.services.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.durationMin} min)</option>)}</select>
              {(() => { const sid = serviceId || cfg?.services.find((s) => s.name === a.serviceName && s.active)?.id; return sid ? <SlotPicker serviceId={sid} tz={tz} onPick={(start, staffId) => void act({ action: 'schedule', serviceId: sid, staffId, start })} /> : null; })()}
            </Card>
          )}
        </div>
        <div style={{ order: 2, display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <Card title="Notes"><textarea key={a.notes ?? ''} className="acq-input" aria-label="Appointment notes" readOnly={!data.canChange} rows={4} defaultValue={a.notes ?? ''} placeholder="What should whoever sees them know?" onBlur={(e) => e.target.value !== (a.notes ?? '') && void act({ action: 'notes', notes: e.target.value })} style={{ width: '100%', height: 'auto', padding: 8 }} maxLength={1000} /></Card>
          <Card title="History">{data.history.length ? <Timeline events={data.history} name={name} /> : <p className="acq-sub">Booked {when(a.createdAt)}.</p>}</Card>
        </div>
      </div>
    </>
  );
}
