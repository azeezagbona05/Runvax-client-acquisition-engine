'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { api, day, useApi, when } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Skeleton } from '@/components/acq/ui';
import type { DocSnapshot } from '@/lib/crm/sales/docTypes';
import type { CreditRow } from '@/components/crm/sales/Credit';
import DocView from '@/components/crm/sales/DocView';
import { Ask, CREDIT_STATE, SendDoc, State } from '@/components/crm/sales/ui';

interface Data { credit: CreditRow & { saleId: string; invoiceId: string; saleNumber: string; customerEmail: string | null; sentTo: string | null; issuedById: string | null; cancelledAt: string | null; cancelledById: string | null; cancelReason: string | null }; doc: DocSnapshot; people: Record<string, string>; can: { send: boolean; cancel: boolean } }
export default function CreditNotePage() {
  const { id } = useParams<{ id: string }>(), url = `/api/crm-core/credit-notes/${id}`, { data, error, reload } = useApi<Data>(url), [box, setBox] = useState(''), [said, setSaid] = useState('');
  if (!data) return error ? <><Title title="Credit note" right={<Link className="acq-btn" href="/crm/invoices">← All invoices</Link>} /><Err msg={error} /></> : <Skeleton h={320} />;
  const { credit: c, doc, people, can } = data, live = c.status === 'issued';
  return (
    <>
      <Title title={`Credit note ${c.number}`} sub={doc.customer.name} right={<Link className="acq-btn" href={`/crm/sales/${c.saleId}`}>← Sale {c.saleNumber}</Link>} />
      {said && <p role="status" className="crm-ok">{said}</p>}
      <div className="crm-actions" style={{ marginBottom: 14, alignItems: 'center' }}>
        <State of={CREDIT_STATE} is={c.status} />
        {live && can.send && <button type="button" className="acq-btn acq-btn-primary" onClick={() => setBox('send')}>{c.sentAt ? 'Send again' : 'Send to the customer'}</button>}
        <a className="acq-btn" href={`${url}/pdf`} target="_blank" rel="noopener">Open PDF to print</a>
        <a className="acq-btn" href={`${url}/pdf?download=1`}>Download PDF</a>
        {live && can.cancel && <button type="button" className="acq-btn acq-btn-danger" onClick={() => setBox('cancel')}>Cancel credit note</button>}
      </div>
      {!live && <p className="crm-note">Cancelled {when(c.cancelledAt)}{c.cancelledById ? ` by ${people[c.cancelledById]}` : ''}: {c.cancelReason}</p>}
      <p className="acq-sub" style={{ fontSize: 13, marginBottom: 14 }}>On <Link href={`/crm/invoices/${c.invoiceId}`} style={{ textDecoration: 'underline', fontWeight: 600 }}>invoice {doc.credit?.invoice}</Link> · issued {day(c.issuedAt)}{c.issuedById ? ` by ${people[c.issuedById]}` : ''}{c.sentAt ? ` · sent ${when(c.sentAt)} to ${c.sentTo}` : ''}</p>
      <DocView doc={doc} type="credit" />
      {box === 'send' && <SendDoc url={url} action="send" title={`Send credit note ${c.number}`} email={c.customerEmail} close={() => setBox('')} done={(to) => { setSaid(`Sent to ${to}.`); reload(); }} />}
      {box === 'cancel' && <Ask title={`Cancel credit note ${c.number}?`} body="It stays on record as cancelled, and the customer owes the amount again." reason="Why" label="Cancel the credit note" danger close={() => setBox('')} run={async (reason) => { const r = await api(url, { method: 'PATCH', body: { action: 'cancel', reason } }); if (!r.ok) return r.error; setSaid('Credit note cancelled.'); reload(); }} />}
    </>
  );
}
