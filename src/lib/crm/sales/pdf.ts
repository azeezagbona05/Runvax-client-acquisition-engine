/** Draws an invoice or receipt as a PDF, from what was saved with it. Server only. */
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { prisma } from '@/lib/prisma';
import { BOLD, REGULAR } from './pdfFont';
import { decStr, minor, showMoney, showQty } from './money';
import { unitPrice } from './unitPrice';
import { paidBefore, type DocSnapshot } from './docTypes';

export interface PdfInput { type: 'invoice' | 'receipt' | 'credit'; doc: DocSnapshot; /** A word across the top: DRAFT, CANCELLED, PAID. */ stamp?: string | null; /** Invoices: what has been paid by now. */ paid?: string; credited?: string; outstanding?: string; /** Invoices: when it is due by now, if that was changed after it was issued. */ dueNow?: string }
const INK: [number, number, number] = [30, 27, 75], SOFT: [number, number, number] = [100, 116, 139], LINE: [number, number, number] = [226, 232, 240], BRAND: [number, number, number] = [91, 33, 182];
const on = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
const TITLE = { receipt: 'Receipt', refund: 'Refund receipt', reversal: 'Reversal record' } as const;

/** The logo, only if it still belongs to this organization. */
async function logoOf(orgId: string, id: string | null) {
  const f = id ? await prisma.crmFile.findFirst({ where: { id, orgId, kind: 'logo', deletedAt: null }, include: { blob: true } }) : null;
  return f?.blob && (f.mime === 'image/png' || f.mime === 'image/jpeg') ? { data: f.blob.data, type: f.mime === 'image/png' ? 'PNG' : 'JPEG' } : null;
}

