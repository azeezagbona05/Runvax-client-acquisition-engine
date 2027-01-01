'use client';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err } from '@/components/crm/parts';
import { Skeleton } from '@/components/acq/ui';
import { showQty } from '@/lib/crm/sales/money';
import { ACCEPT, Buttons, Dialog, instant, Money, newKey, today, upload } from './ui';
import type { Settings } from './SaleForm';

/** Recording money. Somebody who may not confirm it records it as waiting, and it does not count until somebody does. */
export function RecordPayment({ saleId, left, currency, close, done }: { saleId: string; left: string; currency: string; close: () => void; done: (said: string) => void }) {
  const { data: cfg, error } = useApi<Settings>('/api/crm-core/sales-settings');
  const [f, setF] = useState({ amount: showQty(left), method: '', paidAt: today(), reference: '', notes: '' }), [confirm, setConfirm] = useState(true), [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState(''), [twice, setTwice] = useState(false), [busy, setBusy] = useState(false), [key] = useState(newKey);
  const ways = cfg?.paymentMethods.filter((m) => m.active) ?? [], method = f.method || ways[0]?.key || '';
  const save = async () => {
    setBusy(true); setErr('');
    const r = await api<{ id: string; status: string }>(`/api/crm-core/sales/${saleId}/payments`, { method: 'POST', body: { ...f, method, paidAt: instant(f.paidAt), confirm: !!cfg?.can.confirm && confirm, confirmDuplicate: twice, idempotencyKey: key } });
    if (!r.ok) { setBusy(false); setTwice(r.code === 'possible_duplicate'); return setErr(r.error); }
    const up = file ? await upload(file, { kind: 'payment', paymentId: r.j.id }) : null;
    setBusy(false); done([r.j.status === 'confirmed' ? 'Payment recorded.' : 'Payment recorded. It counts once somebody confirms it.', up && !up.ok ? `The file was not added: ${up.error}` : ''].filter(Boolean).join(' ')); close();
  };
  return (
    <Dialog title="Record a payment" close={close} busy={busy}>
      {!cfg ? error ? <Err msg={error} /> : <Skeleton h={160} /> : (
        <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Err msg={err} />
          <p className="acq-sub">Left to pay: <Money v={left} c={currency} strong /></p>
          <div className="crm-two">
            <label>Amount ({currency})<input className="acq-input" inputMode="decimal" required value={f.amount} onChange={(e) => { setF({ ...f, amount: e.target.value }); setTwice(false); }} /></label>
            <label>Paid by<select className="acq-input" value={method} onChange={(e) => { setF({ ...f, method: e.target.value }); setTwice(false); }}>{ways.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></label>
            <label>Date<input className="acq-input" type="date" required max={today()} value={f.paidAt} onChange={(e) => { setF({ ...f, paidAt: e.target.value }); setTwice(false); }} /></label>
            <label>Reference (optional)<input className="acq-input" maxLength={120} placeholder="From the bank or card slip" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
          </div>
          <label>Notes for your team (optional)<input className="acq-input" maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
          <label>Proof of payment (optional)<input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          {cfg.can.confirm ? <label><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> The money has arrived</label>
            : <p className="crm-note" style={{ margin: 0 }}>Somebody who can confirm payments will check that it arrived. Until then it does not count as paid.</p>}
          <Buttons busy={busy} label={twice ? 'Record it anyway' : 'Record payment'} close={close} />
        </form>
      )}
    </Dialog>
  );
}

export interface Payment { id: string; number: string; kind: string; status: string; amount: string; currency: string; method: string; methodLabel: string; reference: string | null; paidAt: string; notes: string | null; recordedById: string | null; confirmedById: string | null; confirmedAt: string | null; rejectedById?: string | null; rejectReason: string | null; ofPaymentId?: string | null; createdAt: string }

/** Giving money back. The payment stays as it was; the refund is a record of its own. */
export function Refund({ payment: p, close, done }: { payment: Payment; close: () => void; done: (said: string) => void }) {
  const { data: cfg } = useApi<Settings>('/api/crm-core/sales-settings');
  const [f, setF] = useState({ amount: showQty(p.amount), method: p.method, paidAt: today(), reference: '', reason: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [key] = useState(newKey);
  const ways = cfg?.paymentMethods.filter((m) => m.active || m.key === p.method) ?? [{ key: p.method, label: p.methodLabel, active: true }];
  const save = async () => { setBusy(true); const r = await api<{ number: string }>(`/api/crm-core/payments/${p.id}`, { method: 'PATCH', body: { action: 'refund', ...f, paidAt: instant(f.paidAt), idempotencyKey: key } }); setBusy(false); if (r.ok) { done(`Refund ${r.j.number} recorded.`); close(); } else setErr(r.error); };
  return (
    <Dialog title={`Refund payment ${p.number}`} close={close} busy={busy}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Err msg={err} />
        <p className="acq-sub">This records a refund. RUNVAX does not move any money: pay the customer back yourself.</p>
        <div className="crm-two">
          <label>Amount ({p.currency})<input className="acq-input" inputMode="decimal" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label>Paid back by<select className="acq-input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{ways.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></label>
          <label>Date<input className="acq-input" type="date" required max={today()} value={f.paidAt} onChange={(e) => setF({ ...f, paidAt: e.target.value })} /></label>
          <label>Reference (optional)<input className="acq-input" maxLength={120} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
        </div>
        <label>Why<input className="acq-input" required maxLength={300} placeholder="Printed on the refund receipt" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
        <Buttons busy={busy} label="Record refund" close={close} disabled={!f.reason.trim()} />
      </form>
    </Dialog>
  );
}
