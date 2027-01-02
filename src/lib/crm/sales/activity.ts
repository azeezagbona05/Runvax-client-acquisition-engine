/** Everything that happened to a sale: to the sale itself and to each invoice, payment, receipt and credit note on it. Read from the audit log and the customer messages; it keeps nothing of its own. */
import { prisma } from '@/lib/prisma';
import { CrmError, type Actor } from '../core/service';
import { need } from './route';
import { names, saleScope } from './sales';
import { NOTICE_EVENTS, type NoticeEvent } from './noticeSettings';

export interface ActivityRow { id: string; at: Date; what: string; /** The document or payment it was about. */ name: string | null; who: string; detail: string | null; amount: string | null; currency: string | null }
const TYPES = ['crm_sale', 'crm_invoice', 'crm_payment', 'crm_receipt', 'crm_credit'], MAX = 300;
const CHANNEL: Record<string, string> = { email: 'email', whatsapp: 'WhatsApp', telegram: 'Telegram' };
const text = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** `invoiceId` narrows it to one invoice, its credit notes included. */
export async function saleActivity(a: Actor, saleId: string, invoiceId?: string): Promise<{ rows: ActivityRow[]; more: boolean }> {
  need(a, 'sales.view');
  const s = await prisma.crmSale.findFirst({ where: { AND: [{ id: saleId }, saleScope(a)] }, select: { id: true, currency: true, invoices: { select: { id: true } }, payments: { select: { id: true } }, receipts: { select: { id: true } }, creditNotes: { select: { id: true, invoiceId: true } } } });
  if (!s || (invoiceId && !s.invoices.some((i) => i.id === invoiceId))) throw new CrmError(404, invoiceId ? 'Invoice not found' : 'Sale not found');
  const ids = invoiceId ? [invoiceId, ...s.creditNotes.filter((c) => c.invoiceId === invoiceId).map((c) => c.id)] : [s.id, ...[s.invoices, s.payments, s.receipts, s.creditNotes].flatMap((l) => l.map((x) => x.id))];
  const [log, told] = await Promise.all([
    prisma.orgAuditLog.findMany({ where: { orgId: a.orgId, targetType: { in: TYPES }, targetId: { in: ids }, action: { not: 'crm.notice.sent' } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: MAX, select: { id: true, at: true, actorType: true, actorId: true, action: true, description: true, targetName: true, meta: true, afterState: true } }),
    prisma.crmCustomerNotice.findMany({ where: { orgId: a.orgId, saleId: s.id, ...(invoiceId ? { refId: { in: ids } } : {}) }, orderBy: { createdAt: 'desc' }, take: 100 }),
  ]);
  const who = await names(a.orgId, log.filter((l) => l.actorType === 'user').map((l) => l.actorId));
  const rows: ActivityRow[] = [
    ...log.map((l) => {
      const after = (l.afterState ?? {}) as Record<string, unknown>, meta = (l.meta ?? {}) as Record<string, unknown>;
      return { id: l.id, at: l.at, what: l.description ?? l.action, name: l.targetName, who: l.actorType === 'user' ? (l.actorId && who[l.actorId]) || 'Somebody' : l.actorType === 'customer' ? 'The customer' : 'RUNVAX',
        detail: text(meta.reason) ?? (meta.via ? `By ${meta.via === 'whatsapp' ? 'WhatsApp' : 'email'}` : l.action === 'crm.sale.status' ? text(after.status) : null), amount: text(after.amount) ?? text(after.total), currency: text(after.currency) ?? s.currency };
    }),
    ...told.map((n) => ({ id: n.id, at: n.sentAt ?? n.updatedAt, name: null, who: 'RUNVAX', amount: null, currency: null, detail: `${NOTICE_EVENTS[n.event as NoticeEvent] ?? 'A message'}${n.status === 'sent' ? `, to ${n.sentTo}` : n.reason ? `. ${n.reason}` : ''}`,
      what: `${{ queued: 'Waiting to tell the customer by', sending: 'Telling the customer by', sent: 'Told the customer by', failed: 'Could not tell the customer by', skipped: 'Did not tell the customer by', unsure: 'May not have reached the customer by' }[n.status] ?? n.status} ${CHANNEL[n.channel] ?? n.channel}` })),
  ].sort((x, y) => y.at.getTime() - x.at.getTime());
  return { rows, more: log.length === MAX };
}
