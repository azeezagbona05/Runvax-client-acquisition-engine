'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, day, useApi, useMembers } from '@/components/crm/api';
import { Err, Pill, Title } from '@/components/crm/parts';
import { Card, EmptyState, Kebab, Skeleton } from '@/components/acq/ui';
import { showMoney, showQty } from '@/lib/crm/sales/money';
import type { Catalogue } from '@/components/crm/sales/ProductForm';
import type { Product } from '@/components/crm/sales/SaleForm';
import { Ask, Buttons, COMMISSION_STATE, count, Dialog, Money, Pager, Picker, query, State, today } from '@/components/crm/sales/ui';

interface Calc { name: string; basis: string; value: string; earnedOn: string; base: string; lines: string[]; total: string; paid: string; refunded: string; due: string; before: string; why: string }
interface Row { id: string; userId: string; saleId: string; saleNumber: string; customerName: string; amount: string; currency: string; status: string; earnedAt: string; paidAt: string | null; paidNote: string | null; calc: Calc }
interface Data { total: number; me: string; mayOwn: boolean; currency: string; canManage: boolean; seesOthers: boolean; sums: Record<string, string>; people: Record<string, string>; commissions: Row[] }
interface Rule { id: string; name: string; basis: string; value: string; earnedOn: string; userId: string | null; productId: string | null; productName: string | null; categoryId: string | null; categoryName: string | null; startsAt: string | null; endsAt: string | null; active: boolean }
const BASIS: Record<string, string> = { fixed: 'A fixed amount for each sale', sale: 'A percentage of the sale', collected: 'A percentage of the money received' };
const LIMIT = 50;

/** How one line was worked out, in words. */
function explain(c: Calc, currency: string): string {
  const m = (v: string) => showMoney(v, currency), rate = showQty(c.value), from = `${m(c.base)} before tax${c.lines?.length ? ` (${c.lines.slice(0, 3).join(', ')}${c.lines.length > 3 ? '…' : ''})` : ''}`;
  const how = c.basis === 'fixed' ? `${m(c.value)} for the sale${c.earnedOn === 'paid' ? ', once it is paid in full' : ''}` : c.basis === 'sale' ? `${rate}% of ${from}${c.earnedOn === 'paid' ? ', once it is paid in full' : ''}` : `${rate}% of ${from}, in proportion to the money received (${m(c.paid)}${/[1-9]/.test(c.refunded) ? ` less ${m(c.refunded)} refunded` : ''} of ${m(c.total)})`;
  return `${c.why}. ${c.name}: ${how}. That comes to ${m(c.due)}${/[1-9]/.test(c.before) ? `, of which ${m(c.before)} was already counted` : ''}.`;
}

