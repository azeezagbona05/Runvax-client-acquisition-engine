'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err, Pill } from '@/components/crm/parts';
import { showMoney } from '@/lib/crm/sales/money';

/** What the sales screens share: the words for each state, money as text, dialogs, and the two pickers. */

const TONE = { good: 'acq-pill-green', wait: 'acq-pill-amber', plain: 'acq-pill-gray', bad: 'acq-pill-red', info: 'acq-pill-blue' };
export const SALE_STATE: Record<string, [string, string]> = { draft: ['Draft', TONE.plain], pending: ['Pending', TONE.wait], confirmed: ['Confirmed', TONE.info], partially_paid: ['Partially paid', TONE.wait], paid: ['Paid', TONE.good], refunded: ['Refunded', TONE.plain], cancelled: ['Cancelled', TONE.plain] };
export const INVOICE_STATE: Record<string, [string, string]> = { draft: ['Draft', TONE.plain], issued: ['Issued', TONE.info], partially_paid: ['Partially paid', TONE.wait], paid: ['Paid', TONE.good], overdue: ['Overdue', TONE.bad], refunded: ['Refunded', TONE.plain], cancelled: ['Cancelled', TONE.plain] };
export const PAYMENT_STATE: Record<string, [string, string]> = { recorded: ['Waiting to be confirmed', TONE.wait], confirmed: ['Confirmed', TONE.good], rejected: ['Rejected', TONE.plain], reversed: ['Reversed', TONE.plain] };
export const PAYMENT_KIND: Record<string, string> = { payment: 'Payment', refund: 'Refund', reversal: 'Reversal' };
export const CREDIT_STATE: Record<string, [string, string]> = { issued: ['Issued', TONE.info], cancelled: ['Cancelled', TONE.plain] };
export const RECEIPT_KIND: Record<string, string> = { receipt: 'Receipt', refund: 'Refund receipt', reversal: 'Reversal record' };
export const COMMISSION_STATE: Record<string, [string, string]> = { earned: ['Waiting for approval', TONE.wait], approved: ['Approved', TONE.info], paid: ['Paid out', TONE.good], void: ['Withdrawn', TONE.plain] };
export const State = ({ of, is }: { of: Record<string, [string, string]>; is: string }) => <Pill tone={of[is]?.[1] ?? TONE.plain}>{of[is]?.[0] ?? is}</Pill>;

export const Money = ({ v, c, strong }: { v: string | null | undefined; c: string; strong?: boolean }) => <span className="crm-money" style={strong ? { fontWeight: 700 } : undefined}>{v === null || v === undefined ? '—' : showMoney(v, c)}</span>;
/** True for any amount that is not nothing, whatever its sign. */
export const some = (v: string | null | undefined) => /[1-9]/.test(v ?? '');
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Today, as a date field writes it, where the person is. */
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** A chosen day as an instant: now for today, so it is never in the future; noon for any other day. */
export const instant = (v: string) => (v === today() ? new Date() : new Date(`${v}T12:00:00`)).toISOString();
/** The start of a chosen day, or of the one after it, for "from" and "to" filters that include both days. */
export const dayEdge = (v: string, end = false) => { if (!v) return ''; const d = new Date(`${v}T00:00:00`); if (isNaN(d.getTime())) return ''; if (end) d.setDate(d.getDate() + 1); return d.toISOString(); };
export const query = (o: Record<string, string | number | null | undefined>) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v !== null && v !== undefined) q.set(k, String(v)); return q.toString(); };
/** One per attempt, so pressing twice or a retry after a lost connection never records a thing twice. */
export const newKey = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function Dialog({ title, close, busy, wide, children }: { title: string; close: () => void; busy?: boolean; wide?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const b = box.current; b?.showModal(); return () => b?.close(); }, []);
  return (
    <dialog ref={box} className="acq-card acq-card-pad crm-dialog" aria-labelledby={id} style={{ width: `min(${wide ? 720 : 480}px, calc(100vw - 32px))` }}
      onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
      <h2 id={id} style={{ fontSize: 17, fontWeight: 700, margin: '0 0 12px', overflowWrap: 'anywhere' }}>{title}</h2>
      {children}
    </dialog>
  );
}

