'use client';
import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, useApi, useMembers } from '@/components/crm/api';
import { Err } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import { addLines, computeLine, currencyDp, decStr, showMoney, showQty, type LineMoney } from '@/lib/crm/sales/money';
import { unitPrice } from '@/lib/crm/sales/unitPrice';
import { newKey, personName, PickCustomer, Picker, instant, some, today, type Person } from './ui';

export interface Product { id: string; name: string; description: string | null; sku: string | null; kind: string; price: string; cost?: string | null; taxRate: string | null; taxInclusive: boolean; active: boolean; inPortal?: boolean; imageFileId: string | null; unit: { id: string; name: string; decimals: number }; category: { id: string; name: string } | null }
export interface SaleItem { id: string; productId: string | null; name: string; description: string | null; sku: string | null; unitName: string; unitDecimals: number; quantity: string; unitPrice: string; unitCost?: string | null; discountType: string | null; discountValue: string | null; taxRate: string; taxInclusive: boolean; discount: string; tax: string; total: string }
export interface Settings { currency: string; defaultTaxRate: string | null; taxLabel: string; paymentMethods: { key: string; label: string; active: boolean }[]; me: string; can: Can }
export interface Can { create: boolean; discount: boolean; cancel: boolean; record: boolean; confirm: boolean; refund: boolean; invoice: boolean; receipt: boolean; cost: boolean; share: boolean; everyone: boolean }

interface Line { key: string; id?: string; productId?: string; name: string; description: string; unitId: string; unitName: string; decimals: number; quantity: string; price: string; discountType: string; discount: string; tax: string; inclusive: boolean }
export interface Existing { id: string; contactId: string | null; customerName: string; salespersonId: string | null; saleDate: string; notes: string | null; customerNote: string | null; items: SaleItem[]; status: string }
export interface Origin { contact?: Person; opportunityId?: string; leadId?: string; salespersonId?: string | null }

const fromItem = (i: SaleItem): Line => ({ key: i.id, id: i.id, productId: i.productId ?? undefined, name: i.name, description: i.description ?? '', unitId: '', unitName: i.unitName, decimals: i.unitDecimals, quantity: showQty(i.quantity), price: showQty(i.unitPrice), discountType: i.discountType ?? 'percent', discount: i.discountValue ? showQty(i.discountValue) : '', tax: showQty(i.taxRate), inclusive: i.taxInclusive });

