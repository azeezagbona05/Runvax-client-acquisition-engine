'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import { showQty } from '@/lib/crm/sales/money';
import { upload } from '@/components/crm/sales/ui';
import { NOTICE_EVENTS, type NoticeChannel, type NoticeEvent, type NoticePrefs } from '@/lib/crm/sales/noticeSettings';

interface Cfg { currency: string; currencyLocked: boolean; canChange: boolean; shownAs: string; businessName: string | null; address: string | null; email: string | null; phone: string | null; website: string | null; taxId: string | null; taxLabel: string; defaultTaxRate: string | null; logoFileId: string | null; salePrefix: string; invoicePrefix: string; receiptPrefix: string; paymentPrefix: string; creditPrefix: string; nextCredit: number; terms: string | null; portalCatalogue: boolean; dueSoonDays: number; customerNotices: NoticePrefs; channels: { email: boolean; whatsapp: boolean; telegram: boolean }; nextSale: number; nextInvoice: number; nextReceipt: number; nextPayment: number; numberPadding: number; dueDays: number; footer: string | null; paymentInstructions: string | null; autoReceipt: boolean; strictAssignment: boolean; aiCatalogue: boolean; paymentMethods: { key: string; label: string; active: boolean }[] }
const SERIES = [['sale', 'Sales', 'Sale'], ['invoice', 'Invoices', 'Invoice'], ['receipt', 'Receipts', 'Receipt'], ['payment', 'Payments', 'Payment'], ['credit', 'Credit notes', 'Credit']] as const;
const CHANNELS: [NoticeChannel, string][] = [['portal', 'Portal'], ['email', 'Email'], ['whatsapp', 'WhatsApp'], ['telegram', 'Telegram']];
const EVENTS = Object.keys(NOTICE_EVENTS) as NoticeEvent[];
/** A channel that is not connected is left out, unless it is still ticked from before, so it can be turned off. */
const shownChannels = (f: Pick<Cfg, 'channels' | 'customerNotices'>) => CHANNELS.filter(([k]) => k === 'portal' || f.channels[k] || EVENTS.some((e) => f.customerNotices[e][k]));

export default function DocumentSettings() {
  const { data, error, reload } = useApi<Cfg>('/api/crm-core/sales-settings');
  return (
    <>
      <Title title="Sales & documents" sub="What your invoices and receipts say, how they are numbered, and how customers can pay you." right={<Link className="acq-btn" href="/crm/settings">← CRM settings</Link>} />
      <Err msg={error} />
      {!data ? !error && <Skeleton h={300} /> : <Form key={JSON.stringify(data)} cfg={data} done={reload} />}
    </>
  );
}

