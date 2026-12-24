'use client';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

interface F { id: string; entity: string; key: string; label: string; type: string; options: string[] | null; required: boolean }

export default function Fields() {
  const { data, error, reload } = useApi<{ fields: F[] }>('/api/crm-core/fields');
  const [f, setF] = useState({ entity: 'contact', label: '', type: 'text', options: '', required: false }); const [err, setErr] = useState('');
  const add = async () => { const r = await api('/api/crm-core/fields', { method: 'POST', body: f }); if (r.ok) { setF({ ...f, label: '', options: '' }); setErr(''); reload(); } else setErr(r.error); };
  const del = async (id: string) => { if (!confirm('Delete this field? Values already saved on records are kept but no longer shown.')) return; const r = await api('/api/crm-core/fields', { method: 'DELETE', body: { id } }); if (r.ok) reload(); else setErr(r.error); };
  return (
    <>
      <Title title="Custom fields" sub="Add the details your business needs on contacts, leads and companies. Admins only." />
      <Err msg={error || err} />
      <div style={{ display: 'grid', gap: 16 }}>
        <Card title="New field"><div className="crm-form">
          <select className="acq-input" aria-label="Applies to" value={f.entity} onChange={(e) => setF({ ...f, entity: e.target.value })}><option value="contact">Contacts</option><option value="lead">Leads</option><option value="company">Companies</option></select>
          <input className="acq-input" aria-label="Label" placeholder="Label, e.g. Preferred dentist" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
          <select className="acq-input" aria-label="Type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="select">Choice list</option><option value="boolean">Yes / no</option></select>
          {f.type === 'select' && <input className="acq-input" aria-label="Options" placeholder="Options, separated by commas" value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} />}
          <div><button className="acq-btn acq-btn-primary" disabled={!f.label.trim()} onClick={add}>Add field</button></div>
        </div></Card>
        <Card title="Your fields">
          {!data && !error ? <Skeleton h={60} /> : data && data.fields.length === 0 ? <EmptyState title="No custom fields" body="Add one above." /> : data && (
            <table className="crm-table acq-rt"><thead><tr><th>Label</th><th>Applies to</th><th>Type</th><th /></tr></thead><tbody>{data.fields.map((x) => <tr key={x.id}><td data-primary>{x.label}</td><td data-label="Applies to">{x.entity}</td><td data-label="Type">{x.type}{x.options ? ` (${x.options.join(', ')})` : ''}</td><td data-actions><button className="acq-btn acq-btn-danger" onClick={() => void del(x.id)}>Delete</button></td></tr>)}</tbody></table>
          )}
        </Card>
      </div>
    </>
  );
}
