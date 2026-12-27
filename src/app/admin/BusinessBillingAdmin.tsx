'use client';

import { useCallback, useEffect, useState } from 'react';
import { naira } from '@/lib/business/rules';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Data = Record<string, any>;
const box = 'bg-gray-900 border border-white/10 rounded-xl p-4';
const field = 'bg-gray-950 border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white min-w-0';
const button = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-purple-600 text-white disabled:opacity-40';
const day = (s?: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  if (!rows.length) return <p className="text-sm text-gray-500 py-4">Nothing here yet.</p>;
  return (<div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase text-gray-500">{head.map((h) => <th key={h} className="py-2 pr-4">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map((r, i) => <tr key={i} className="text-gray-300">{r.map((c, j) => <td key={j} className="py-2 pr-4 align-top">{c}</td>)}</tr>)}</tbody></table></div>);
}

const NUMBERS = [['priceMonthlyKobo', 'Monthly ₦', 100], ['priceAnnualKobo', 'Annual ₦', 100], ['annualDiscountPct', 'Annual discount %', 1], ['maxOrganizations', 'Organisations', 1], ['maxTeamSeats', 'Team members', 1], ['maxAgents', 'AI employees', 1], ['maxWebsites', 'Websites', 1]] as const;
const FLAGS = [['isActive', 'Active'], ['isPublic', 'Public (off = invitation only)'], ['isRecommended', 'Recommended'], ['isEnterprise', 'Enterprise']] as const;

function PlanForm({ plan, onSave }: { plan: Data; onSave: (p: Data) => void }) {
  const [p, setP] = useState<Data>(plan);
  const set = (k: string, v: unknown) => setP((x) => ({ ...x, [k]: v }));
  return (
    <form className={`${box} space-y-2`} onSubmit={(e) => { e.preventDefault(); onSave(p); }}>
      <div className="grid grid-cols-2 gap-2">
        <input className={field} placeholder="code" value={p.code ?? ''} disabled={!!plan.id} onChange={(e) => set('code', e.target.value)} required />
        <input className={field} placeholder="Name" value={p.name ?? ''} onChange={(e) => set('name', e.target.value)} required />
      </div>
      <input className={`${field} w-full`} placeholder="Description" value={p.description ?? ''} onChange={(e) => set('description', e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        {NUMBERS.map(([k, label, unit]) => <label key={k} className="text-[11px] text-gray-500">{label}<input className={`${field} w-full`} type="number" value={p[k] == null ? '' : p[k] / unit} onChange={(e) => set(k, e.target.value === '' ? null : Math.round(Number(e.target.value) * unit))} /></label>)}
        <label className="text-[11px] text-gray-500">Feature level<select className={`${field} w-full`} value={p.appPlan ?? 'pro'} onChange={(e) => set('appPlan', e.target.value)}><option value="free">Free</option><option value="pro">Pro</option><option value="agency">Agency</option></select></label>
      </div>
      <input className={`${field} w-full`} placeholder="Paystack plan code, monthly (auto-renewal)" value={p.paystackPlanMonthly ?? ''} onChange={(e) => set('paystackPlanMonthly', e.target.value)} />
      <input className={`${field} w-full`} placeholder="Paystack plan code, annual" value={p.paystackPlanAnnual ?? ''} onChange={(e) => set('paystackPlanAnnual', e.target.value)} />
      <div className="flex flex-wrap gap-3 text-xs text-gray-300">{FLAGS.map(([k, label]) => <label key={k}><input type="checkbox" checked={p[k] ?? (k === 'isActive' || k === 'isPublic')} onChange={(e) => set(k, e.target.checked)} /> {label}</label>)}</div>
      <p className="text-[11px] text-gray-500">Empty limit = not limited. Existing subscribers keep the price and limits they bought.</p>
      <button className={button}>Save plan</button>
    </form>
  );
}

export default function BusinessBillingAdmin() {
  const [d, setD] = useState<Data | null>(null);
  const [acc, setAcc] = useState<Data | null>(null);
  const [view, setView] = useState<'Overview' | 'Accounts' | 'Payments' | 'Plans'>('Overview');
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState({ action: 'note', reason: '', planCode: 'starter', days: '30', price: '' });

  const load = useCallback(async (query = '') => { const r = await fetch(`/api/admin/billing?q=${encodeURIComponent(query)}`); const j = await r.json().catch(() => ({})); if (r.ok) setD(j); else setMsg(j.error ?? 'Could not load billing.'); }, []);
  useEffect(() => { void load(); }, [load]);
  const open = async (id: string) => { const r = await fetch(`/api/admin/billing?accountId=${encodeURIComponent(id)}`); if (r.ok) { setAcc(await r.json()); setView('Accounts'); } };
  const post = async (body: Data) => {
    setMsg('');
    const r = await fetch('/api/admin/billing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? 'Saved.' : j.error ?? 'Could not save.');
    if (r.ok) { void load(q); if (acc) void open(acc.account.id); }
  };
  const replay = async (id: string) => { const r = await fetch(`/api/admin/payments/events/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); const j = await r.json().catch(() => ({})); setMsg(`Replay: ${j.outcome ?? j.error}${j.note ? ` (${j.note})` : ''}`); void load(q); };

  if (!d) return <p className="text-sm text-gray-500 py-6">{msg || 'Loading…'}</p>;
  if (!d.enabled) return <p className="text-sm text-gray-400 py-6">Business billing is switched off. Apply migration 64, then set BUSINESS_BILLING=1.</p>;
  const m = d.metrics;
  return (
    <div className="space-y-4 py-4">
      <div className="flex gap-1 flex-wrap">{(['Overview', 'Accounts', 'Payments', 'Plans'] as const).map((v) => <button key={v} onClick={() => { setView(v); setAcc(null); }} className={`px-3 py-1.5 rounded-lg text-xs font-bold ${view === v ? 'bg-purple-600 text-white' : 'text-gray-400'}`}>{v}</button>)}</div>
      {msg && <p role="status" className="text-sm text-purple-300">{msg}</p>}

      {view === 'Overview' && (<>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[['Business accounts', m.totalAccounts], ['Active', m.counts.active], ['Past due', m.counts.past_due], ['In grace', m.counts.grace], ['Restricted', m.counts.restricted], ['Cancelled', m.counts.cancelled], ['Expired', m.counts.expired], ['New (30 days)', m.newSubscriptions30d], ['MRR', naira(m.mrrKobo)], ['ARR', naira(m.arrKobo)], ['Failed payments', m.failedPayments], ['Payment success', m.successRate == null ? '—' : `${Math.round(m.successRate * 100)}%`]].map(([k, v]) => <div key={String(k)} className={box}><p className="text-lg font-black text-white">{String(v)}</p><p className="text-[11px] uppercase text-gray-500">{k}</p></div>)}
        </div>
        <p className="text-[11px] text-gray-500">MRR: monthly price of renewing subscribers (annual ÷ 12), excluding admin grants and cancelled plans. ARR = MRR × 12. Trials are not part of business plans.</p>
        <div className={box}><Table head={['Plan', 'Revenue collected', 'Payments']} rows={m.revenueByPlan.map((r: Data) => [r.plan, naira(r.kobo), r.payments])} /></div>
        <div className={box}><Table head={['Plan', 'Organisations']} rows={Object.entries(m.orgsByPlan).map(([k, v]) => [k, v as number])} /></div>
      </>)}

      {view === 'Accounts' && !acc && (<div className={box}>
        <form className="flex gap-2 mb-3 flex-wrap" onSubmit={(e) => { e.preventDefault(); void load(q); }}><input className={field} placeholder="Search by account name" value={q} onChange={(e) => setQ(e.target.value)} /><button className={button}>Search</button><button type="button" className={button} onClick={() => post({ action: 'backfill' })}>Create accounts for existing owners</button></form>
        <Table head={['Account', 'Owner', 'Plan', 'Status', 'Paid until', 'Created']} rows={d.accounts.map((a: Data) => [<button key="n" className="text-purple-400" onClick={() => open(a.id)}>{a.name}</button>, a.owner ?? '—', a.plan ?? '—', a.status, day(a.periodEnd), day(a.createdAt)])} />
      </div>)}

      {view === 'Accounts' && acc && (<div className="space-y-3">
        <button className="text-sm text-purple-400" onClick={() => setAcc(null)}>← All accounts</button>
        <h2 className="text-xl font-black text-white">{acc.account.name}</h2>
        <div className={`${box} text-sm text-gray-300`}>
          {acc.subscription ? <>{acc.subscription.planName} · {acc.subscription.status} · {acc.subscription.priceKobo ? `${naira(acc.subscription.priceKobo)} / ${acc.subscription.interval}` : 'admin grant'} · paid until {day(acc.subscription.periodEnd)}</> : 'No subscription.'}
          <p className="text-gray-500 mt-1">Organisations {acc.usage.organizations}{acc.subscription ? ` of ${acc.subscription.limits.organizations}` : ''} · team {acc.usage.teamSeats} · AI employees {acc.usage.agents}</p>
          <p className="text-gray-500">{acc.members.map((x: Data) => `${x.email} (${x.role})`).join(', ')}</p>
        </div>
        <form className={`${box} flex gap-2 flex-wrap items-center`} onSubmit={(e) => { e.preventDefault(); if (window.confirm(`Apply "${form.action}" to ${acc.account.name}?`)) void post({ accountId: acc.account.id, action: form.action, reason: form.reason, planCode: form.planCode, days: Number(form.days), priceKobo: Math.round(Number(form.price) * 100) }); }}>
          <select className={field} value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })}>{[['note', 'Add internal note'], ['assign_plan', 'Grant a plan (no payment)'], ['extend', 'Extend'], ['discount', 'Set renewal price'], ['suspend', 'Suspend'], ['reactivate', 'Reactivate'], ['cancel', 'Cancel at period end']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          {form.action === 'assign_plan' && <select className={field} value={form.planCode} onChange={(e) => setForm({ ...form, planCode: e.target.value })}>{d.plans.map((p: Data) => <option key={p.code} value={p.code}>{p.name}</option>)}</select>}
          {(form.action === 'assign_plan' || form.action === 'extend') && <input className={`${field} w-24`} type="number" min={0} max={366} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} aria-label="Days" />}
          {form.action === 'discount' && <input className={field} type="number" min={1} placeholder="New price ₦" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />}
          <input className={`${field} flex-1`} placeholder="Reason (recorded)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} required minLength={5} />
          <button className={button}>Apply</button>
        </form>
        <div className={box}><Table head={['Organisation', 'Status', 'Members', 'Created']} rows={acc.organizations.map((o: Data) => [o.name, o.planRestricted ? 'read-only' : o.status, o._count.memberships, day(o.createdAt)])} /></div>
        <div className={box}><Table head={['Invoice', 'Plan', 'Amount', 'Status', 'Reference', 'Date']} rows={acc.invoices.map((i: Data) => [i.number, i.planName, naira(i.amountKobo), i.status, i.reference, day(i.paidAt ?? i.createdAt)])} /></div>
        <div className={box}><Table head={['When', 'Event', 'By', 'Reason']} rows={acc.events.map((e: Data) => [day(e.createdAt), e.action, e.actorType, e.reason ?? ''])} /></div>
      </div>)}

      {view === 'Payments' && (<div className={box}><Table head={['Date', 'Account', 'Plan', 'Amount', 'Status', 'Reference', 'Provider event']} rows={d.payments.map((p: Data) => [day(p.date), <button key="a" className="text-purple-400" onClick={() => open(p.accountId)}>{p.account}</button>, `${p.plan} (${p.interval})`, `${naira(p.amountKobo)} ${p.currency}`, p.status, p.reference, p.event ? <span key="e">{p.event.status} · {p.event.attempts} tries{p.event.note ? ` · ${p.event.note}` : ''} {['failed', 'dead', 'ignored'].includes(p.event.status) && <button className="text-purple-400" onClick={() => replay(p.event.id)}>Retry</button>}</span> : 'none received'])} /></div>)}

      {view === 'Plans' && (<div className="grid gap-3 md:grid-cols-2">{d.plans.map((p: Data) => <PlanForm key={p.id} plan={p} onSave={(plan) => post({ action: 'save_plan', plan })} />)}<PlanForm key={`new-${d.plans.length}`} plan={{}} onSave={(plan) => post({ action: 'save_plan', plan })} /></div>)}
    </div>
  );
}