/** Asks before something that matters, with a reason when one is kept on record. `run` gives back what went wrong, or nothing. */
export function Ask({ title, body, reason, label, danger, run, close }: { title: string; body?: ReactNode; reason?: string; label: string; danger?: boolean; run: (reason: string) => Promise<string | void>; close: () => void }) {
  const [why, setWhy] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); const e = await run(why.trim()); setBusy(false); if (e) setErr(e); else close(); };
  return (
    <Dialog title={title} close={close} busy={busy}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Err msg={err} />
        {body && <div className="acq-sub">{body}</div>}
        {reason && <label>{reason}<textarea className="acq-input" rows={2} maxLength={300} required value={why} onChange={(e) => setWhy(e.target.value)} style={{ height: 'auto' }} /></label>}
        <Buttons busy={busy} label={label} danger={danger} close={close} disabled={!!reason && !why.trim()} />
      </form>
    </Dialog>
  );
}
export const Buttons = ({ busy, label, danger, disabled, close }: { busy: boolean; label: string; danger?: boolean; disabled?: boolean; close: () => void }) => (
  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
    <button type="submit" className={`acq-btn ${danger ? 'acq-btn-danger' : 'acq-btn-primary'}`} disabled={busy || disabled}>{busy ? 'Working…' : label}</button>
    <button type="button" className="acq-btn" disabled={busy} onClick={close}>{danger ? 'Keep it' : 'Cancel'}</button>
  </div>
);

export function Pager({ total, limit, offset, set }: { total: number; limit: number; offset: number; set: (offset: number) => void }) {
  if (total <= limit) return null;
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'flex-end', marginTop: 14, flexWrap: 'wrap' }}>
      <span className="acq-sub" style={{ fontSize: 13 }}>{offset + 1} to {Math.min(total, offset + limit)} of {total.toLocaleString()}</span>
      <button type="button" className="acq-btn acq-btn-sm" disabled={offset === 0} onClick={() => set(Math.max(0, offset - limit))}>Previous</button>
      <button type="button" className="acq-btn acq-btn-sm" disabled={offset + limit >= total} onClick={() => set(offset + limit)}>Next</button>
    </div>
  );
}

/** Type a few letters, choose one. Arrow keys and Enter work too. */
export function Picker<T extends { id: string }>({ label, placeholder, url, rows, show, pick, extra, autoFocus }: { label: string; placeholder: string; url: (q: string) => string; rows: (j: never) => T[]; show: (t: T) => ReactNode; pick: (t: T) => void; extra?: (q: string, clear: () => void) => ReactNode; autoFocus?: boolean }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [at, setAt] = useState(0), id = useId(), box = useRef<HTMLDivElement>(null);
  const { data } = useApi<never>(open ? url(q.trim()) : null), found = data ? rows(data) : [];
  useEffect(() => { const f = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; window.addEventListener('mousedown', f); return () => window.removeEventListener('mousedown', f); }, []);
  const clear = () => { setQ(''); setOpen(false); setAt(0); };
  const choose = (t: T) => { pick(t); clear(); };
  return (
    <div ref={box} style={{ position: 'relative' }}>
      <input className="acq-input" role="combobox" aria-label={label} aria-expanded={open} aria-controls={id} aria-autocomplete="list" aria-activedescendant={open && found[at] ? `${id}-${at}` : undefined} autoComplete="off" autoFocus={autoFocus} placeholder={placeholder} value={q}
        onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setAt((n) => Math.max(0, Math.min(found.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1)))); }
          if (e.key === 'Enter') { e.preventDefault(); if (open && found[at]) choose(found[at]); }
        }} />
      {open && (
        <div className="crm-pick">
          <ul id={id} role="listbox" aria-label={label}>{found.map((t, i) => <li key={t.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); choose(t); }}>{show(t)}</li>)}</ul>
          {data && !found.length && <p className="acq-sub" style={{ padding: '8px 12px' }}>{q.trim() ? 'Nothing found.' : 'Nothing here yet.'}</p>}
          {!data && <p className="acq-sub" style={{ padding: '8px 12px' }}>Looking…</p>}
          {extra?.(q.trim(), clear)}
        </div>
      )}
    </div>
  );
}

export interface Person { id: string; name: string | null; email: string | null; phone: string | null }
export const personName = (p: Omit<Person, 'id'>) => p.name || p.email || p.phone || 'Unnamed';
/** Finds a customer, or adds one without leaving the page. */
export function PickCustomer({ pick, autoFocus }: { pick: (p: Person) => void; autoFocus?: boolean }) {
  const [adding, setAdding] = useState<string | null>(null);
  return (
    <>
      <Picker<Person> label="Customer" placeholder="Type a name, email or phone number" autoFocus={autoFocus} url={(q) => `/api/crm-core/contacts?limit=8&q=${encodeURIComponent(q)}`} rows={(j: { contacts: Person[] }) => j.contacts}
        show={(c) => <><b>{personName(c)}</b>{c.name && (c.email || c.phone) ? <span className="acq-sub"> · {c.email || c.phone}</span> : null}</>} pick={pick}
        extra={(q, clear) => <button type="button" className="crm-pick-add" onClick={() => { clear(); setAdding(q); }}>+ New customer{q ? ` “${q}”` : ''}</button>} />
      {adding !== null && <NewCustomer start={adding} close={() => setAdding(null)} done={(p) => { setAdding(null); pick(p); }} />}
    </>
  );
}
function NewCustomer({ start, close, done }: { start: string; close: () => void; done: (p: Person) => void }) {
  const isMail = start.includes('@'), isPhone = /^[+\d][\d\s()-]{5,}$/.test(start);
  const [f, setF] = useState({ name: isMail || isPhone ? '' : start, email: isMail ? start : '', phone: isPhone ? start : '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); const r = await api<{ id: string }>('/api/crm-core/contacts', { method: 'POST', body: f }); setBusy(false);
    if (r.ok) done({ id: r.j.id, name: f.name || null, email: f.email || null, phone: f.phone || null }); else setErr(r.error);
  };
  return (
    <Dialog title="New customer" close={close} busy={busy}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void save(); }}>
        <Err msg={err} />
        <label>Name<input className="acq-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Email<input className="acq-input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label>Phone<input className="acq-input" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        <p className="acq-faint" style={{ fontSize: 12.5 }}>If you already know this email or phone number, the existing customer is used.</p>
        <Buttons busy={busy} label="Add customer" close={close} disabled={!f.name.trim() && !f.email.trim() && !f.phone.trim()} />
      </form>
    </Dialog>
  );
}

