'use client';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err, Pill, Title } from '@/components/crm/parts';
import { FilterBar } from '@/components/crm/Responsive';
import { Card, EmptyState, Kebab, Skeleton } from '@/components/acq/ui';
import { unitPrice } from '@/lib/crm/sales/unitPrice';
import ProductForm, { Thumb, type Catalogue } from '@/components/crm/sales/ProductForm';
import type { Product } from '@/components/crm/sales/SaleForm';
import { Ask, count, Pager, query } from '@/components/crm/sales/ui';

interface Data { total: number; inactive: number; products: Product[]; currency: string; taxLabel: string; defaultTaxRate: string | null; canManage: boolean; canSeeCost: boolean }
const LIMIT = 50;
export default function ProductsPage() {
  const [view, setView] = useState<'list' | 'setup'>('list');
  const [q, setQ] = useState(''), [kind, setKind] = useState(''), [category, setCategory] = useState(''), [status, setStatus] = useState(''), [offset, setOffset] = useState(0);
  const { data, error, reload } = useApi<Data>(`/api/crm-core/products?${query({ q, kind, category, status, limit: LIMIT, offset })}`);
  const { data: cat, error: catErr, reload: again } = useApi<Catalogue>('/api/crm-core/catalogue');
  const [form, setForm] = useState<Product | 'new' | null>(null), [err, setErr] = useState('');
  const on = (f: (v: string) => void) => (e: { target: { value: string } }) => { f(e.target.value); setOffset(0); }, filtered = !!(q || kind || category || status);
  const toggle = async (p: Product) => { const r = await api(`/api/crm-core/products/${p.id}`, { method: 'PATCH', body: { active: !p.active } }); if (r.ok) { setErr(''); reload(); } else setErr(r.error); };
  return (
    <>
      <Title title="Products & services" sub={data ? `${count(data.total, 'item')}${data.inactive && !status ? `, and ${data.inactive} switched off` : ''}` : 'Loading…'} right={data?.canManage && <button type="button" className="acq-btn acq-btn-primary" onClick={() => setForm('new')}>Add a product or service</button>} />
      <Err msg={err || error || catErr} />
      <div className="crm-views" role="group" aria-label="Show">{([['list', 'Products & services'], ['setup', 'Units and categories']] as const).map(([k, l]) => <button key={k} type="button" className="app-subtab" aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>)}</div>
      {view === 'setup' ? cat && <Setup cat={cat} done={() => { again(); reload(); }} /> : <>
        <FilterBar active={[kind, category, status].filter(Boolean).length} search={<input className="acq-input" type="search" aria-label="Search products and services" placeholder="Name, code or description" value={q} onChange={on(setQ)} style={{ flex: 1, minWidth: 200 }} />}>
          <select className="acq-input" aria-label="Kind" value={kind} onChange={on(setKind)} style={{ width: 'auto' }}><option value="">Products and services</option><option value="product">Products</option><option value="service">Services</option></select>
          <select className="acq-input" aria-label="Category" value={category} onChange={on(setCategory)} style={{ width: 'auto' }}><option value="">Every category</option><option value="none">No category</option>{cat?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select className="acq-input" aria-label="Status" value={status} onChange={on(setStatus)} style={{ width: 'auto' }}><option value="">Can be sold</option><option value="inactive">Switched off</option><option value="all">All</option></select>
        </FilterBar>
        <Card>{!data ? !error && <Skeleton h={200} /> : data.products.length === 0 ? <EmptyState title={filtered ? 'Nothing matches' : 'Nothing to sell yet'} body={filtered ? 'Try another search or fewer filters.' : 'Add what you sell, with a price and a unit: a piece, an hour, a plot, a plate.'} action={!filtered && data.canManage && <button type="button" className="acq-btn acq-btn-primary" onClick={() => setForm('new')}>Add the first one</button>} /> : <>
          <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr><th>Name</th><th>Category</th><th>Kind</th><th className="num">Price</th>{data.canSeeCost && <th className="num">Cost</th>}<th /></tr></thead>
            <tbody>{data.products.map((p) => <tr key={p.id}>
              <td data-primary><div style={{ display: 'flex', gap: 12, alignItems: 'center' }}><Thumb id={p.imageFileId} name={p.name} /><div style={{ minWidth: 0 }}><b style={{ overflowWrap: 'anywhere' }}>{p.name}</b>{!p.active && <> <Pill tone="acq-pill-gray">Switched off</Pill></>}{p.sku && <div className="acq-sub" style={{ fontSize: 12.5 }}>{p.sku}</div>}</div></div></td>
              <td data-label="Category">{p.category?.name ?? '—'}</td><td data-label="Kind">{p.kind === 'service' ? 'Service' : 'Product'}</td>
              <td data-label="Price" className="num"><span className="crm-money"><b>{unitPrice(p.price, data.currency)}</b></span><div className="acq-sub" style={{ fontSize: 12.5 }}>per {p.unit.name.toLowerCase()}</div></td>
              {data.canSeeCost && <td data-label="Cost" className="num">{p.cost ? <span className="crm-money">{unitPrice(p.cost, data.currency)}</span> : '—'}</td>}
              <td data-actions>{data.canManage && <div className="crm-actions" style={{ justifyContent: 'flex-end' }}><button type="button" className="acq-btn acq-btn-sm" onClick={() => setForm(p)}>Change</button><Kebab label={`Options for ${p.name}`} items={[{ label: 'See its sales', href: `/crm/sales?product=${p.id}` }, { label: p.active ? 'Switch off' : 'Switch on', onClick: () => void toggle(p) }]} /></div>}</td></tr>)}</tbody></table></div>
          <Pager total={data.total} limit={LIMIT} offset={offset} set={setOffset} /></>}</Card></>}
      {form && data && <ProductForm product={form === 'new' ? undefined : form} currency={data.currency} taxLabel={data.taxLabel} defaultTaxRate={data.defaultTaxRate} seesCost={data.canSeeCost} close={() => setForm(null)} done={() => { reload(); again(); }} />}
    </>
  );
}

const DECIMALS = ['Whole numbers only', 'Up to 1 decimal place', 'Up to 2 decimal places', 'Up to 3 decimal places', 'Up to 4 decimal places'];
function Setup({ cat, done }: { cat: Catalogue; done: () => void }) {
  const [unit, setUnit] = useState({ name: '', decimals: '0' }), [name, setName] = useState(''), [err, setErr] = useState(''), [gone, setGone] = useState<Catalogue['categories'][number] | null>(null);
  const send = async (body: object, method = 'POST') => { const r = await api('/api/crm-core/catalogue', { method, body }); if (!r.ok) { setErr(r.error); return r.error; } setErr(''); done(); };
  return (
    <><Err msg={err} /><div className="crm-cols" style={{ gridTemplateColumns: undefined }}>
      <Card title="Units">
        <p className="acq-sub" style={{ marginBottom: 10 }}>What you sell by. A unit that is switched off is not offered for new products; sales keep the unit they were made in.</p>
        {cat.canManage && <form className="crm-bar crm-plain" onSubmit={async (e) => { e.preventDefault(); if (!(await send({ what: 'unit', name: unit.name, decimals: Number(unit.decimals) }))) setUnit({ name: '', decimals: '0' }); }}>
          <input className="acq-input" aria-label="New unit" placeholder="New unit, e.g. Tray" maxLength={40} required value={unit.name} onChange={(e) => setUnit({ ...unit, name: e.target.value })} style={{ flex: 1, minWidth: 140 }} /><select className="acq-input" aria-label="How finely it can be split" value={unit.decimals} onChange={(e) => setUnit({ ...unit, decimals: e.target.value })} style={{ width: 'auto' }}>{DECIMALS.map((l, i) => <option key={l} value={i}>{l}</option>)}</select><button type="submit" className="acq-btn">Add</button></form>}
        <ul className="crm-list">{cat.units.map((u) => <li key={u.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{u.name}{!u.active && <span className="acq-faint" style={{ fontWeight: 400 }}> (off)</span>}</div><div className="acq-sub" style={{ fontSize: 12.5 }}>{DECIMALS[u.decimals]}</div></div>{cat.canManage && <button type="button" className="acq-btn acq-btn-sm" aria-label={`Switch ${u.name} ${u.active ? 'off' : 'on'}`} onClick={() => void send({ what: 'unit', id: u.id, active: !u.active })}>{u.active ? 'Switch off' : 'Switch on'}</button>}</li>)}</ul>
      </Card>
      <Card title="Categories">
        {cat.canManage && <form className="crm-bar" onSubmit={async (e) => { e.preventDefault(); if (!(await send({ what: 'category', name }))) setName(''); }}><input className="acq-input" aria-label="New category" placeholder="New category" maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 140 }} /><button type="submit" className="acq-btn">Add</button></form>}
        {cat.categories.length === 0 ? <p className="acq-sub">No categories yet. They group your products in lists and reports.</p> : <ul className="crm-list">{cat.categories.map((c) => <li key={c.id} className="crm-row"><div className="grow">{cat.canManage ? <input key={c.name} className="acq-input" aria-label={`Name of ${c.name}`} defaultValue={c.name} maxLength={80} onBlur={(e) => { if (e.target.value.trim() && e.target.value !== c.name) void send({ what: 'category', id: c.id, name: e.target.value }); }} /> : c.name}</div><span className="acq-sub" style={{ fontSize: 13 }}>{count(c._count.products, 'item')}</span>{cat.canManage && <button type="button" className="acq-btn acq-btn-sm" onClick={() => setGone(c)}>Remove</button>}</li>)}</ul>}
      </Card></div>
      {gone && <Ask title={`Remove the category ${gone.name}?`} body="Its products stay, without a category. Past sales keep the category they had." label="Remove" danger close={() => setGone(null)} run={() => send({ id: gone.id }, 'DELETE')} />}
    </>
  );
}