export async function drawPdf(orgId: string, { type, doc: d, stamp, paid, credited, outstanding, dueNow }: PdfInput): Promise<Uint8Array> {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true }), W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight(), M = 44;
  pdf.addFileToVFS('NotoSans.ttf', REGULAR); pdf.addFont('NotoSans.ttf', 'Noto', 'normal'); pdf.addFileToVFS('NotoSans-Bold.ttf', BOLD); pdf.addFont('NotoSans-Bold.ttf', 'Noto', 'bold');
  const money = (v: string) => showMoney(v, d.currency), p = d.payment, cn = d.credit, title = type === 'invoice' ? 'Invoice' : type === 'credit' ? 'Credit note' : TITLE[p?.kind ?? 'receipt'];
  const text = (s: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: [number, number, number]; align?: 'left' | 'right'; max?: number } = {}) => {
    pdf.setFont('Noto', o.bold ? 'bold' : 'normal'); pdf.setFontSize(o.size ?? 9.5); pdf.setTextColor(...(o.color ?? INK));
    const lines = pdf.splitTextToSize(s, o.max ?? 240) as string[]; pdf.text(lines, x, y, { align: o.align ?? 'left' });
    return y + lines.length * (o.size ?? 9.5) * 1.35;
  };
  pdf.setProperties({ title: `${title} ${d.number ?? ''}`.trim(), author: d.business.name });
  let left = M + 4;
  const logo = await logoOf(orgId, d.business.logoFileId);
  if (logo) { try { const im = pdf.getImageProperties(new Uint8Array(logo.data)), k = Math.min(150 / im.width, 52 / im.height); pdf.addImage(new Uint8Array(logo.data), logo.type, M, M - 8, im.width * k, im.height * k); left = M + im.height * k + 12; } catch { /* a picture it cannot read: the name is enough */ } }
  left = text(d.business.name, M, left, { size: 13, bold: true });
  for (const l of [d.business.address, d.business.email, d.business.phone, d.business.website, d.business.taxId ? `${d.business.taxLabel} no. ${d.business.taxId}` : null]) if (l) left = text(l, M, left, { color: SOFT });
  let right = text(title, W - M, M + 10, { size: 22, bold: true, color: BRAND, align: 'right' });
  if (stamp) right = text(stamp, W - M, right, { size: 11, bold: true, color: stamp === 'PAID' ? [22, 101, 52] : [185, 28, 28], align: 'right' });
  const facts: [string, string][] = [['Number', d.number ?? 'Not issued yet'], ...(d.issuedAt ? [['Date', on(d.issuedAt, d.timezone)] as [string, string]] : []), ...(type === 'invoice' && d.dueAt ? [['Due', on(d.dueAt, d.timezone)] as [string, string], ...(dueNow && on(dueNow, d.timezone) !== on(d.dueAt, d.timezone) ? [['Now due', on(dueNow, d.timezone)] as [string, string]] : [])] : []), ['Sale', d.saleNumber], ...(p?.invoice || cn ? [['Invoice', p?.invoice ?? cn!.invoice] as [string, string]] : []), ...(d.replaces ? [['Replaces', d.replaces] as [string, string]] : [])];
  for (const [k, v] of facts) { text(k, W - M - 150, right, { color: SOFT }); right = text(v, W - M, right, { align: 'right', max: 145 }); }
  let y = Math.max(left, right) + 16;
  text(type === 'invoice' ? 'Billed to' : p?.kind === 'receipt' ? 'Received from' : 'Customer', M, y, { color: SOFT }); y += 14;
  y = text(d.customer.name, M, y, { bold: true, size: 11, max: W - 2 * M });
  for (const l of [d.customer.company && d.customer.company !== d.customer.name ? d.customer.company : null, d.customer.address, d.customer.email, d.customer.phone]) if (l) y = text(l, M, y, { max: W - 2 * M });
  y += 10;
  if (p) {
    pdf.setFillColor(245, 243, 255); pdf.roundedRect(M, y, W - 2 * M, 56, 8, 8, 'F');
    text(p.kind === 'receipt' ? 'Amount received' : p.kind === 'refund' ? 'Amount refunded' : 'Amount reversed', M + 16, y + 20, { color: SOFT });
    text(money(p.amount), M + 16, y + 42, { size: 18, bold: true, color: BRAND });
    text(`${p.method}, ${on(p.paidAt, d.timezone)}`, W - M - 16, y + 22, { align: 'right' }); text(`Payment ${p.number}${p.reference ? `, ref. ${p.reference}` : ''}`, W - M - 16, y + 38, { align: 'right', color: SOFT });
    y += 72;
    if (p.of) y = text(`${p.kind === 'refund' ? 'Refund of' : 'Reverses'} payment ${p.of}${p.ofReceipt ? ` (receipt ${p.ofReceipt})` : ''}.${p.reason ? ` Reason: ${p.reason}` : ''}`, M, y + 4, { max: W - 2 * M }) + 6;
  }
  if (cn) {
    pdf.setFillColor(245, 243, 255); pdf.roundedRect(M, y, W - 2 * M, 56, 8, 8, 'F');
    text('Taken off what is owed', M + 16, y + 20, { color: SOFT }); text(money(cn.amount), M + 16, y + 42, { size: 18, bold: true, color: BRAND });
    if (minor(cn.tax, 3) > BigInt(0)) text(`Includes ${d.business.taxLabel} of ${money(cn.tax)}`, W - M - 16, y + 32, { align: 'right', color: SOFT });
    y = text(`Reason: ${cn.reason}`, M, y + 76, { max: W - 2 * M }) + 6;
  }
  const anyDiscount = d.lines.some((l) => minor(l.discount, 3) > BigInt(0)), anyTax = d.lines.some((l) => minor(l.taxRate, 3) > BigInt(0));
  const end = (x: string) => ({ content: x, styles: { halign: 'right' as const } });
  autoTable(pdf, {
    startY: y, margin: { left: M, right: M, bottom: 60 }, theme: 'plain', showHead: 'everyPage', rowPageBreak: 'avoid',
    styles: { font: 'Noto', fontSize: 9, textColor: INK, cellPadding: { top: 6, bottom: 6, left: 4, right: 4 }, lineColor: LINE, overflow: 'linebreak' }, headStyles: { fontStyle: 'bold', textColor: SOFT, fontSize: 8.5, lineWidth: { bottom: 1 } as never }, bodyStyles: { lineWidth: { bottom: 0.5 } as never },
    head: [['Description', end('Quantity'), end('Price'), ...(anyDiscount ? [end('Discount')] : []), ...(anyTax ? [end(d.business.taxLabel)] : []), end('Amount')]],
    body: d.lines.map((l) => [`${l.name}${l.sku ? ` (${l.sku})` : ''}${l.description ? `\n${l.description}` : ''}`, end(`${showQty(l.quantity)} ${l.unit}`), end(unitPrice(l.unitPrice, d.currency)), ...(anyDiscount ? [end(minor(l.discount, 3) > BigInt(0) ? `-${money(l.discount)}` : '')] : []), ...(anyTax ? [end(minor(l.taxRate, 3) > BigInt(0) ? `${showQty(l.taxRate)}%${l.taxInclusive ? ' incl.' : ''}` : '')] : []), end(money(l.total))]),
  });
  y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
  const room = (h: number) => { if (y + h > H - 60) { pdf.addPage(); y = M + 10; } };
  const row = (k: string, v: string, bold = false) => { room(18); text(k, W - M - 240, y, { bold, color: bold ? INK : SOFT }); text(v, W - M - 4, y, { align: 'right', bold, size: bold ? 11 : 9.5 }); y += bold ? 18 : 15; };
  const has = (v: string) => minor(v, 3) !== BigInt(0);
  row('Subtotal', money(d.subtotal)); if (has(d.discountTotal)) row('Discount', `-${money(d.discountTotal)}`);
  const added = minor(d.taxTotal, 3) - minor(d.taxIncluded, 3);
  if (added > BigInt(0)) row(d.business.taxLabel, money(decStr(added, 3)));
  row(cn ? 'Invoice total' : 'Total', money(d.total), true); if (has(d.taxIncluded)) row(`Includes ${d.business.taxLabel} of`, money(d.taxIncluded));
  const before = p ? paidBefore(p, (a, b) => decStr(minor(a, 3) - minor(b, 3), 3)) : null;
  if (cn) { row('Credited to date', `-${money(cn.creditedToDate)}`); if (has(cn.paidToDate)) row('Paid to date', money(cn.paidToDate)); row('Left to pay', money(cn.balance), true); }
  if (p) { if (p.credited && has(p.credited)) row('Credited', `-${money(p.credited)}`); if (before !== null) { row('Paid before this', money(before)); row('This payment', money(p.amount)); } row('Paid to date', money(p.paidToDate)); if (has(p.refundedToDate)) row('Refunded to date', money(p.refundedToDate)); row(p.inFull ? 'Paid in full' : 'Balance left', money(p.balance), true); }
  else if (paid !== undefined && (has(paid) || has(credited ?? '0'))) { if (has(credited ?? '0')) row('Credited', `-${money(credited!)}`); if (has(paid)) row('Paid', money(paid)); row('Amount due', money(outstanding ?? '0'), true); }
  y += 10;
  const para = (head: string, body: string) => { pdf.setFont('Noto', 'normal'); pdf.setFontSize(9.5); const n = (pdf.splitTextToSize(body, W - 2 * M) as string[]).length; room(n * 13 + 24); text(head, M, y, { bold: true }); y = text(body, M, y + 14, { max: W - 2 * M, color: SOFT }) + 10; };
  /** Terms can run over a page, so they are laid out line by line. */
  const long = (head: string, body: string) => {
    pdf.setFont('Noto', 'normal'); pdf.setFontSize(8.5); const lines = pdf.splitTextToSize(body, W - 2 * M) as string[];
    room(50); text(head, M, y, { bold: true }); y += 14;
    for (const l of lines) { room(12); text(l || ' ', M, y, { size: 8.5, color: SOFT, max: W - 2 * M }); y += 11.5; }
  };
  if (d.note) para('Note', d.note);
  if (type === 'invoice' && d.business.paymentInstructions) para('How to pay', d.business.paymentInstructions);
  if (type === 'invoice' && d.business.terms) long('Terms and conditions', d.business.terms);
  for (let i = 1, n = pdf.getNumberOfPages(); i <= n; i++) { pdf.setPage(i); if (d.business.footer) text(d.business.footer, M, H - 34, { size: 8, color: SOFT, max: W - 2 * M - 70 }); text(`Page ${i} of ${n}`, W - M, H - 34, { size: 8, color: SOFT, align: 'right' }); }
  return new Uint8Array(pdf.output('arraybuffer'));
}

export const pdfResponse = (name: string, data: Uint8Array, download: boolean) => new Response(Buffer.from(data), { headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(data.length), 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } });
