'use client';
import { useEffect, useRef, useState } from 'react';
import { api, useApi } from './api';
import { Err } from './parts';
import { Skeleton } from '@/components/acq/ui';

interface Preview { label: string; counts: Record<string, number>; upcoming: number; googleEvents: number; /** Sales and their money records, which the law may require keeping. */ kept?: number }
const WORDS: Record<string, [string, string]> = { enquiries: ['enquiry', 'enquiries'], notes: ['history entry', 'history entries'], conversations: ['conversation, with every message', 'conversations, with every message'], appointments: ['appointment', 'appointments'], tasks: ['task', 'tasks'], opportunities: ['opportunity', 'opportunities'], automations: ['follow-up', 'follow-ups'], campaignContacts: ['campaign contact, with any replies', 'campaign contacts, with any replies'], listEntries: ['saved list entry', 'saved list entries'], files: ['document', 'documents'] };

export const erasedText = (left: number) => `Erased for good.${left ? ` ${left} calendar ${left === 1 ? 'entry' : 'entries'} could not be removed from Google Calendar: please delete ${left === 1 ? 'it' : 'them'} there.` : ''}`;

/** Owner only (the server checks). Shows what will go, then asks for the customer's name before anything happens. */
export default function EraseCustomer({ contactId, onErased, small }: { contactId: string; onErased: (googleLeft: number) => void; small?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`acq-btn acq-btn-danger${small ? ' acq-btn-sm' : ''}`} onClick={() => setOpen(true)}>Erase for good</button>
      {open && <Dialog contactId={contactId} close={() => setOpen(false)} onErased={(m) => { setOpen(false); onErased(m); }} />}
    </>
  );
}

function Dialog({ contactId, close, onErased }: { contactId: string; close: () => void; onErased: (googleLeft: number) => void }) {
  const box = useRef<HTMLDialogElement>(null), url = `/api/crm-core/contacts/${contactId}/erase`;
  const { data: p, error } = useApi<Preview>(url);
  const [typed, setTyped] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { box.current?.showModal(); }, []);
  const tidy = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const erase = async () => {
    setBusy(true); const r = await api<{ googleLeft: number }>(url, { method: 'POST', body: { confirm: typed } }); setBusy(false);
    if (!r.ok) return setErr(r.error);
    onErased(r.j.googleLeft);
  };
  const gone = p ? Object.entries(p.counts).filter(([k, n]) => n > 0 && WORDS[k]) : [];
  return (
    <dialog ref={box} className="acq-card acq-card-pad" aria-labelledby="erase-title" onCancel={(e) => { if (busy) e.preventDefault(); else close(); }} style={{ margin: 'auto', width: 'min(480px, calc(100vw - 32px))', maxHeight: 'calc(100dvh - 32px)', overflowY: 'auto', color: 'inherit' }}>
      <form onSubmit={(e) => { e.preventDefault(); void erase(); }} style={{ display: 'grid', gap: 12 }}>
        <h2 id="erase-title" style={{ fontSize: 17, fontWeight: 700, margin: 0, overflowWrap: 'anywhere' }}>{p ? `Erase ${p.label} for good?` : 'Erase for good?'}</h2>
        <Err msg={error || err} />
        {!p ? !error && <Skeleton h={100} /> : <>
          <p>This cannot be undone. It removes their details and:</p>
          <ul style={{ margin: 0, paddingLeft: 20, listStyle: 'disc' }}>{gone.length ? gone.map(([k, n]) => <li key={k}>{n} {WORDS[k][n === 1 ? 0 : 1]}</li>) : <li>nothing else: there is no history</li>}</ul>
          {p.upcoming > 0 && <p style={{ fontWeight: 600 }}>{p.upcoming === 1 ? '1 appointment is still to come. It goes too' : `${p.upcoming} appointments are still to come. They go too`}, and the customer is not told.</p>}
          {!!p.kept && <p>{p.kept === 1 ? '1 sale stays' : `${p.kept} sales stay`}, with {p.kept === 1 ? 'its' : 'their'} invoices, payments and receipts, because those are your financial records. They still show the customer’s name as it was printed on the documents, but no longer lead to a customer. Their portal account is closed.</p>}
          <p className="acq-sub">Past reports will no longer count them. Their company stays, here and among your saved businesses. Messages in your own mailbox, WhatsApp or Telegram stay there. A coded record that cannot be read back stops automatic messages to them in future.</p>
          <label style={{ display: 'grid', gap: 6, fontWeight: 600 }}><span style={{ overflowWrap: 'anywhere' }}>Type “{p.label}” to confirm</span><input className="acq-input" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        </>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="submit" className="acq-btn acq-btn-danger" disabled={busy || !p || tidy(typed) !== tidy(p.label)}>{busy ? 'Erasing…' : 'Erase for good'}</button>
          <button type="button" className="acq-btn" disabled={busy} onClick={close}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
