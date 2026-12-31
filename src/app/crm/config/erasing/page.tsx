'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, day, useApi } from '@/components/crm/api';
import { Err, Pill, Title } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';

interface Auto { on: boolean; since: string | null; days: number; archived: number; canChange: boolean }

export default function Erasing() {
  const { data, error, reload } = useApi<Auto>('/api/crm-core/auto-erase');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const change = async (d: Auto) => {
    if (!d.on && !confirm(`Erase archived customers for good after ${d.days} days? This cannot be undone once it happens. Nobody is erased in the first ${d.days} days.`)) return;
    setBusy(true); const r = await api('/api/crm-core/auto-erase', { method: 'POST', body: { on: !d.on } }); setBusy(false);
    if (r.ok) { setErr(''); reload(); } else setErr(r.error);
  };
  return (
    <>
      <Title title="Erasing customers" sub="Archiving hides a customer and can be undone. Erasing removes everything about them and cannot." right={<Link className="acq-btn" href="/crm/settings">← Settings</Link>} />
      <Err msg={error || err} />
      {!data ? !error && <Skeleton h={160} /> : <div style={{ display: 'grid', gap: 16 }}>
        <Card title="Erase archived customers automatically">
          <div style={{ display: 'grid', gap: 10, maxWidth: 640 }}>
            <p className="acq-sub"><Pill tone={data.on ? 'acq-pill-green' : 'acq-pill-gray'}>{data.on ? 'On' : 'Off'}</Pill> {data.on
              ? `Customers are erased for good ${data.days} days after they are archived. Anyone archived before you switched this on (${day(data.since)}) is kept for ${data.days} days from then. Restore a customer in that time to keep them.`
              : 'Archived customers are kept until you erase them yourself.'}</p>
            <p className="acq-sub">{data.archived} archived {data.archived === 1 ? 'customer' : 'customers'} now. <Link href="/crm/contacts?view=archived" style={{ textDecoration: 'underline', fontWeight: 600 }}>See them</Link></p>
            {data.canChange ? <div><button type="button" className={`acq-btn${data.on ? '' : ' acq-btn-primary'}`} disabled={busy} onClick={() => void change(data)}>{data.on ? 'Switch off' : 'Switch on'}</button></div> : <p className="acq-faint">Only the owner can change this.</p>}
          </div>
        </Card>
        <Card title="When a customer asks to be erased">
          <p className="acq-sub" style={{ maxWidth: 640 }}>The owner opens the customer and chooses “Erase for good” under their details. For an archived customer, the button is in the archived list. You see what will be removed before anything happens.</p>
        </Card>
      </div>}
    </>
  );
}
