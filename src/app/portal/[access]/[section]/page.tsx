'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { unitPrice } from '@/lib/crm/sales/unitPrice';
import { showQty } from '@/lib/crm/sales/money';
import { Card, EmptyState, Skeleton } from '@/components/acq/ui';
import { fileSize, INVOICE_STATE, Money, RECEIPT_KIND, some, State } from '@/components/crm/sales/ui';
import { ask, at, on, useAsk } from '@/components/portal/client';
import { APPT, PAY, Progress, SALE, usePortal, type InvoiceRow, type SaleRow } from '@/components/portal/parts';

interface ReceiptRow { id: string; number: string; kind: string; amount: string; currency: string; issuedAt: string; saleId: string; saleNumber: string; invoiceNumber: string | null }
interface ProductRow { id: string; name: string; description: string | null; kind: string; price: string; taxRate: string; taxInclusive: boolean; unit: string; category: string | null; picture: boolean }
interface PayRow { id: string; number: string; kind: string; status: string; amount: string; currency: string; methodLabel: string; reference: string | null; paidAt: string; saleId: string; saleNumber: string; receipt: { id: string; number: string } | null }
interface FileRow { id: string; name: string; size: number; downloadable: boolean; createdAt: string }
interface ApptRow { id: string; startsAt: string | null; status: string; serviceName: string | null; manageUrl: string | null }
interface Msg { id: string; body: string; fromStaff: boolean; createdAt: string }
const TITLE: Record<string, [string, string]> = { sales: ['Purchases', 'What you buy appears here.'], invoices: ['Invoices', 'Your invoices appear here when the business sends them.'], receipts: ['Receipts', 'You get one for each payment the business confirms.'], payments: ['Payments', 'What you have paid appears here.'], documents: ['Documents', 'Files the business shares with you appear here.'], appointments: ['Appointments', 'Your appointments appear here.'], messages: ['Messages', ''] };

export default function PortalSection() {
  const { section } = useParams<{ section: string }>();
  if (section === 'messages') return <Messages />;
  if (section === 'products') return <Products />;
  return TITLE[section] ? <List key={section} what={section} /> : <EmptyState title="Page not found" />;
}

