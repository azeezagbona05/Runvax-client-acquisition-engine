/** Getting an invoice or receipt to the customer: as a PDF, by email from the business, or in a WhatsApp conversation they already have. */
import { prisma } from '@/lib/prisma';
import { createTransporter } from '@/lib/email';
import { escapeHtml } from '@/lib/agents/html';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { loadOrgMailbox } from '@/lib/org/integrations';
import { sharedRateLimit } from '@/lib/sharedLimit';
import { CrmError, logInteraction, type Actor } from '../core/service';
import { normEmail } from '../core/normalize';
import { minor, showMoney } from './money';
import { need } from './route';
import { audit, saleScope } from './sales';
import { invoiceState, snapshotOf } from './invoices';
import { drawPdf } from './pdf';
import { businessDetails } from './settings';
import type { DocSnapshot } from './docTypes';
import { canMail, type NoticeEvent } from './noticeSettings';

export type DocKind = 'invoice' | 'receipt' | 'credit';

async function load(orgId: string, kind: DocKind, id: string, scope: object) {
  if (kind === 'invoice') {
    const i = await prisma.crmInvoice.findFirst({ where: { id, orgId, sale: scope }, include: { sale: true } });
    if (!i) throw new CrmError(404, 'Invoice not found');
    const st = invoiceState(i, i.sale), doc = (i.snapshot as unknown as DocSnapshot | null) ?? (await snapshotOf(prisma, orgId, i.saleId));
    return { sale: i.sale, number: i.number, status: i.status, state: st as string, doc, row: i, pdf: () => drawPdf(orgId, { type: 'invoice', doc, stamp: st === 'draft' ? 'DRAFT' : st === 'cancelled' ? 'CANCELLED' : st === 'paid' ? 'PAID' : null, paid: i.sale.paid.toFixed(), credited: i.sale.credited.toFixed(), outstanding: i.sale.outstanding.toFixed(), dueNow: i.dueAt?.toISOString() }) };
  }
  if (kind === 'credit') {
    const c = await prisma.crmCreditNote.findFirst({ where: { id, orgId, sale: scope }, include: { sale: true } });
    if (!c) throw new CrmError(404, 'Credit note not found');
    const doc = c.snapshot as unknown as DocSnapshot;
    return { sale: c.sale, number: c.number as string | null, status: c.status, state: c.status, doc, row: c, pdf: () => drawPdf(orgId, { type: 'credit', doc, stamp: c.status === 'cancelled' ? 'CANCELLED' : null }) };
  }
  const r = await prisma.crmReceipt.findFirst({ where: { id, orgId, sale: scope }, include: { sale: true } });
  if (!r) throw new CrmError(404, 'Receipt not found');
  const doc = r.snapshot as unknown as DocSnapshot;
  return { sale: r.sale, number: r.number as string | null, status: 'issued', state: r.kind, doc, row: r, pdf: () => drawPdf(orgId, { type: 'receipt', doc }) };
}
/** For the team. */
export async function staffPdf(a: Actor, kind: DocKind, id: string) { need(a, 'sales.view'); const d = await load(a.orgId, kind, id, saleScope(a)); return { name: d.number ?? `draft-invoice-${d.sale.number}`, data: await d.pdf() }; }
/** For a portal customer: only their own, and never a draft. The caller has already checked who they are. */
export async function customerPdf(orgId: string, contactId: string, kind: DocKind, id: string) {
  const d = await load(orgId, kind, id, { orgId, contactId }); if (d.status === 'draft') throw new CrmError(404, 'Invoice not found');
  return { name: d.number!, data: await d.pdf() };
}

const wrap = (title: string, lines: string[], foot: string) => `<div style="font-family:system-ui,sans-serif;max-width:520px;color:#1e1b4b"><h2 style="margin:0 0 10px">${escapeHtml(title)}</h2>${lines.filter(Boolean).map((l) => `<p style="margin:6px 0;white-space:pre-line">${escapeHtml(l)}</p>`).join('')}<p style="margin:18px 0 0;color:#64748b;font-size:12px">${escapeHtml(foot)}</p></div>`;

