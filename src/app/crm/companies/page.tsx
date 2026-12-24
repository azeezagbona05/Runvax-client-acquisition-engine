'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi, useMembers } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';

interface Co { id: string; name: string; industry: string | null; website: string | null; assigneeId: string | null; _count: { contacts: number } }

export default function Companies() {
  const { name } = useMembers();
  const [q, setQ] = useState(''); const [adding, setAdding] = useState(false); const [f, setF] = useState({ name: '', website: '', industry: '' }); const [err, setErr] = useState('');
  const { data, error, reload } = useApi<{ total: number; companies: Co[] }>(`/api/crm-core/companies?q=${encodeURIComponent(q)}&limit=100`);
  const save = async () => { const r = await api('/api/crm-core/companies', { method: 'POST', body: f }); if (r.ok) { setAdding(false); setF({ name: '', website: '', industry: '' }); setErr(''); reload(); } else setErr(r.error); };
  return (
    <>
      <Title title="Companies" sub="Organizations your contacts belong to." right={<button className="acq-btn acq-btn-primary" onClick={() => setAdding((v) => !v)}>Add company</button>} />
      {adding && <Card title="Add a company"><Err msg={err} /><div className="crm-form">{(['name', 'website', 'industry'] as const).map((k) => <input key={k} className="acq-input" aria-label={k} placeholder={k[0].toUpperCase() + k.slice(1)} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />)}<div><button className="acq-btn acq-btn-primary" disabled={!f.name.trim()} onClick={save}>Save company</button></div></div></Card>}
      <Card>
        <div className="crm-bar"><input className="acq-input" aria-label="Search companies" placeholder="Search name, website or industry" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 220 }} /></div>
        <Err msg={error} />
        {!data && !error ? <Skeleton h={100} /> : data && data.companies.length === 0 ? <EmptyState title="No companies yet" body="Companies are created when you add one, or when a lead or import names one." /> : data && (
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Company</th><th>Industry</th><th>Website</th><th>Looked after by</th><th>People</th></tr></thead>
            <tbody>{data.companies.map((c) => <tr key={c.id}><td data-primary><Link href={`/crm/companies/${c.id}`} style={{ fontWeight: 600 }}>{c.name}</Link></td><td data-label="Industry">{c.industry ?? '—'}</td><td data-label="Website">{c.website ?? '—'}</td><td data-label="Looked after by">{name(c.assigneeId)}</td><td data-label="People">{c._count.contacts}</td></tr>)}</tbody></table></div>
        )}
      </Card>
    </>
  );
}
