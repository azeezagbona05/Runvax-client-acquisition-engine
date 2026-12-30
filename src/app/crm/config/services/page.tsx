'use client';
import { useState } from 'react';
import { api, useSchedConfig, type SchedConfig } from '@/components/crm/api';
import { Err, Pill, Title } from '@/components/crm/parts';
import BookingPageCard from '@/components/crm/BookingPageCard';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

type Svc = SchedConfig['services'][number];
const blank = { name: '', description: '', durationMin: 30, bufferBeforeMin: 0, bufferAfterMin: 0 };

export default function Services() {
  const { data, error, reload } = useSchedConfig();
  const [form, setForm] = useState<(typeof blank & { id?: string }) | null>(null); const [err, setErr] = useState('');
  const save = async () => { if (!form) return; const r = await api('/api/crm-core/scheduling/config', { method: 'POST', body: { kind: 'service', ...form } }); if (r.ok) { setForm(null); setErr(''); reload(); } else setErr(r.error); };
  const toggle = async (s: Svc, patch: Record<string, unknown> = { active: !s.active }) => { const r = await api('/api/crm-core/scheduling/config', { method: 'POST', body: { kind: 'service', id: s.id, ...patch } }); if (r.ok) reload(); else setErr(r.error); };
  const num = (k: 'durationMin' | 'bufferBeforeMin' | 'bufferAfterMin', label: string) => <label className="acq-faint" style={{ fontSize: 12.5 }}>{label}<input className="acq-input" type="number" min={0} value={form![k]} onChange={(e) => setForm({ ...form!, [k]: Number(e.target.value) })} /></label>;
  return (
    <>
      <Title title="Services" sub="What customers can book. Duration and buffers decide which times the calendar offers." right={<button className="acq-btn acq-btn-primary" onClick={() => setForm({ ...blank })}>Add service</button>} />
      <Err msg={error || err} />
      {form && <Card title={form.id ? 'Edit service' : 'New service'}><div className="crm-form">
        <input className="acq-input" aria-label="Service name" placeholder="Service name, e.g. Consultation" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className="acq-input" aria-label="Description" placeholder="Short description (optional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <div className="crm-fields" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{num('durationMin', 'Duration (minutes)')}{num('bufferBeforeMin', 'Buffer before (min)')}{num('bufferAfterMin', 'Buffer after (min)')}</div>
        <div><button className="acq-btn acq-btn-primary" onClick={() => void save()}>Save</button> <button className="acq-btn" onClick={() => setForm(null)}>Cancel</button></div>
      </div></Card>}
      <Card>
        {!data && !error ? <Skeleton h={80} /> : data && data.services.length === 0 ? <EmptyState title="No services yet" body="Add the first thing customers can book. Then give a team member hours and tick the service for them." /> : data && (
          <table className="crm-table acq-rt"><thead><tr><th>Service</th><th>Duration</th><th>Buffers</th><th>Offered by</th><th /></tr></thead><tbody>
            {data.services.map((s) => <tr key={s.id}><td data-primary><b>{s.name}</b>{s.description && <div className="acq-faint" style={{ fontSize: 12.5 }}>{s.description}</div>}</td><td data-label="Duration">{s.durationMin} min</td><td data-label="Buffers">{s.bufferBeforeMin} before · {s.bufferAfterMin} after</td><td data-label="Offered by">{s.staff.length} {s.staff.length === 1 ? 'person' : 'people'} {!s.active && <Pill tone="acq-pill-gray">Off</Pill>}{s.active && !s.online && <Pill tone="acq-pill-gray">Not on the booking page</Pill>}</td>
              <td data-actions><button className="acq-btn" onClick={() => setForm({ id: s.id, name: s.name, description: s.description ?? '', durationMin: s.durationMin, bufferBeforeMin: s.bufferBeforeMin, bufferAfterMin: s.bufferAfterMin })}>Edit</button> <button className="acq-btn" onClick={() => void toggle(s)}>{s.active ? 'Turn off' : 'Turn on'}</button>{s.active && <> <button className="acq-btn" aria-label={`${s.online ? 'Hide' : 'Show'} ${s.name} on the booking page`} onClick={() => void toggle(s, { online: !s.online })}>{s.online ? 'Hide online' : 'Show online'}</button></>}</td></tr>)}
          </tbody></table>
        )}
      </Card>
      {data && <div style={{ marginTop: 16 }}><BookingPageCard page={data.page} reload={reload} /></div>}
    </>
  );
}