export interface SendInput { via?: unknown; to?: unknown; conversationId?: unknown; message?: unknown; reminder?: unknown }
export async function sendDocument(a: Actor, kind: DocKind, id: string, p: SendInput): Promise<{ sentTo: string }> {
  need(a, kind === 'receipt' ? 'receipts.issue' : 'invoices.manage');
  const d = await load(a.orgId, kind, id, saleScope(a)), inv = kind === 'invoice' ? (d.row as { reminders: number; remindedAt: Date | null; dueAt: Date | null }) : null;
  if (d.status !== 'issued') throw new CrmError(409, d.status === 'draft' ? 'Issue the invoice before sending it.' : `This ${kind === 'credit' ? 'credit note' : 'invoice'} was cancelled.`);
  const remind = !!inv && p.reminder === true;
  if (remind) {
    if (!['issued', 'partially_paid', 'overdue'].includes(d.state)) throw new CrmError(409, 'There is nothing left to pay on this invoice.');
    if (inv!.remindedAt && Date.now() - inv!.remindedAt.getTime() < 20 * 3_600_000) throw new CrmError(409, 'A reminder went out less than a day ago.');
  }
  if (!(await sharedRateLimit(`crm-doc:${a.orgId}`, { maxRequests: 200, windowMs: 3_600_000 })).ok) throw new CrmError(429, 'Too many documents sent this hour. Try again later.');
  const biz = d.doc.business, money = (v: string) => showMoney(v, d.doc.currency), word = kind === 'invoice' ? 'invoice' : kind === 'credit' ? 'credit note' : d.state === 'refund' ? 'refund receipt' : d.state === 'reversal' ? 'reversal record' : 'receipt';
  let sentTo: string;
  if (p.via === 'whatsapp') {
    // Only into a conversation with this same customer, and through the same reply path (and its rules) as any other message from the team.
    const c = d.sale.contactId ? await prisma.crmConversation.findFirst({ where: { orgId: a.orgId, contactId: d.sale.contactId, channel: 'whatsapp', status: 'open', ...(p.conversationId ? { id: String(p.conversationId) } : {}) }, orderBy: { lastVisitorAt: 'desc' }, select: { id: true } }) : null;
    if (!c) throw new CrmError(409, 'This customer has no open WhatsApp conversation. Email it, or download the PDF.');
    const { staffReply } = await import('../core/conversations');
    await staffReply(a, c.id, undefined, undefined, { bytes: await d.pdf(), mime: 'application/pdf', name: `${d.number}.pdf`, caption: remind ? `Reminder: ${money(d.sale.outstanding.toFixed())} is due on invoice ${d.number}.` : `Your ${word} ${d.number} from ${biz.name}` });
    sentTo = 'WhatsApp';
  } else {
    const to = normEmail(p.to || d.sale.customerEmail);
    if (!to) throw new CrmError(400, 'Add an email address for this customer first.');
    if (!canMail()) throw new CrmError(503, 'Email is not set up on this server. Download the PDF instead.');
    const org = await prisma.organization.findUnique({ where: { id: a.orgId }, select: { createdById: true } });
    const ok = await checkRecipient(org?.createdById ?? a.userId, { email: to, orgId: a.orgId });
    if (!ok.allowed) throw new CrmError(ok.status === 503 ? 503 : 409, ok.status === 503 ? 'Could not check this address just now. Please try again.' : 'This person asked not to be emailed. Download the PDF and hand it over another way.');
    const mb = await loadOrgMailbox(a.orgId).catch(() => null), replyTo = biz.email || mb?.replyTo || mb?.fromAddress, clean = biz.name.replace(/["\r\n<>]/g, ' ').trim();
    const due = inv?.dueAt ? new Intl.DateTimeFormat('en-GB', { timeZone: d.doc.timezone, day: 'numeric', month: 'long', year: 'numeric' }).format(inv.dueAt) : '', owed = d.sale.outstanding.toFixed(), owes = minor(owed, 3) > BigInt(0);
    const note = typeof p.message === 'string' ? p.message.trim().slice(0, 1000) : '';
    const lines = [`Hello ${d.doc.customer.name},`, note, kind === 'invoice'
      ? (remind ? `This is a reminder about invoice ${d.number}. ${money(owed)} is still to be paid${due ? `; it ${inv!.dueAt! < new Date() ? 'was' : 'is'} due on ${due}` : ''}.` : `Your invoice ${d.number} for ${money(d.doc.total)} is attached.${owes && due ? ` ${money(owed)} is due by ${due}.` : ''}`)
      : `Your ${word} ${d.number} for ${money((d.doc.credit ?? d.doc.payment!).amount)} is attached.${d.doc.credit ? ` It lowers what you owe on invoice ${d.doc.credit.invoice}.` : ''}`, kind === 'invoice' && owes && biz.paymentInstructions ? `How to pay:\n${biz.paymentInstructions}` : ''];
    try {
      await createTransporter().sendMail({
        from: fromLine(clean), to, ...(replyTo ? { replyTo } : {}),
        subject: `${remind ? 'Reminder: invoice' : word[0].toUpperCase() + word.slice(1)} ${d.number} from ${clean}`, html: wrap(remind ? 'Payment reminder' : `${word[0].toUpperCase() + word.slice(1)} ${d.number}`, lines, replyTo ? `Sent for ${biz.name}. Reply to this email to reach them.` : `Sent for ${biz.name}.`),
        attachments: [{ filename: `${d.number}.pdf`, content: Buffer.from(await d.pdf()), contentType: 'application/pdf' }],
      });
    } catch { throw new CrmError(502, 'The email could not be sent. Nothing was sent; please try again.'); }
    sentTo = to;
  }
  const now = new Date();
  if (kind === 'invoice') await prisma.crmInvoice.update({ where: { id }, data: remind ? { remindedAt: now, reminders: { increment: 1 } } : { sentAt: now, sentTo: sentTo.slice(0, 190) } });
  else if (kind === 'credit') await prisma.crmCreditNote.update({ where: { id }, data: { sentAt: now, sentTo: sentTo.slice(0, 190) } });
  else await prisma.crmReceipt.update({ where: { id }, data: { sentAt: now, sentTo: sentTo.slice(0, 190) } });
  await audit(prisma, a, remind ? 'crm.invoice.reminded' : `crm.${kind}.sent`, { type: `crm_${kind}`, id, name: d.number! }, { meta: { via: p.via === 'whatsapp' ? 'whatsapp' : 'email' } });
  if (d.sale.contactId && p.via !== 'whatsapp') await logInteraction(prisma, { orgId: a.orgId, contactId: d.sale.contactId, kind: 'email', summary: remind ? `Payment reminder sent for invoice ${d.number}` : `${word[0].toUpperCase() + word.slice(1)} ${d.number} emailed`, actorId: a.userId, refType: 'sale', refId: d.sale.id });
  return { sentTo };
}
/** SMTP_FROM may be a bare address or "Name <address>". */
const addressOf = (v?: string) => (v ? /<([^<>\s]+@[^<>\s]+)>/.exec(v)?.[1] ?? (/^[^\s<>]+@[^\s<>]+$/.test(v.trim()) ? v.trim() : undefined) : undefined);
const fromLine = (clean: string) => `"${clean}" <${addressOf(process.env.SMTP_FROM) ?? process.env.SMTP_USER ?? 'no-reply@runvax.com'}>`;

const TITLES: Record<NoticeEvent, string> = { invoice_issued: 'Your invoice', invoice_due_soon: 'Your invoice is nearly due', invoice_overdue: 'Your invoice is overdue', payment_recorded: 'Your payment is being checked', payment_confirmed: 'We received your payment', receipt_issued: 'Your receipt', payment_returned: 'About your payment', credit_issued: 'Your credit note', sale_changed: 'About your purchase' };
/** An automatic email to a customer, ready to go. Everything that can fail before sending happens here; calling what it returns is the sending itself. */
export async function noticeMail(orgId: string, m: { to: string; event: NoticeEvent; body: string; portal: string | null; paper: { kind: DocKind; id: string } | null }): Promise<() => Promise<unknown>> {
  const [biz, mb, d] = await Promise.all([businessDetails(orgId), loadOrgMailbox(orgId).catch(() => null), m.paper ? load(orgId, m.paper.kind, m.paper.id, { orgId }) : null]);
  const replyTo = biz.email || mb?.replyTo || mb?.fromAddress, clean = biz.name.replace(/["\r\n<>]/g, ' ').trim(), title = TITLES[m.event], owes = !!d && d.status === 'issued' && m.paper!.kind === 'invoice' && minor(d.sale.outstanding, 3) > BigInt(0);
  const lines = [...(d ? [`Hello ${d.doc.customer.name},`] : []), m.body, d ? 'The document is attached.' : '', owes && biz.paymentInstructions ? `How to pay:\n${biz.paymentInstructions}` : '', m.portal ? `See all your purchases, invoices and receipts: ${m.portal}` : ''];
  const attachments = d ? [{ filename: `${d.number}.pdf`, content: Buffer.from(await d.pdf()), contentType: 'application/pdf' }] : [], mailer = createTransporter();
  return () => mailer.sendMail({ from: fromLine(clean), to: m.to, ...(replyTo ? { replyTo } : {}), subject: `${title}${d?.number ? ` (${d.number})` : ''}: ${clean}`, html: wrap(title, lines, replyTo ? `Sent for ${biz.name}. Reply to this email to reach them.` : `Sent for ${biz.name}.`), attachments });
}
