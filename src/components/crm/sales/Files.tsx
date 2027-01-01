'use client';
import { useRef, useState } from 'react';
import { api, day, useApi } from '@/components/crm/api';
import { Err, Pill } from '@/components/crm/parts';
import { Card, Kebab, Skeleton } from '@/components/acq/ui';
import { ACCEPT, Ask, fileSize, upload } from './ui';

interface F { id: string; kind: string; name: string; size: number; shared: boolean; downloadable: boolean; createdAt: string }
/** Documents on a customer or a sale. Each stays with the team until somebody shares it with the customer. */
export default function Files({ contactId, saleId, canShare, canAdd = true }: { contactId?: string; saleId?: string; canShare: boolean; canAdd?: boolean }) {
  const { data, error, reload } = useApi<{ files: F[] }>(`/api/crm-core/files?${saleId ? `saleId=${saleId}` : `contactId=${contactId}`}`);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [removing, setRemoving] = useState<F | null>(null), pick = useRef<HTMLInputElement>(null);
  const add = async (file: File | undefined) => { if (!file) return; setBusy(true); setErr(''); const r = await upload(file, saleId ? { kind: 'sale', saleId } : { kind: 'customer', contactId: contactId! }); setBusy(false); if (pick.current) pick.current.value = ''; if (r.ok) reload(); else setErr(r.error); };
  const change = async (f: F, body: object) => { const r = await api(`/api/crm-core/files/${f.id}`, { method: 'PATCH', body }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  return (
    <Card title="Documents" right={canAdd && <button type="button" className="acq-btn acq-btn-sm" disabled={busy} onClick={() => pick.current?.click()}>{busy ? 'Adding…' : 'Add a file'}</button>}>
      <input ref={pick} type="file" hidden accept={ACCEPT} aria-label="Choose a file" onChange={(e) => void add(e.target.files?.[0])} />
      <Err msg={err || error} />
      {!data ? !error && <Skeleton h={48} /> : data.files.length === 0 ? <p className="acq-sub">No documents yet. PDF, pictures, Word, Excel, CSV or text, up to 4 MB each.</p> : (
        <ul className="crm-list">{data.files.map((f) => (
          <li key={f.id} className="crm-row">
            <div className="grow"><div><a href={`/api/crm-core/files/${f.id}?download=1`} style={{ fontWeight: 600 }}>{f.name}</a></div><div className="acq-sub" style={{ fontSize: 12.5 }}>{fileSize(f.size)} · {day(f.createdAt)}{f.kind === 'payment' ? ' · proof of payment' : ''}</div></div>
            {f.shared && <Pill tone="acq-pill-purple">{f.downloadable ? 'Shared' : 'Shared, name only'}</Pill>}
            {f.kind !== 'payment' && <Kebab label={`Options for ${f.name}`} items={[
              ...(canShare ? [{ label: f.shared ? 'Stop sharing' : 'Share in the customer portal', onClick: () => void change(f, { shared: !f.shared }) }, ...(f.shared ? [{ label: f.downloadable ? 'Do not allow downloads' : 'Allow downloads', onClick: () => void change(f, { downloadable: !f.downloadable }) }] : [])] : []),
              { label: 'Remove', danger: true, onClick: () => setRemoving(f) }]} />}
          </li>))}</ul>
      )}
      {removing && <Ask title={`Remove ${removing.name}?`} body="The file is deleted and cannot be brought back. That it existed stays in the audit log." label="Remove" danger close={() => setRemoving(null)}
        run={async () => { const r = await api(`/api/crm-core/files/${removing.id}`, { method: 'DELETE' }); if (!r.ok) return r.error; reload(); }} />}
    </Card>
  );
}