/** Sends one file with its details. The ordinary helper only speaks JSON. */
export async function upload(file: File, fields: Record<string, string>): Promise<{ ok: true; j: { id: string } } | { ok: false; error: string }> {
  if (file.size > 4 * 1024 * 1024) return { ok: false, error: 'That file is too large (the limit is 4 MB).' };
  const f = new FormData(); f.set('file', file); for (const [k, v] of Object.entries(fields)) f.set(k, v);
  try { const r = await fetch('/api/crm-core/files', { method: 'POST', body: f }), j = (await r.json().catch(() => ({}))) as { id: string; error?: string }; return r.ok ? { ok: true, j } : { ok: false, error: j.error ?? 'The file could not be added.' }; }
  catch { return { ok: false, error: 'Could not reach the server.' }; }
}
export const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.csv,.txt';
export const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Email or WhatsApp an invoice or receipt. Nothing is sent until the button is pressed. */
export function SendDoc({ url, action, email, title, close, done }: { url: string; action: 'send' | 'remind'; email: string | null; title: string; close: () => void; done: (to: string) => void }) {
  const [via, setVia] = useState('email'), [to, setTo] = useState(email ?? ''), [message, setMessage] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); const r = await api<{ sentTo: string }>(url, { method: url.includes('/receipts/') ? 'POST' : 'PATCH', body: { action, via, to, message } }); setBusy(false); if (r.ok) { done(r.j.sentTo); close(); } else setErr(r.error); };
  return (
    <Dialog title={title} close={close} busy={busy}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Err msg={err} />
        <label>Send by<select className="acq-input" value={via} onChange={(e) => setVia(e.target.value)}><option value="email">Email, with the PDF attached</option><option value="whatsapp">WhatsApp, in your open conversation with them</option></select></label>
        {via === 'email' && <>
          <label>To<input className="acq-input" type="email" required value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <label>Add a few words (optional)<textarea className="acq-input" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} style={{ height: 'auto' }} /></label>
        </>}
        <Buttons busy={busy} label="Send" close={close} />
      </form>
    </Dialog>
  );
}

/** A filter on one customer or one product: type to find it, then it shows as a chip that can be taken off. A link may arrive with only the id. */
export function FilterBy({ what, id, set }: { what: 'customer' | 'product'; id: string; set: (id: string) => void }) {
  const [known, setKnown] = useState<{ id: string; label: string } | null>(null), isCustomer = what === 'customer', path = isCustomer ? 'contacts' : 'products';
  const { data } = useApi<{ contact?: Person; product?: { name: string } }>(id && known?.id !== id ? `/api/crm-core/${path}/${encodeURIComponent(id)}` : null);
  const label = known?.id === id ? known.label : data?.contact ? personName(data.contact) : data?.product?.name ?? (isCustomer ? 'One customer' : 'One product');
  if (id) return <span className="crm-chip">{label}<button type="button" aria-label={`Stop filtering by ${label}`} onClick={() => set('')}>×</button></span>;
  return <div style={{ width: 190 }}><Picker<{ id: string; label: string }> label={`Filter by ${what}`} placeholder={isCustomer ? 'Any customer' : 'Any product'} url={(q) => `/api/crm-core/${path}?limit=8${isCustomer ? '' : '&status=all'}&q=${encodeURIComponent(q)}`}
    rows={(j: { contacts?: Person[]; products?: { id: string; name: string }[] }) => (j.contacts ?? []).map((p) => ({ id: p.id, label: personName(p) })).concat((j.products ?? []).map((p) => ({ id: p.id, label: p.name })))} show={(x) => x.label} pick={(x) => { setKnown(x); set(x.id); }} /></div>;
}
