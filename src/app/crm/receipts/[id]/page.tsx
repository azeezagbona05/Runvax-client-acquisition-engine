'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useApi, when } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Skeleton } from '@/components/acq/ui';
import type { DocSnapshot } from '@/lib/crm/sales/docTypes';
import DocView from '@/components/crm/sales/DocView';
import { RECEIPT_KIND, SendDoc } from '@/components/crm/sales/ui';

interface Data { receipt: { id: string; saleId: string; number: string; kind: string; sentAt: string | null; sentTo: string | null; saleNumber: string }; doc: DocSnapshot; can: { send: boolean } }
export default function ReceiptPage() {
  const { id } = useParams<{ id: string }>(), url = `/api/crm-core/receipts/${id}`;
  const { data, error, reload } = useApi<Data>(url), [sending, setSending] = useState(false), [said, setSaid] = useState('');
  if (!data) return error ? <><Title title="Receipt" right={<Link className="acq-btn" href="/crm/receipts">← All receipts</Link>} /><Err msg={error} /></> : <Skeleton h={320} />;
  const { receipt: r, doc } = data;
  return (
    <>
      <Title title={`${RECEIPT_KIND[r.kind]} ${r.number}`} sub={doc.customer.name} right={<Link className="acq-btn" href="/crm/receipts">← All receipts</Link>} />
      {said && <p role="status" className="crm-ok">{said}</p>}
      <div className="crm-actions" style={{ marginBottom: 14 }}>
        {data.can.send && <button type="button" className="acq-btn acq-btn-primary" onClick={() => setSending(true)}>{r.sentAt ? 'Send again' : 'Send to the customer'}</button>}
        <a className="acq-btn" href={`${url}/pdf`} target="_blank" rel="noopener">Open PDF to print</a>
        <a className="acq-btn" href={`${url}/pdf?download=1`}>Download PDF</a>
      </div>
      <p className="acq-sub" style={{ fontSize: 13, marginBottom: 14 }}>For <Link href={`/crm/sales/${r.saleId}`} style={{ textDecoration: 'underline', fontWeight: 600 }}>sale {r.saleNumber}</Link>{r.sentAt ? ` · sent ${when(r.sentAt)} to ${r.sentTo}` : ''}. A receipt is never changed; a refund or correction gets a record of its own.</p>
      <DocView doc={doc} type="receipt" />
      {sending && <SendDoc url={url} action="send" title={`Send receipt ${r.number}`} email={doc.customer.email} close={() => setSending(false)} done={(to) => { setSaid(`Sent to ${to}.`); reload(); }} />}
    </>
  );
}
