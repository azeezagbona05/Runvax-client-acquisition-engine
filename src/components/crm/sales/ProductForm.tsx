'use client';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err } from '@/components/crm/parts';
import { Package } from 'lucide-react';
import { showQty } from '@/lib/crm/sales/money';
import { Buttons, Dialog, upload } from './ui';
import type { Product } from './SaleForm';

export interface Catalogue { units: { id: string; name: string; decimals: number; active: boolean; standard: boolean }[]; categories: { id: string; name: string; _count: { products: number } }[]; canManage: boolean }
export const Thumb = ({ id, name }: { id: string | null; name: string }) => (id
  // eslint-disable-next-line @next/next/no-img-element
  ? <img className="crm-thumb" src={`/api/crm-core/files/${id}`} alt={name} loading="lazy" /> : <span className="crm-thumb" aria-hidden><Package size={18} /></span>);

export default function ProductForm({ product: p, currency, taxLabel, defaultTaxRate, seesCost, close, done }: { product?: Product; currency: string; taxLabel: string; defaultTaxRate: string | null; seesCost: boolean; close: () => void; done: () => void }) {
  const { data: cat, reload } = useApi<Catalogue>('/api/crm-core/catalogue');
  const [f, setF] = useState({ kind: p?.kind ?? 'product', name: p?.name ?? '', sku: p?.sku ?? '', description: p?.description ?? '', categoryId: p?.category?.id ?? '', unitId: p?.unit.id ?? '', price: p ? showQty(p.price) : '', cost: p?.cost ? showQty(p.cost) : '', taxRate: p?.taxRate ? showQty(p.taxRate) : '', taxInclusive: p?.taxInclusive ?? false, active: p?.active ?? true, inPortal: p?.inPortal ?? true });
  const [image, setImage] = useState<string | null>(p?.imageFileId ?? null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [making, setMaking] = useState<string | null>(null);
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const usual = cat?.units.find((u) => u.name === (f.kind === 'service' ? 'Session' : 'Piece'))?.id ?? '';
  const save = async () => {
    setBusy(true); setErr('');
    const { cost, ...rest } = f, b = { ...rest, unitId: f.unitId || usual || undefined, imageFileId: image, ...(seesCost ? { cost } : {}) };
    const r = await api(p ? `/api/crm-core/products/${p.id}` : '/api/crm-core/products', { method: p ? 'PATCH' : 'POST', body: b }); setBusy(false);
    if (r.ok) { done(); close(); } else setErr(r.error);
  };
  const picture = async (file?: File) => { if (!file) return; setBusy(true); const r = await upload(file, { kind: 'product' }); setBusy(false); if (r.ok) { setImage(r.j.id); setErr(''); } else setErr(r.error); };
  const category = async () => { const r = await api<{ id: string }>('/api/crm-core/catalogue', { method: 'POST', body: { what: 'category', name: making } }); if (r.ok) { setMaking(null); setF({ ...f, categoryId: r.j.id }); setErr(''); reload(); } else setErr(r.error); };
  return (
    <Dialog title={p ? `Change ${p.name}` : 'Add a product or service'} close={close} busy={busy} wide>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Err msg={err} />
        <div className="crm-two">
          <label>Product or service<select className="acq-input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, ...(p ? {} : { unitId: '' }) })}><option value="product">Product</option><option value="service">Service</option></select></label>
          <label>Name<input className="acq-input" required maxLength={200} value={f.name} onChange={on('name')} /></label>
          <label>Price ({currency})<input className="acq-input" inputMode="decimal" required value={f.price} onChange={on('price')} /></label>
          <label>Sold by<select className="acq-input" value={f.unitId || usual} onChange={on('unitId')}>{cat?.units.filter((u) => u.active || u.id === f.unitId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
          <label>Code or SKU (optional)<input className="acq-input" maxLength={64} value={f.sku} onChange={on('sku')} /></label>
          <label>Category (optional){making === null ? <select className="acq-input" value={f.categoryId} onChange={(e) => (e.target.value === '+' ? setMaking('') : on('categoryId')(e))}><option value="">None</option>{cat?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="+">+ New category…</option></select>
            : <span style={{ display: 'flex', gap: 6 }}><input className="acq-input" aria-label="New category" autoFocus maxLength={80} value={making} onChange={(e) => setMaking(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (making.trim()) void category(); } }} /><button type="button" className="acq-btn acq-btn-sm" disabled={!making.trim()} onClick={() => void category()}>Add</button><button type="button" className="acq-btn acq-btn-sm" onClick={() => setMaking(null)}>Cancel</button></span>}</label>
          <label>{taxLabel} % (optional)<input className="acq-input" inputMode="decimal" placeholder={defaultTaxRate ? `Your usual ${showQty(defaultTaxRate)}` : 'None'} value={f.taxRate} onChange={on('taxRate')} /></label>
          {seesCost && <label>Cost to you (optional)<input className="acq-input" inputMode="decimal" placeholder="Only people allowed to see costs" value={f.cost} onChange={on('cost')} /></label>}
        </div>
        <label><input type="checkbox" checked={f.taxInclusive} onChange={(e) => setF({ ...f, taxInclusive: e.target.checked })} /> The price already includes {taxLabel.toLowerCase() === 'tax' ? 'tax' : taxLabel}</label>
        <label>Description (optional)<textarea className="acq-input" rows={3} maxLength={4000} value={f.description} onChange={on('description')} /></label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Thumb id={image} name={f.name} /><label style={{ flex: 1, minWidth: 200 }}>Picture (optional)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => void picture(e.target.files?.[0])} /></label>{image && <button type="button" className="acq-btn acq-btn-sm" onClick={() => setImage(null)}>Remove picture</button>}</div>
        {p && <label><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Can be sold</label>}
        <label><input type="checkbox" checked={f.inPortal} onChange={(e) => setF({ ...f, inPortal: e.target.checked })} /> Show it to customers in the portal, when your catalogue is shown there</label>
        {p && <p className="acq-faint" style={{ fontSize: 12.5 }}>A new price applies to new sales. Sales already recorded keep the price they were made at.</p>}
        <Buttons busy={busy} label={p ? 'Save' : 'Add'} close={close} />
      </form>
    </Dialog>
  );
}