function List({ what }: { what: string }) {
  const { id, home: h } = usePortal(), [page, setPage] = useState(0), api = `/api/portal/${id}/${what}`, tz = h.timezone;
  const { data, error } = useAsk<{ rows: unknown[]; more: boolean }>(`${api}?page=${page}`);
  const pdf = (kind: string, x: string, l: string) => <a href={`/api/portal/${id}/${kind}/${x}`} target="_blank" rel="noopener" style={{ fontWeight: 600, textDecoration: 'underline' }}>{l}</a>;
  const save = (x: string, l: string) => <a className="acq-btn acq-btn-sm" href={`${api}/${x}?download=1`} aria-label={`Download ${l}`}>Download</a>;
  const buy = (r: { saleId: string; saleNumber: string }) => <Link href={`/portal/${id}/sales/${r.saleId}`} style={{ textDecoration: 'underline' }}>{r.saleNumber}</Link>;
  const draw = () => {
    switch (what) {
      case 'sales': return <Table heads={['Purchase', 'Date', 'Status', 'Paid so far', '#Total', '#Left to pay']} rows={(data!.rows as SaleRow[]).map((s) => [s.id, <><Link href={`/portal/${id}/sales/${s.id}`} style={{ fontWeight: 600, textDecoration: 'underline' }}>{s.number}</Link><div className="acq-sub" style={{ fontSize: 13 }}>{s.what}</div></>, on(s.date, tz), <State key="s" of={SALE} is={s.state} />, <Progress key="p" s={s} words={false} />, <Money key="t" v={s.total} c={s.currency} strong />, some(s.outstanding) && s.state !== 'cancelled' ? <Money key="o" v={s.outstanding} c={s.currency} /> : '—'])} />;
      case 'invoices': return <Table heads={['Invoice', 'Purchase', 'Issued', 'Due', 'Status', '#Total', '#Left to pay', '']} rows={(data!.rows as InvoiceRow[]).map((i) => [i.id, pdf('invoices', i.id, i.number), buy(i), on(i.issuedAt, tz), on(i.dueAt, tz) || '—', <State key="s" of={INVOICE_STATE} is={i.state} />, <Money key="t" v={i.total} c={i.currency} strong />, some(i.outstanding) ? <Money key="o" v={i.outstanding} c={i.currency} /> : '—', save(i.id, i.number)])} />;
      case 'receipts': return <Table heads={['Receipt', 'Kind', 'Date', 'Purchase', 'Invoice', '#Amount', '']} rows={(data!.rows as ReceiptRow[]).map((r) => [r.id, pdf('receipts', r.id, r.number), RECEIPT_KIND[r.kind], on(r.issuedAt, tz), buy(r), r.invoiceNumber ?? '—', <Money key="a" v={r.amount} c={r.currency} strong />, save(r.id, r.number)])} />;
      case 'payments': return <Table heads={['Payment', 'Date', 'Paid by', 'Purchase', 'Status', '#Amount', 'Receipt']} rows={(data!.rows as PayRow[]).map((p) => [p.id, <><b>{p.number}</b>{p.kind !== 'payment' && <span className="acq-sub"> {p.kind === 'refund' ? 'Refund to you' : 'Correction'}</span>}</>, on(p.paidAt, tz), <>{p.methodLabel}{p.reference && <div className="acq-sub" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{p.reference}</div>}</>, buy(p), <State key="s" of={PAY} is={p.status} />, <Money key="a" v={p.amount} c={p.currency} strong />, p.receipt ? pdf('receipts', p.receipt.id, p.receipt.number) : '—'])} />;
      case 'documents': return <Table heads={['Document', 'Added', 'Size', '']} rows={(data!.rows as FileRow[]).map((f) => [f.id, <b key="n" style={{ overflowWrap: 'anywhere' }}>{f.name}</b>, on(f.createdAt, tz), fileSize(f.size), f.downloadable ? save(f.id, f.name) : <span className="acq-sub" style={{ fontSize: 13 }}>Ask the business for a copy</span>])} />;
      default: return <Table heads={['Appointment', 'When', 'Status', '']} rows={(data!.rows as ApptRow[]).map((a) => [a.id, <b key="n">{a.serviceName ?? 'Appointment'}</b>, at(a.startsAt, tz), <State key="s" of={APPT} is={a.status} />, a.manageUrl ? <a className="acq-btn acq-btn-sm" href={a.manageUrl}>Change or cancel</a> : null])} />;
    }
  };
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}><h1 className="acq-page-title">{TITLE[what][0]}</h1>{what === 'appointments' && h.bookingUrl && <a className="acq-btn acq-btn-primary" href={h.bookingUrl} target="_blank" rel="noopener">Book an appointment</a>}</div>
      <Card>{error ? <p role="alert" className="crm-err">{error}</p> : !data ? <Skeleton h={160} /> : data.rows.length === 0 ? <EmptyState title="Nothing here yet" body={TITLE[what][1]} /> : draw()}
        {(page > 0 || data?.more) && <div className="crm-actions" style={{ justifyContent: 'flex-end', marginTop: 14 }}><button type="button" className="acq-btn acq-btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button><button type="button" className="acq-btn acq-btn-sm" disabled={!data?.more} onClick={() => setPage(page + 1)}>Older</button></div>}</Card>
    </>
  );
}
/** `#` in front of a heading sets its column to the right, for money. Each row starts with its key. */
function Table({ heads, rows }: { heads: string[]; rows: [string, ...React.ReactNode[]][] }) {
  const right = heads.map((h) => h.startsWith('#')), name = heads.map((h) => h.replace('#', ''));
  return <div style={{ overflowX: 'auto' }}><table className="crm-table acq-rt"><thead><tr>{name.map((h, i) => <th key={h || 'x'} className={right[i] ? 'num' : undefined}>{h}</th>)}</tr></thead><tbody>{rows.map(([key, ...cells]) => <tr key={key}>{cells.map((c, i) => <td key={i} className={right[i] ? 'num' : undefined} {...(i === 0 ? { 'data-primary': true } : name[i] ? { 'data-label': name[i] } : { 'data-actions': true })}>{c}</td>)}</tr>)}</tbody></table></div>;
}

