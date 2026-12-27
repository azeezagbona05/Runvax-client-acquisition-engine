'use client';

import { useCallback, useEffect, useState } from 'react';
import { naira, type Limits } from '@/lib/business/rules';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Data = Record<string, any>;
const card = { border: '1px solid #e5e7eb', borderRadius: 12, padding: 16, background: '#fff', color: '#111827' } as const;
const btn = { border: '1px solid #d1d5db', background: '#fff', color: '#111827', borderRadius: 8, padding: '7px 13px', fontSize: 13, cursor: 'pointer' } as const;
const primary = { ...btn, background: '#7c3aed', borderColor: '#7c3aed', color: '#fff', fontWeight: 600 } as const;
const input = { border: '1px solid #d1d5db', borderRadius: 8, padding: '7px 10px', fontSize: 13, background: '#fff', color: '#111827', minWidth: 0 } as const;
const muted = { fontSize: 13, color: '#6b7280', margin: 0 } as const;
const row = { display: 'flex', gap: 8, flexWrap: 'wrap' as const, alignItems: 'center' };
const day = (s?: string | null) => (s ? new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '—');
const STATUS: Record<string, string> = { pending: 'No plan yet', active: 'Active', past_due: 'Payment failed', grace: 'Grace period', restricted: 'Restricted', cancelled: 'Cancelled', expired: 'Expired' };
const TABS = ['Overview', 'Organisations', 'Plans', 'Invoices', 'Payment method', 'Subscription'] as const;