/** One form for a new sale and for changing one. What it adds up to is shown as you type; the server works it out again and that is what counts. */
export default function SaleForm({ sale, from, done, cancel }: { sale?: Existing; from?: Origin; done: (id: string) => void; cancel: () => void }) {
  const { data: cfg, error } = useApi<Settings>('/api/crm-core/sales-settings');
  const { data: cat } = useApi<{ units: { id: string; name: string; decimals: number; active: boolean }[] }>('/api/crm-core/catalogue');
  const { members, name } = useMembers();
  const [customer, setCustomer] = useState<Person | null>(sale?.contactId ? { id: sale.contactId, name: sale.customerName, email: null, phone: null } : from?.contact ?? null);
  const [lines, setLines] = useState<Line[]>(sale?.items.map(fromItem) ?? []);
  const [date, setDate] = useState(today(sale ? new Date(sale.saleDate) : undefined)), [seller, setSeller] = useState<string | null | undefined>(sale ? sale.salespersonId : from?.salespersonId);
  const [notes, setNotes] = useState(sale?.notes ?? ''), [note, setNote] = useState(sale?.customerNote ?? '');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(''), [key] = useState(newKey);
  const dp = cfg ? currencyDp(cfg.currency) : 2;
  const worked = useMemo(() => lines.map((l) => computeLine({ quantity: l.quantity, unitPrice: l.price, discountType: some(l.discount) ? l.discountType : null, discountValue: l.discount || '0', taxRate: l.tax || '0', taxInclusive: l.inclusive }, dp, l.decimals)), [lines, dp]);
  if (!cfg) return error ? <Err msg={error} /> : <Skeleton h={240} />;
  const good = worked.filter((r): r is { ok: true; line: LineMoney } => r.ok).map((r) => r.line), sum = addLines(good), m = (v: bigint) => showMoney(decStr(v, dp), cfg.currency);
  const free = cfg.can.discount, who = seller === undefined ? cfg.me : seller ?? '', ready = lines.length > 0 && worked.every((r) => r.ok);
  const change = (k: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const add = (p: Product) => setLines((ls) => [...ls, { key: newKey(), productId: p.id, name: p.name, description: p.description ?? '', unitId: p.unit.id, unitName: p.unit.name, decimals: p.unit.decimals, quantity: '1', price: showQty(p.price), discountType: 'percent', discount: '', tax: showQty(p.taxRate ?? cfg.defaultTaxRate ?? '0'), inclusive: p.taxInclusive }]);
  const addOwn = (typed: string) => { const u = cat?.units.find((x) => x.name === 'Piece') ?? cat?.units[0]; setLines((ls) => [...ls, { key: newKey(), name: typed, description: '', unitId: u?.id ?? '', unitName: u?.name ?? 'Unit', decimals: u?.decimals ?? 0, quantity: '1', price: '', discountType: 'percent', discount: '', tax: showQty(cfg.defaultTaxRate ?? '0'), inclusive: false }]); };
  const save = async (status: string, invoice = false) => {
    if (!customer) return setErr('Choose the customer.');
    setBusy(invoice ? 'invoice' : status); setErr('');
    const items = lines.map((l) => ({ id: l.id, productId: l.id ? undefined : l.productId, name: l.name, description: l.description, unitId: l.productId || l.id ? undefined : l.unitId, quantity: l.quantity, unitPrice: l.price, discountType: some(l.discount) ? l.discountType : null, discountValue: some(l.discount) ? l.discount : '0', taxRate: l.tax || '0', taxInclusive: l.inclusive }));
    const same = sale && date === today(new Date(sale.saleDate));
    const b = { contactId: customer.id, ...(same ? {} : { saleDate: instant(date) }), salespersonId: who || null, notes, customerNote: note, items };
    const r = sale ? await api(`/api/crm-core/sales/${sale.id}`, { method: 'PATCH', body: b }) : await api<{ id: string }>('/api/crm-core/sales', { method: 'POST', body: { ...b, status, ...(invoice ? { invoice } : {}), opportunityId: from?.opportunityId, leadId: from?.leadId, idempotencyKey: key } });
    setBusy('');
    if (r.ok) done(sale ? sale.id : (r.j as { id: string }).id); else { setErr(r.error); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  };
  return (
    <div>
      <Err msg={err} />
      <div className="crm-cols">
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <Card title="Customer">
            {customer ? <div className="crm-row" style={{ padding: 0 }}><div className="grow"><b>{personName(customer)}</b>{customer.name && (customer.email || customer.phone) && <div className="acq-sub" style={{ fontSize: 13 }}>{customer.email || customer.phone}</div>}</div><button type="button" className="acq-btn acq-btn-sm" onClick={() => setCustomer(null)}>Change</button></div>
              : <PickCustomer pick={setCustomer} />}
          </Card>
          <Card title="What was sold">
            {lines.map((l, i) => {
              const r = worked[i], own = !l.productId && !l.id;
              return (
                <section key={l.key} className="crm-line" aria-label={l.name || `Line ${i + 1}`}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>{own ? <input className="acq-input" aria-label="Name" placeholder="What is it?" value={l.name} onChange={(e) => change(l.key, { name: e.target.value })} /> : <b style={{ overflowWrap: 'anywhere' }}>{l.name}</b>}</div>
                    <b className="crm-money">{r.ok ? m(r.line.total) : '—'}</b>
                    <button type="button" className="acq-icon-btn" aria-label={`Remove ${l.name || 'this line'}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={17} /></button>
                  </div>
                  <div className="crm-line-fields">
                    <label>Quantity{own ? '' : ` (${l.unitName.toLowerCase()})`}<input className="acq-input" inputMode="decimal" value={l.quantity} onChange={(e) => change(l.key, { quantity: e.target.value })} /></label>
                    {own && <label>Sold by<select className="acq-input" value={l.unitId} onChange={(e) => { const u = cat?.units.find((x) => x.id === e.target.value); if (u) change(l.key, { unitId: u.id, unitName: u.name, decimals: u.decimals }); }}>{cat?.units.filter((u) => u.active || u.id === l.unitId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>}
                    <label>Price each<input className="acq-input" inputMode="decimal" value={l.price} disabled={!free} onChange={(e) => change(l.key, { price: e.target.value })} /></label>
                    <label>Discount<span style={{ display: 'flex', gap: 4 }}><input className="acq-input" inputMode="decimal" placeholder="0" value={l.discount} disabled={!free} onChange={(e) => change(l.key, { discount: e.target.value })} style={{ minWidth: 0 }} /><select className="acq-input" aria-label="Discount kind" value={l.discountType} disabled={!free} onChange={(e) => change(l.key, { discountType: e.target.value })} style={{ width: 66, flex: 'none', paddingLeft: 8, paddingRight: 4 }}><option value="percent">%</option><option value="amount">{cfg.currency}</option></select></span></label>
                    <label>{cfg.taxLabel} %{l.inclusive ? ' (in the price)' : ''}<input className="acq-input" inputMode="decimal" value={l.tax} disabled={!free} onChange={(e) => change(l.key, { tax: e.target.value })} /></label>
                  </div>
                  {!r.ok && (l.price !== '' || !own) && <p role="status" style={{ color: '#b91c1c', fontSize: 13 }}>{r.error}</p>}
                </section>);
            })}
            <div style={{ marginTop: lines.length ? 12 : 0 }}>
              <Picker<Product> label="Add a product or service" placeholder="Add a product or service: type its name or code" url={(q) => `/api/crm-core/products?limit=10&q=${encodeURIComponent(q)}`} rows={(j: { products: Product[] }) => j.products} pick={add}
                show={(p) => <><b>{p.name}</b> <span className="acq-sub">{unitPrice(p.price, cfg.currency)} per {p.unit.name.toLowerCase()}{p.sku ? ` · ${p.sku}` : ''}</span></>}
                extra={free ? (q, clear) => <button type="button" className="crm-pick-add" onClick={() => { clear(); addOwn(q); }}>+ Something not on the list{q ? `: “${q}”` : ''}</button> : undefined} />
            </div>
            {!free && <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 8 }}>Your role sells at the listed prices. A manager can give a discount.</p>}
          </Card>
          <Card title="Notes">
            <div className="crm-form" style={{ maxWidth: 'none' }}>
              <label>For the customer<textarea className="acq-input" rows={2} maxLength={1000} placeholder="Printed on the invoice" value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <label>For your team only<textarea className="acq-input" rows={2} maxLength={5000} placeholder="The customer never sees this" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
            </div>
          </Card>
        </div>
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <Card title="Total">
            <dl className="crm-sum">
              <div><dt>Subtotal</dt><dd className="crm-money">{m(sum.subtotal)}</dd></div>
              {sum.discount > BigInt(0) && <div><dt>Discount</dt><dd className="crm-money">−{m(sum.discount)}</dd></div>}
              {sum.tax > BigInt(0) && <div><dt>{cfg.taxLabel}{sum.taxIncluded === sum.tax ? ' (in the prices)' : ''}</dt><dd className="crm-money">{m(sum.tax)}</dd></div>}
              <div className="total"><dt>Total</dt><dd className="crm-money">{m(sum.total)}</dd></div>
            </dl>
            <div className="crm-form" style={{ marginTop: 16, maxWidth: 'none' }}>
              <label>Date<input className="acq-input" type="date" required max={today()} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></label>
              <label>Salesperson<select className="acq-input" value={who} onChange={(e) => setSeller(e.target.value || null)}><option value="">Nobody</option>{who && !members.some((x) => x.userId === who) && <option value={who}>{who === cfg.me ? 'You' : name(who)}</option>}{members.map((x) => <option key={x.userId} value={x.userId}>{name(x.userId)}</option>)}</select></label>
            </div>
            <div style={{ display: 'grid', gap: 8, marginTop: 16 }}>
              {sale ? <button type="button" className="acq-btn acq-btn-primary" disabled={!!busy || (!ready && sale.status !== 'draft') || worked.some((r) => !r.ok)} onClick={() => void save('')}>{busy === '' ? 'Save changes' : 'Saving…'}</button> : <>
                <button type="button" className="acq-btn acq-btn-primary" disabled={!!busy || !ready} onClick={() => void save('confirmed')}>{busy === 'confirmed' ? 'Saving…' : 'Confirm the sale'}</button>
                {cfg.can.invoice && <button type="button" className="acq-btn" disabled={!!busy || !ready} onClick={() => void save('confirmed', true)}>{busy === 'invoice' ? 'Saving…' : 'Confirm and issue the invoice'}</button>}
                <button type="button" className="acq-btn" disabled={!!busy || worked.some((r) => !r.ok)} onClick={() => void save('draft')}>{busy === 'draft' ? 'Saving…' : 'Save as a draft'}</button>
                <button type="button" className="acq-btn" disabled={!!busy || !ready} onClick={() => void save('pending')}>{busy === 'pending' ? 'Saving…' : 'Save as pending'}</button>
                <p className="acq-faint" style={{ fontSize: 12.5 }}>Confirm it when the customer has agreed. Then you can invoice it and record payments. A pending sale is waiting for the customer’s answer.</p>
              </>}
              <button type="button" className="acq-btn" disabled={!!busy} onClick={cancel}>Cancel</button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