function Messages() {
  const params = useSearchParams();
  const { id, home: h, reload: again } = usePortal(), url = `/api/portal/${id}/messages`, { data, error, reload } = useAsk<{ rows: Msg[]; more: boolean }>(url), [text, setText] = useState(() => { const about = params?.get('about')?.slice(0, 200); return about ? `About ${about}: ` : ''; }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), loaded = !!data, unread = h.unread;
  // Opening this page marks their messages as read; the number in the menu follows.
  useEffect(() => { if (loaded && unread) again(); }, [loaded, unread, again]);
  const send = async () => { setBusy(true); const r = await ask(url, { method: 'POST', body: { text } }); setBusy(false); if (r.ok) { setText(''); setErr(''); reload(); } else setErr(r.error); };
  return (
    <>
      <h1 className="acq-page-title" style={{ marginBottom: 16 }}>Messages</h1>
      <Card>{error && <p role="alert" className="crm-err">{error}</p>}{err && <p role="alert" className="crm-err">{err}</p>}
        {!data ? !error && <Skeleton h={160} /> : data.rows.length === 0 ? <EmptyState title="No messages yet" body={`Write to ${h.business.name} here. They are told when you do.`} /> : <ul className="portal-msgs" style={{ margin: 0, padding: 0 }}>{[...data.rows].reverse().map((m) => <li key={m.id} className={m.fromStaff ? undefined : 'mine'}>{m.body}<small>{m.fromStaff ? h.business.name : 'You'} · {at(m.createdAt, h.timezone)}</small></li>)}</ul>}
        <form className="crm-form" style={{ marginTop: 16, maxWidth: 'none' }} onSubmit={(e) => { e.preventDefault(); void send(); }}><textarea className="acq-input" aria-label="Your message" rows={3} maxLength={4000} placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} /><div><button type="submit" className="acq-btn acq-btn-primary" disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button></div></form></Card>
    </>
  );
}

/** What the business sells, when it chose to show it here. Buying still happens with the business: this asks them about it. */
function Products() {
  const { id, home: h } = usePortal(), [q, setQ] = useState(''), [find, setFind] = useState(''), [page, setPage] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setFind(q.trim()); setPage(0); }, 300); return () => clearTimeout(t); }, [q]);
  const { data, error } = useAsk<{ rows: ProductRow[]; more: boolean; currency: string; taxLabel: string }>(`/api/portal/${id}/products?page=${page}&q=${encodeURIComponent(find)}`);
  return (
    <>
      <h1 className="acq-page-title" style={{ marginBottom: 16 }}>Products and services</h1>
      <Card>
        <input className="acq-input" type="search" aria-label="Search products" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360, marginBottom: 16 }} />
        {error ? <p role="alert" className="crm-err">{error}</p> : !data ? <Skeleton h={200} /> : data.rows.length === 0 ? <EmptyState title={find ? 'Nothing matches' : 'Nothing here yet'} body={find ? 'Try another word.' : `What ${h.business.name} sells appears here.`} /> : <ul className="portal-products">{data.rows.map((p) => <li key={p.id}>
          {p.picture && /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/portal/${id}/products/${p.id}`} alt="" loading="lazy" />}
          {p.category && <small className="acq-faint">{p.category}</small>}<b style={{ overflowWrap: 'anywhere' }}>{p.name}</b>
          <p><b className="crm-money">{unitPrice(p.price, data.currency)}</b> <span className="acq-sub">per {p.unit.toLowerCase()}</span>{some(p.taxRate) && <small className="acq-faint" style={{ display: 'block' }}>{p.taxInclusive ? `${data.taxLabel} included` : `plus ${showQty(p.taxRate)}% ${data.taxLabel}`}</small>}</p>
          {p.description && <p className="acq-sub" style={{ fontSize: 13.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{p.description.length > 300 ? `${p.description.slice(0, 300)}…` : p.description}</p>}
          <Link className="acq-btn acq-btn-sm" href={`/portal/${id}/messages?about=${encodeURIComponent(p.name)}`}>Ask about this</Link></li>)}</ul>}
        {(page > 0 || data?.more) && <div className="crm-actions" style={{ justifyContent: 'flex-end', marginTop: 14 }}><button type="button" className="acq-btn acq-btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Back</button><button type="button" className="acq-btn acq-btn-sm" disabled={!data?.more} onClick={() => setPage(page + 1)}>More</button></div>}
      </Card>
    </>
  );
}