export default function BusinessBillingPanel() {
  const [d, setD] = useState<Data | null>(null);
  const [accountId, setAccountId] = useState('');
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [interval, setIntervalChoice] = useState<'month' | 'year'>('month');
  const [usd, setUsd] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [down, setDown] = useState<{ plan: string; max: number; keep: string[] } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/billing/business${accountId ? `?accountId=${encodeURIComponent(accountId)}` : ''}`, { cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setMsg(j.error ?? 'Billing could not be loaded.'); return; }
    setD(j);
  }, [accountId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('payment');
    if (p === 'success') setMsg('Payment received. Your plan is active.');
    if (p === 'review') setMsg('We could not confirm that payment yet. Nothing changes until it is verified.');
  }, []);

  async function act(body: Data, ok?: string) {
    setBusy(true); setMsg('');
    const r = await fetch('/api/billing/business', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId: d?.account.id, ...body }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setMsg(j.error ?? 'That did not work.'); if (j.code === 'ORG_LIMIT' || j.code === 'NO_SUBSCRIPTION') setTab('Plans'); return false; }
    if (j.url) { window.location.href = j.url; return true; }
    setMsg(ok ?? 'Saved.'); void load(); return true;
  }

  if (!d) return <p style={muted}>{msg || 'Loading your plan…'}</p>;
  const sub = d.subscription;
  const owner = d.account.role === 'owner';
  const showUsd = (usd ?? d.display.currency === 'USD') && d.display.ngnPerUsd;
  const price = (kobo: number) => (showUsd ? `≈ $${(kobo / 100 / d.display.ngnPerUsd).toFixed(2)}` : naira(kobo));
  const limit: number | null = sub && !['restricted', 'expired', 'pending'].includes(d.status) ? (sub.limits as Limits).organizations : null;
  const used: number = d.organizations.filter((o: Data) => o.status !== 'closed').length;
  const choose = (p: Data) => {
    const current = sub && sub.priceKobo > 0 ? (sub.interval === 'year' ? sub.priceKobo / 12 : sub.priceKobo) : 0;
    const next = interval === 'year' ? p.annualKobo / 12 : p.monthlyKobo;
    const smaller = sub && next < current && !['expired', 'restricted', 'pending'].includes(d.status) && sub.pendingPlanCode !== p.code;
    if (!smaller) return void act({ action: 'checkout', plan: p.code, interval, showedUsd: !!showUsd });
    if (used > p.limits.organizations) { setDown({ plan: p.code, max: p.limits.organizations, keep: d.organizations.filter((o: Data) => o.personal).map((o: Data) => o.id) }); return; }
    void act({ action: 'downgrade', plan: p.code }, `Downgrade scheduled for ${day(sub.periodEnd)}.`);
  };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ ...row, justifyContent: 'space-between' }}>
        <div><h2 style={{ margin: 0, fontSize: 20 }}>{d.account.name}</h2><p style={muted}>Business account</p></div>
        {d.accounts.length > 1 && <select style={input} value={d.account.id} onChange={(e) => { setD(null); setAccountId(e.target.value); }}>{d.accounts.map((a: Data) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      </div>
      {msg && <p role="status" style={{ ...card, background: '#f5f3ff', borderColor: '#ddd6fe', margin: 0, fontSize: 14 }}>{msg}</p>}
      {(d.status === 'grace' || d.status === 'past_due') && <p style={{ ...card, background: '#fffbeb', borderColor: '#fde68a', margin: 0, fontSize: 14 }}>Your last renewal did not go through. Pay by {day(sub.graceEndsAt ?? new Date(new Date(sub.periodEnd).getTime() + 7 * 86_400_000).toISOString())} to keep your paid features.</p>}
      {d.status === 'restricted' && <p style={{ ...card, background: '#fef2f2', borderColor: '#fecaca', margin: 0, fontSize: 14 }}>Your plan is paused. Extra organisations are read-only until you renew. Nothing has been deleted.</p>}
      {limit !== null && used > limit && <p style={{ ...card, background: '#fffbeb', borderColor: '#fde68a', margin: 0, fontSize: 14 }}>You have {used} organisations and your plan includes {limit}. You cannot add more until you upgrade or close some.</p>}

      <div role="tablist" style={row}>{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} style={tab === t ? primary : btn} onClick={() => setTab(t)}>{t}</button>)}</div>

      {tab === 'Overview' && (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
          {[
            ['Plan', sub ? sub.planName : 'None', sub ? (sub.priceKobo ? `${price(sub.priceKobo)} per ${sub.interval}` : 'Provided by RUNVAX') : 'Choose a plan to add organisations'],
            ['Status', STATUS[d.status], sub?.pendingPlan ? `Changing to ${sub.pendingPlan}` : ''],
            [sub?.cancelAtPeriodEnd ? 'Access ends' : sub?.autoRenews ? 'Renews' : 'Paid until', day(sub?.periodEnd), sub?.autoRenews ? `Next payment ${naira(sub.priceKobo)}` : ''],
            ['Organisations', limit === null ? String(used) : `${used} of ${limit}`, limit === null ? '' : `${Math.max(0, limit - used)} remaining`],
          ].map(([k, v, n]) => <div key={k} style={card}><p style={muted}>{k}</p><p style={{ margin: '4px 0', fontSize: 20, fontWeight: 700 }}>{v}</p><p style={muted}>{n}</p></div>)}
        </div>
      )}

      {tab === 'Organisations' && (
        <div style={{ display: 'grid', gap: 10 }}>
          <p style={muted}>{limit === null ? `${used} organisation${used === 1 ? '' : 's'}.` : `${used} of ${limit} organisations used.`} Each one keeps its own team and data.</p>
          {owner && (limit !== null && used < limit
            ? <form style={row} onSubmit={async (e) => { e.preventDefault(); if (await act({ action: 'create_org', name }, 'Organisation created.')) setName(''); }}><input style={input} placeholder="New organisation name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /><button style={primary} disabled={busy}>Create organisation</button></form>
            : <div style={{ ...card, ...row, justifyContent: 'space-between' }}><p style={muted}>{limit === null ? 'An active plan is needed to add an organisation.' : `Your plan's allowance of ${limit} is used up.`}</p><button style={primary} onClick={() => setTab('Plans')}>See plans</button></div>)}
          {d.organizations.map((o: Data) => (
            <div key={o.id} style={card}>
              <div style={{ ...row, justifyContent: 'space-between' }}>
                <div style={row}>
                  {o.logoUrl && /* eslint-disable-line @next/next/no-img-element */ <img src={o.logoUrl} alt="" width={32} height={32} style={{ borderRadius: 8, objectFit: 'cover' }} />}
                  <div><strong>{o.name}</strong><p style={muted}>{o.personal ? 'Personal workspace · ' : ''}{o.status === 'closed' ? 'Closed' : o.restricted ? 'Read-only' : o.status === 'active' ? 'Active' : 'Suspended'} · created {day(o.createdAt)} · {o.members.length} member{o.members.length === 1 ? '' : 's'}</p></div>
                </div>
                <div style={row}>
                  {o.canOpen && <button style={btn} onClick={async () => { const r = await fetch('/api/orgs/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orgId: o.id }) }); if (r.ok) window.location.href = '/'; else setMsg('You are not a member of that organisation.'); }}>Open</button>}
                  {owner && <button style={btn} onClick={() => { const n = window.prompt('Organisation name', o.name); if (n) void act({ action: 'update_org', orgId: o.id, name: n }); }}>Rename</button>}
                  {owner && <button style={btn} onClick={() => { const u = window.prompt('Logo image address (https://…). Leave empty to remove.', o.logoUrl ?? ''); if (u !== null) void act({ action: 'update_org', orgId: o.id, logoUrl: u }); }}>Logo</button>}
                  {owner && !o.personal && (o.status === 'closed'
                    ? <button style={btn} onClick={() => act({ action: 'update_org', orgId: o.id, status: 'active' }, 'Organisation reopened.')}>Reopen</button>
                    : <button style={btn} onClick={() => { if (window.confirm(`Close "${o.name}"? Members lose access. Its data is kept and you can reopen it.`)) void act({ action: 'update_org', orgId: o.id, status: 'closed' }, 'Organisation closed.'); }}>Close</button>)}
                </div>
              </div>
              <details style={{ marginTop: 8 }}><summary style={{ ...muted, cursor: 'pointer' }}>Members</summary>{o.members.map((m: Data, i: number) => <p key={i} style={muted}>{m.name ?? m.email} · {m.role}</p>)}</details>
            </div>
          ))}
        </div>
      )}

      {tab === 'Plans' && (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={row}>
            <button style={interval === 'month' ? primary : btn} onClick={() => setIntervalChoice('month')}>Monthly</button>
            {d.plans.some((p: Data) => p.annualKobo) && <button style={interval === 'year' ? primary : btn} onClick={() => setIntervalChoice('year')}>Annual</button>}
            {d.display.ngnPerUsd && <button style={btn} onClick={() => setUsd(!showUsd)}>{showUsd ? 'Show naira (₦)' : 'Show US dollars ($)'}</button>}
          </div>
          {showUsd && <p style={muted}>Dollar figures are estimates at ₦{Math.round(d.display.ngnPerUsd).toLocaleString()} per $1 ({day(d.display.asOf)}). You are always charged the naira amount shown on each plan. <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Rates by ExchangeRate-API</a></p>}
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
            {d.plans.map((p: Data) => {
              const kobo = interval === 'year' ? p.annualKobo : p.monthlyKobo;
              const current = sub?.planCode === p.code && sub.interval === interval;
              return (
                <div key={p.code} style={{ ...card, borderColor: p.recommended ? '#7c3aed' : '#e5e7eb', display: 'grid', gap: 8, alignContent: 'start' }}>
                  <strong>{p.name}{p.recommended ? ' · Recommended' : ''}</strong>
                  <p style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>{p.enterprise ? 'Custom' : kobo ? price(kobo) : '—'}{kobo && !p.enterprise ? <span style={muted}> / {interval}</span> : null}</p>
                  {showUsd && kobo && !p.enterprise ? <p style={muted}>Charged as {naira(kobo)}</p> : null}
                  <p style={muted}>{p.description}</p>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                    {!p.enterprise && <li>{p.limits.organizations} organisation{p.limits.organizations === 1 ? '' : 's'}</li>}
                    {p.limits.teamSeats != null && <li>{p.limits.teamSeats} team members</li>}
                    {p.limits.agents != null && <li>{p.limits.agents} AI employees</li>}
                    {p.limits.websites != null && <li>{p.limits.websites} website connections</li>}
                  </ul>
                  {p.enterprise ? <a href="/client-acquisition/help" style={{ ...btn, textAlign: 'center', textDecoration: 'none' }}>Contact us</a>
                    : <button style={primary} disabled={busy || !kobo} onClick={() => choose(p)}>{current ? 'Renew now' : sub ? 'Switch to this plan' : 'Subscribe'}</button>}
                </div>
              );
            })}
          </div>
          <p style={muted}>Upgrades start at once, and unused time on your old plan is added to the new one. Downgrades take effect at the end of the period you have paid for.</p>
          {down && (
            <div style={{ ...card, borderColor: '#f59e0b' }}>
              <p style={{ margin: '0 0 8px', fontSize: 14 }}>Choose the {down.max} organisation{down.max === 1 ? '' : 's'} to keep active. The others become read-only; nothing is deleted.</p>
              {d.organizations.filter((o: Data) => o.status !== 'closed').map((o: Data) => (
                <label key={o.id} style={{ display: 'block', fontSize: 14 }}><input type="checkbox" disabled={o.personal} checked={down.keep.includes(o.id)} onChange={(e) => setDown({ ...down, keep: e.target.checked ? [...down.keep, o.id] : down.keep.filter((x) => x !== o.id) })} /> {o.name}{o.personal ? ' (always kept)' : ''}</label>
              ))}
              <div style={{ ...row, marginTop: 10 }}>
                <button style={primary} disabled={busy || down.keep.length !== down.max} onClick={async () => { if (await act({ action: 'downgrade', plan: down.plan, keepOrgIds: down.keep }, 'Downgrade scheduled.')) setDown(null); }}>Schedule downgrade</button>
                <button style={btn} onClick={() => setDown(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'Invoices' && (d.invoices.length === 0 ? <p style={muted}>No payments yet.</p> : (
        <div style={{ ...card, overflowX: 'auto' }}>
          <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead><tr>{['Date', 'Invoice', 'Plan', 'Amount', 'Status', 'Reference', ''].map((h) => <th key={h} style={{ textAlign: 'left', padding: '6px 8px', color: '#6b7280' }}>{h}</th>)}</tr></thead>
            <tbody>{d.invoices.map((i: Data) => <tr key={i.id} style={{ borderTop: '1px solid #f3f4f6' }}>{[day(i.date), i.number, i.planName, `${naira(i.amountKobo)} ${i.currency}`, i.status, i.reference].map((c, k) => <td key={k} style={{ padding: '6px 8px' }}>{c}</td>)}<td>{i.status !== 'failed' && <a href={`/api/billing/business/invoices/${i.id}`} target="_blank" rel="noreferrer">Receipt</a>}</td></tr>)}</tbody>
          </table>
        </div>
      ))}

      {tab === 'Payment method' && (
        <div style={card}>
          <p style={{ margin: '0 0 10px', fontSize: 14 }}>Payments are handled by Paystack. RUNVAX never sees or stores your card number.</p>
          <button style={btn} disabled={busy} onClick={() => act({ action: 'manage_card' })}>Update saved card</button>
        </div>
      )}

      {tab === 'Subscription' && (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={card}>
            {!sub ? <p style={muted}>There is no subscription yet.</p> : sub.cancelAtPeriodEnd ? (
              <><p style={{ fontSize: 14 }}>Cancelled. Your access continues until {day(sub.periodEnd)}.</p><button style={btn} onClick={() => act({ action: 'resume' }, 'Subscription resumed. Pay for the next period when it is due.')}>Keep my plan</button></>
            ) : (
              <><p style={{ fontSize: 14 }}>{sub.autoRenews ? `Renews automatically on ${day(sub.periodEnd)}.` : `Paid until ${day(sub.periodEnd)}. It does not renew automatically.`}</p>
                <div style={row}>
                  {sub.pendingPlan && <button style={btn} onClick={() => act({ action: 'downgrade', plan: '' }, 'Downgrade cancelled.')}>Cancel the change to {sub.pendingPlan}</button>}
                  <button style={btn} onClick={() => { if (window.confirm(`Cancel your subscription? You keep access until ${day(sub.periodEnd)}.`)) void act({ action: 'cancel' }, 'Subscription cancelled.'); }}>Cancel subscription</button>
                </div></>
            )}
          </div>
          {owner && (
            <div style={card}>
              <strong>Who can manage billing</strong>
              {d.billingAdmins.map((m: Data) => <div key={m.userId} style={{ ...row, justifyContent: 'space-between', marginTop: 6 }}><span style={{ fontSize: 14 }}>{m.email} · {m.role === 'owner' ? 'Owner' : 'Billing admin'}</span>{m.role !== 'owner' && <button style={btn} onClick={() => act({ action: 'remove_billing_admin', userId: m.userId })}>Remove</button>}</div>)}
              <form style={{ ...row, marginTop: 10 }} onSubmit={async (e) => { e.preventDefault(); if (await act({ action: 'add_billing_admin', email })) setEmail(''); }}><input style={input} type="email" placeholder="Their RUNVAX email" value={email} onChange={(e) => setEmail(e.target.value)} required /><button style={btn}>Add billing admin</button></form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