function Form({ cfg, done }: { cfg: Cfg; done: () => void }) {
  const [f, setF] = useState<Cfg>({ ...cfg, defaultTaxRate: cfg.defaultTaxRate ? showQty(cfg.defaultTaxRate) : '' }), [err, setErr] = useState(''), [said, setSaid] = useState(''), [busy, setBusy] = useState(false), [way, setWay] = useState('');
  const put = (p: Partial<Cfg>) => { setF({ ...f, ...p }); setSaid(''); }, on = (k: keyof Cfg) => (e: { target: { value: string } }) => put({ [k]: e.target.value } as Partial<Cfg>);
  const off = !cfg.canChange;
  const save = async () => {
    setBusy(true); setErr('');
    const { currencyLocked: _l, canChange: _c, shownAs: _s, channels: _h, ...b } = f;
    // Only what was changed is sent: a number used since this page was opened must not be set back.
    const body = Object.fromEntries(Object.entries(b).filter(([k, v]) => JSON.stringify(v ?? '') !== JSON.stringify(k === 'defaultTaxRate' && cfg.defaultTaxRate ? showQty(cfg.defaultTaxRate) : (cfg as unknown as Record<string, unknown>)[k] ?? '')));
    const r = Object.keys(body).length ? await api('/api/crm-core/sales-settings', { method: 'PATCH', body }) : { ok: true as const };
    setBusy(false); if (r.ok) { setSaid('Saved. Documents already issued stay as they were.'); } else setErr(r.error);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const logo = async (file?: File) => { if (!file) return; setBusy(true); const up = await upload(file, { kind: 'logo' }); const r = up.ok ? await api('/api/crm-core/sales-settings', { method: 'PATCH', body: { logoFileId: up.j.id } }) : up; setBusy(false); if (r.ok) { setErr(''); done(); } else setErr(r.error); };
  const dropLogo = async () => { const r = await api('/api/crm-core/sales-settings', { method: 'PATCH', body: { logoFileId: null } }); if (r.ok) done(); else setErr(r.error); };
  const example = (prefix: string, next: number) => `${prefix}${String(next || 1).padStart(Number(f.numberPadding) || 1, '0')}`;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Err msg={err} />{said && <p role="status" className="crm-ok">{said}</p>}
      {off && <p className="crm-note">Only an owner or administrator can change these.</p>}
      <fieldset disabled={off || busy} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', alignItems: 'start' }}>
        <Card title="Your business, as printed"><div className="crm-form">
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>{cfg.logoFileId && /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/crm-core/files/${cfg.logoFileId}`} alt="Your logo" style={{ maxHeight: 56, maxWidth: 160, objectFit: 'contain' }} />}<label style={{ flex: 1, minWidth: 200 }}>Logo (PNG or JPG)<input type="file" accept="image/png,image/jpeg" onChange={(e) => void logo(e.target.files?.[0])} /></label>{cfg.logoFileId && <button type="button" className="acq-btn acq-btn-sm" onClick={() => void dropLogo()}>Remove logo</button>}</div>
          <label>Business name<input className="acq-input" maxLength={160} placeholder={cfg.shownAs} value={f.businessName ?? ''} onChange={on('businessName')} /></label>
          <label>Address<textarea className="acq-input" rows={2} maxLength={400} value={f.address ?? ''} onChange={on('address')} /></label>
          <div className="crm-two"><label>Email<input className="acq-input" type="email" value={f.email ?? ''} onChange={on('email')} /></label><label>Phone<input className="acq-input" type="tel" maxLength={40} value={f.phone ?? ''} onChange={on('phone')} /></label></div>
          <label>Website<input className="acq-input" maxLength={255} value={f.website ?? ''} onChange={on('website')} /></label>
          <label>Footer<textarea className="acq-input" rows={2} maxLength={500} placeholder="For example: Thank you for your business" value={f.footer ?? ''} onChange={on('footer')} /></label>
          <label>Terms and conditions<textarea className="acq-input" rows={4} maxLength={6000} placeholder="Optional. Printed at the end of each invoice you issue from now on." value={f.terms ?? ''} onChange={on('terms')} /></label>
        </div></Card>
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title="Money and tax"><div className="crm-form">
            <div className="crm-two">
              <label>Currency<input className="acq-input" maxLength={3} style={{ textTransform: 'uppercase' }} disabled={cfg.currencyLocked} value={f.currency} onChange={on('currency')} /></label>
              <label>Days to pay an invoice<input className="acq-input" type="number" min={0} max={365} value={f.dueDays} onChange={(e) => put({ dueDays: Number(e.target.value) })} /></label>
              <label>Name of the tax<input className="acq-input" maxLength={20} placeholder="VAT" value={f.taxLabel} onChange={on('taxLabel')} /></label>
              <label>Usual rate (%)<input className="acq-input" inputMode="decimal" placeholder="None" value={f.defaultTaxRate ?? ''} onChange={on('defaultTaxRate')} /></label>
            </div>
            {cfg.currencyLocked && <p className="acq-faint" style={{ fontSize: 12.5 }}>The currency is fixed once sales have been recorded in it.</p>}
            <label>Your tax number<input className="acq-input" maxLength={60} value={f.taxId ?? ''} onChange={on('taxId')} /></label>
          </div></Card>
          <Card title="How customers pay"><div className="crm-form">
            <label>Payment instructions<textarea className="acq-input" rows={3} maxLength={1000} placeholder="Bank name, account name and number. Printed on invoices and shown in the customer portal." value={f.paymentInstructions ?? ''} onChange={on('paymentInstructions')} /></label>
            <div className="crm-perms"><fieldset><legend>Ways to pay</legend>{f.paymentMethods.map((m) => <label key={m.key}><input type="checkbox" checked={m.active} onChange={(e) => put({ paymentMethods: f.paymentMethods.map((x) => (x.key === m.key ? { ...x, active: e.target.checked } : x)) })} /><span>{m.label}</span></label>)}
              <span style={{ display: 'flex', gap: 6, marginTop: 6 }}><input className="acq-input" aria-label="Another way to pay" placeholder="Another way" maxLength={40} value={way} onChange={(e) => setWay(e.target.value)} /><button type="button" className="acq-btn acq-btn-sm" disabled={!way.trim()} onClick={() => { const key = way.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || `method_${f.paymentMethods.length + 1}`; if (!f.paymentMethods.some((m) => m.key === key)) put({ paymentMethods: [...f.paymentMethods, { key, label: way.trim(), active: true }] }); setWay(''); }}>Add</button></span></fieldset></div>
            <label><input type="checkbox" checked={f.autoReceipt} onChange={(e) => put({ autoReceipt: e.target.checked })} /> Make the receipt by itself when a payment is confirmed</label>
          </div></Card>
        </div>
        <Card title="Numbering"><div className="crm-form">
          {SERIES.map(([k, many, one]) => { const p = `${k}Prefix` as 'salePrefix', n = `next${one}` as 'nextSale'; return <div key={k} className="crm-two" style={{ gridTemplateColumns: '1fr 1fr' }}><label>{many}: starts with<input className="acq-input" maxLength={12} value={f[p]} onChange={on(p)} /></label><label>Next number<input className="acq-input" type="number" min={cfg[n]} value={f[n]} onChange={(e) => put({ [n]: Number(e.target.value) } as Partial<Cfg>)} /><span className="acq-faint" style={{ fontWeight: 400, fontSize: 12.5 }}>{example(f[p], f[n])}</span></label></div>; })}
          <label>Digits in a number<input className="acq-input" type="number" min={1} max={9} value={f.numberPadding} onChange={(e) => put({ numberPadding: Number(e.target.value) })} /></label>
          <p className="acq-faint" style={{ fontSize: 12.5 }}>The next number can only go up, so no number is ever used twice.</p>
        </div></Card>
        <Card title="What customers are told"><div className="crm-form" style={{ maxWidth: 'none' }}>
          <p className="acq-sub" style={{ fontSize: 13.5 }}>Messages that go out by themselves. In the portal they show to customers who have an account there. Nothing is emailed or messaged until you tick it here.</p>
          <div style={{ overflowX: 'auto' }}><table className="crm-table"><thead><tr><th>When</th>{shownChannels(f).map(([k, l]) => <th key={k} style={{ textAlign: 'center' }}>{l}</th>)}</tr></thead><tbody>{EVENTS.map((e) => <tr key={e}><td>{NOTICE_EVENTS[e]}</td>{shownChannels(f).map(([k, l]) => { const ready = k === 'portal' || f.channels[k], on = f.customerNotices[e][k]; return <td key={k} style={{ textAlign: 'center' }}><input type="checkbox" aria-label={`${NOTICE_EVENTS[e]}: ${l}`} disabled={!ready && !on} checked={on} onChange={(x) => put({ customerNotices: { ...f.customerNotices, [e]: { ...f.customerNotices[e], [k]: x.target.checked } } })} /></td>; })}</tr>)}</tbody></table></div>
          {!(f.channels.whatsapp && f.channels.telegram) && <p className="acq-faint" style={{ fontSize: 12.5 }}>{[f.channels.whatsapp ? '' : 'WhatsApp', f.channels.telegram ? '' : 'Telegram'].filter(Boolean).join(' and ')} can be chosen here once connected.</p>}
          <label>Days before the due date to say an invoice is nearly due<input className="acq-input" type="number" min={0} max={30} value={f.dueSoonDays} onChange={(e) => put({ dueSoonDays: Number(e.target.value) })} style={{ maxWidth: 120 }} /></label>
          <p className="acq-faint" style={{ fontSize: 12.5 }}>0 turns that one off. People who asked not to be contacted never get these. WhatsApp allows them only within 24 hours of the customer’s last message. One payment brings one message, with its receipt attached when it goes by email.</p>
        </div></Card>
        <Card title="Who sees what"><div className="crm-form">
          <label><input type="checkbox" checked={f.strictAssignment} onChange={(e) => put({ strictAssignment: e.target.checked })} /> Salespeople see only what is assigned to them</label>
          <p className="acq-faint" style={{ fontSize: 12.5 }}>Otherwise they also see customers, leads and sales that belong to nobody, so those can be picked up. Managers see everything.</p>
          <label><input type="checkbox" checked={f.portalCatalogue} onChange={(e) => put({ portalCatalogue: e.target.checked })} /> Show your products and prices in the customer portal</label>
          <p className="acq-faint" style={{ fontSize: 12.5 }}>Customers with an account can look through what you sell and ask about it. A single product can be left out on its own page. Costs are never shown.</p>
          <label><input type="checkbox" checked={f.aiCatalogue} onChange={(e) => put({ aiCatalogue: e.target.checked })} /> Your AI agents may quote these products and prices</label>
          <p className="acq-faint" style={{ fontSize: 12.5 }}>They tell customers the name, description, price and unit of products that can be sold. They never see costs, sales or customers’ balances.</p>
        </div></Card>
      </fieldset>
      {!off && <div style={{ marginTop: 16 }}><button type="submit" className="acq-btn acq-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>}
    </form>
  );
}