export default function CommissionPage() {
  const [status, setStatus] = useState(''), [who, setWho] = useState(''), [offset, setOffset] = useState(0), [picked, setPicked] = useState<string[]>([]), [err, setErr] = useState(''), [said, setSaid] = useState(''), [paying, setPaying] = useState(false), [note, setNote] = useState('');
  const { data, error, reload } = useApi<Data>(`/api/crm-core/commissions?${query({ status, userId: who, limit: LIMIT, offset })}`);
  const { members, name } = useMembers();
  const rows = data?.commissions.filter((r) => picked.includes(r.id)) ?? [], all = (s: string) => rows.length > 0 && rows.every((r) => r.status === s), sum = rows.length;
  const decide = async (action: string) => { const r = await api<{ changed: number }>('/api/crm-core/commissions', { method: 'PATCH', body: { ids: rows.map((x) => x.id), action, note } }); if (!r.ok) { setErr(r.error); return r.error; } setErr(''); setPicked([]); setNote(''); setSaid(`${count(r.j.changed, 'line')} ${action === 'pay' ? 'marked as paid out' : action === 'approve' ? 'approved' : 'moved back to waiting'}.`); reload(); };
  const can = (r: Row) => !!data?.canManage && ['earned', 'approved'].includes(r.status) && (data.mayOwn || r.userId !== data.me);
  return (
    <>
      <Title title="Commission" sub={data?.seesOthers ? 'What each person earned, line by line, and how it was worked out.' : 'What you earned, line by line, and how it was worked out.'} />
      <Err msg={err || error} />{said && <p role="status" className="crm-ok">{said}</p>}
      {!data ? !error && <Skeleton h={220} /> : <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="crm-kpis">{(['earned', 'approved', 'paid'] as const).map((k) => <div key={k} className="crm-kpi-plain"><span>{COMMISSION_STATE[k][0]}</span><b><Money v={data.sums[k]} c={data.currency} /></b></div>)}</div>
        <Card>
          <div className="crm-bar">
            <select className="acq-input" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); setPicked([]); }} style={{ width: 'auto' }}><option value="">Any status</option>{Object.entries(COMMISSION_STATE).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
            {data.seesOthers && <select className="acq-input" aria-label="Person" value={who} onChange={(e) => { setWho(e.target.value); setOffset(0); setPicked([]); }} style={{ width: 'auto' }}><option value="">Everybody</option><option value="me">Me</option>{members.filter((m) => m.userId !== data.me).map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select>}
            {sum > 0 && <div className="crm-actions" role="group" aria-label="Selected lines"><span className="acq-sub" style={{ alignSelf: 'center' }}>{count(sum, 'line')} chosen</span>{all('earned') && <button type="button" className="acq-btn acq-btn-sm acq-btn-primary" onClick={() => void decide('approve')}>Approve</button>}{all('approved') && <><button type="button" className="acq-btn acq-btn-sm acq-btn-primary" onClick={() => setPaying(true)}>Mark as paid out</button><button type="button" className="acq-btn acq-btn-sm" onClick={() => void decide('unapprove')}>Undo approval</button></>}{!all('earned') && !all('approved') && <span className="acq-sub" style={{ alignSelf: 'center' }}>Choose lines with the same status.</span>}</div>}
          </div>
          {data.commissions.length === 0 ? <EmptyState title="No commission here" body={data.canManage ? 'Make a rule below. Commission is then worked out for each sale confirmed from that moment.' : 'It appears here when a sale of yours earns commission.'} /> : <>
            <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr>{data.canManage && <th><input type="checkbox" aria-label="Choose all" checked={data.commissions.filter(can).length > 0 && data.commissions.filter(can).every((r) => picked.includes(r.id))} onChange={(e) => setPicked(e.target.checked ? data.commissions.filter(can).map((r) => r.id) : [])} /></th>}<th>Sale</th>{data.seesOthers && <th>Person</th>}<th>Date</th><th>Status</th><th className="num">Amount</th></tr></thead>
              <tbody>{data.commissions.map((r) => <tr key={r.id}>
                {data.canManage && <td data-check><input type="checkbox" aria-label={`Choose the line for sale ${r.saleNumber}`} disabled={!can(r)} checked={picked.includes(r.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} /></td>}
                <td data-primary><Link href={`/crm/sales/${r.saleId}`} style={{ fontWeight: 600 }}>{r.saleNumber}</Link> <span className="acq-sub">{r.customerName}</span><details style={{ fontSize: 12.5, maxWidth: 460 }} className="acq-sub"><summary style={{ cursor: 'pointer' }}>How it was worked out</summary>{explain(r.calc, r.currency)}{r.paidNote ? ` Paid out: ${r.paidNote}.` : ''}</details></td>
                {data.seesOthers && <td data-label="Person">{data.people[r.userId]}</td>}<td data-label="Date">{day(r.earnedAt)}</td><td data-label="Status"><State of={COMMISSION_STATE} is={r.status} /></td><td data-label="Amount" className="num"><Money v={r.amount} c={r.currency} strong /></td></tr>)}</tbody></table></div>
            <Pager total={data.total} limit={LIMIT} offset={offset} set={(n) => { setOffset(n); setPicked([]); }} /></>}
        </Card>
        {data.seesOthers && <Rules />}
      </div>}
      {paying && <Ask title={`Mark ${count(sum, 'line')} as paid out?`} body={<><p>RUNVAX does not move any money. Do this after you have paid the person.</p><label style={{ display: 'grid', gap: 4, marginTop: 10, fontWeight: 600 }}>Note (optional)<input className="acq-input" maxLength={200} placeholder="For example: June payroll" value={note} onChange={(e) => setNote(e.target.value)} /></label></>} label="Mark as paid out" close={() => setPaying(false)} run={() => decide('pay')} />}
    </>
  );
}

