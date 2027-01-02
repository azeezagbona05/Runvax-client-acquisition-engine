'use client';
import { useState } from 'react';
import { useApi, when } from '@/components/crm/api';
import { Err } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import type { ActivityRow } from '@/lib/crm/sales/activity';
import { Money } from './ui';

type Row = Omit<ActivityRow, 'at'> & { at: string };
const FIRST = 8;
/** Who did what to a sale and its documents, newest first. `changed` makes it look again. */
export default function Activity({ saleId, invoiceId, changed }: { saleId: string; invoiceId?: string; changed?: string }) {
  const { data, error } = useApi<{ rows: Row[]; more: boolean }>(`/api/crm-core/sales/${saleId}/activity?${invoiceId ? `invoice=${invoiceId}&` : ''}v=${encodeURIComponent(changed ?? '')}`), [all, setAll] = useState(false);
  return (
    <Card title={invoiceId ? 'Invoice history' : 'Activity'}>
      <Err msg={error} />
      {!data ? !error && <Skeleton h={80} /> : data.rows.length === 0 ? <p className="acq-sub">Nothing recorded yet.</p> : <>
        <ul className="crm-list">{(all ? data.rows : data.rows.slice(0, FIRST)).map((r) => (
          <li key={r.id} className="crm-row" style={{ alignItems: 'flex-start' }}><div className="grow"><div style={{ whiteSpace: 'normal', fontSize: 14 }}>{r.what}{r.name ? ` (${r.name})` : ''}</div>{r.detail && <div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{r.detail}</div>}<div className="acq-faint" style={{ fontSize: 12.5, whiteSpace: 'normal' }}>{when(r.at)} · {r.who}</div></div>{r.amount && r.currency && <Money v={r.amount} c={r.currency} />}</li>))}</ul>
        {data.rows.length > FIRST && <button type="button" className="acq-link" style={{ marginTop: 8, fontSize: 13.5 }} aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${data.rows.length}`}</button>}
        {all && data.more && <p className="acq-faint" style={{ fontSize: 12.5 }}>Older entries are in the organization’s activity log.</p>}</>}
    </Card>
  );
}
