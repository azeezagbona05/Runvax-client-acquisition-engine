'use client';
import { useState } from 'react';
import { api } from '@/components/crm/api';
import { Err } from '@/components/crm/parts';
import { Buttons, Dialog, Money, newKey } from './ui';

export interface CreditRow { id: string; number: string; status: string; amount: string; currency: string; reason: string; issuedAt: string; sentAt: string | null }
/** Takes something off what is still owed. Nothing is paid back by it. */
export default function CreditDialog({ invoiceId, number, left, currency, close, done }: { invoiceId: string; number: string; left: string; currency: string; close: () => void; done: (said: string) => void }) {
  const [amount, setAmount] = useState(''), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [key] = useState(newKey);
  const save = async () => { setBusy(true); const r = await api<{ number: string }>(`/api/crm-core/invoices/${invoiceId}`, { method: 'PATCH', body: { action: 'credit', amount, reason, idempotencyKey: key } }); setBusy(false); if (r.ok) { done(`Credit note ${r.j.number} issued.`); close(); } else setErr(r.error); };
  return (
    <Dialog title={`Credit note on invoice ${number}`} close={close} busy={busy}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Err msg={err} />
        <p className="acq-sub">Takes an amount off what the customer still owes, for example for damaged goods. The invoice itself stays as it was. Left to pay: <Money v={left} c={currency} strong />. To give back money they already paid, refund the payment instead.</p>
        <label>Amount ({currency}), tax included<input className="acq-input" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label>Reason<input className="acq-input" required maxLength={300} placeholder="Printed on the credit note" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <Buttons busy={busy} label="Issue credit note" close={close} disabled={!amount.trim() || !reason.trim()} />
      </form>
    </Dialog>
  );
}