function Rules() {
  const { data, error, reload } = useApi<{ currency: string; canManage: boolean; rules: Rule[] }>('/api/crm-core/commission-rules');
  const { name } = useMembers(), [form, setForm] = useState<Rule | 'new' | null>(null), [err, setErr] = useState('');
  const toggle = async (r: Rule) => { const x = await api('/api/crm-core/commission-rules', { method: 'POST', body: { id: r.id, active: !r.active } }); if (x.ok) { setErr(''); reload(); } else setErr(x.error); };
  const what = (r: Rule) => [`${r.basis === 'fixed' ? showMoney(r.value, data!.currency) : `${showQty(r.value)}%`} ${r.basis === 'fixed' ? 'for each sale' : r.basis === 'sale' ? 'of the sale' : 'of the money received'}`, r.basis === 'collected' ? '' : r.earnedOn === 'paid' ? 'once paid in full' : 'as soon as it is confirmed', r.productName ? `on ${r.productName}` : r.categoryName ? `on ${r.categoryName}` : '', r.userId ? `for ${name(r.userId)}` : 'for everybody', r.startsAt ? `from ${day(r.startsAt)}` : '', r.endsAt ? `until ${day(r.endsAt)}` : ''].filter(Boolean).join(', ');
  return (
    <Card title="Commission rules" right={data?.canManage && <button type="button" className="acq-btn acq-btn-sm" onClick={() => setForm('new')}>Add a rule</button>}>
      <Err msg={err || error} />
      <p className="acq-sub" style={{ marginBottom: 8, fontSize: 13 }}>For each product sold, the most particular rule is used: a person before a product, a product before a category, then the general rule. A sale keeps the rules it was confirmed with.</p>
      {data && (data.rules.length === 0 ? <p className="acq-sub">No rules yet, so nobody earns commission.</p> : <ul className="crm-list">{data.rules.map((r) => <li key={r.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{r.name}</div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{what(r)}</div></div>{!r.active && <Pill tone="acq-pill-gray">Off</Pill>}{data.canManage && <Kebab label={`Options for ${r.name}`} items={[{ label: 'Change', onClick: () => setForm(r) }, { label: r.active ? 'Switch off' : 'Switch on', onClick: () => void toggle(r) }]} />}</li>)}</ul>)}
      {form && data && <RuleForm rule={form === 'new' ? undefined : form} currency={data.currency} close={() => setForm(null)} done={reload} />}
    </Card>
  );
}
const inputDay = (iso: string | null) => (iso ? today(new Date(iso)) : '');
function RuleForm({ rule: r, currency, close, done }: { rule?: Rule; currency: string; close: () => void; done: () => void }) {
  const { data: cat } = useApi<Catalogue>('/api/crm-core/catalogue'), { members, name } = useMembers();
  const [f, setF] = useState({ name: r?.name ?? '', basis: r?.basis ?? 'collected', value: r ? showQty(r.value) : '', earnedOn: r?.earnedOn ?? 'paid', userId: r?.userId ?? '', categoryId: r?.categoryId ?? '', startsAt: inputDay(r?.startsAt ?? null), endsAt: inputDay(r?.endsAt ?? null) });
  const [product, setProduct] = useState<{ id: string; name: string } | null>(r?.productId ? { id: r.productId, name: r.productName ?? '' } : null), [on, setOn] = useState(r?.productId ? 'product' : r?.categoryId ? 'category' : 'all'), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); const at = (v: string) => (v ? new Date(`${v}T00:00:00`).toISOString() : null);
    const x = await api('/api/crm-core/commission-rules', { method: 'POST', body: { id: r?.id, ...f, productId: on === 'product' ? product?.id ?? null : null, categoryId: on === 'category' ? f.categoryId || null : null, userId: f.userId || null, startsAt: at(f.startsAt), endsAt: at(f.endsAt) } });
    setBusy(false); if (x.ok) { done(); close(); } else setErr(x.error);
  };
  return (
    <Dialog title={r ? `Change ${r.name}` : 'Add a commission rule'} close={close} busy={busy} wide>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Err msg={err} />
        <label>Name<input className="acq-input" required maxLength={80} placeholder="For example: Standard 5%" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="crm-two">
          <label>Based on<select className="acq-input" value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}>{Object.entries(BASIS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>{f.basis === 'fixed' ? `Amount (${currency})` : 'Percentage'}<input className="acq-input" inputMode="decimal" required value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></label>
          {f.basis !== 'collected' && <label>Earned<select className="acq-input" value={f.earnedOn} onChange={(e) => setF({ ...f, earnedOn: e.target.value })}><option value="paid">When the sale is paid in full</option><option value="confirmed">As soon as the sale is confirmed</option></select></label>}
          <label>For<select className="acq-input" value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}><option value="">Everybody</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select></label>
          <label>On<select className="acq-input" value={on} onChange={(e) => setOn(e.target.value)}><option value="all">Everything sold</option><option value="category">One category</option><option value="product">One product or service</option></select></label>
          {on === 'category' && <label>Category<select className="acq-input" required value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">Choose…</option>{cat?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
          <label>Starts (optional)<input className="acq-input" type="date" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></label>
          <label>Stops before (optional)<input className="acq-input" type="date" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></label>
        </div>
        {on === 'product' && (product ? <p>On <b>{product.name}</b> <button type="button" className="acq-btn acq-btn-sm" onClick={() => setProduct(null)}>Change</button></p> : <Picker<Product> label="Product or service" placeholder="Type its name" url={(q) => `/api/crm-core/products?limit=8&q=${encodeURIComponent(q)}`} rows={(j: { products: Product[] }) => j.products} show={(p) => p.name} pick={setProduct} />)}
        <p className="acq-faint" style={{ fontSize: 12.5 }}>Percentages are taken after discount and before tax. The rule applies to sales confirmed from now on.</p>
        <Buttons busy={busy} label="Save rule" close={close} disabled={on === 'product' && !product} />
      </form>
    </Dialog>
  );
}
