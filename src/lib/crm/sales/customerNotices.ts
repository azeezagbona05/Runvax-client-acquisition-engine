/**
 * Telling customers what happened to their purchase. A message is written down in the SAME transaction as the thing it is about, so neither can exist
 * without the other, and is sent after that is saved. The key allows each message once per channel, however often a request is repeated.
 * "Sent" means the mail or messaging service accepted it. RUNVAX does not know whether it was read, and never says so.
 */
import { Prisma, type CrmCustomerNotice, type CrmSale } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { sharedRateLimit } from '@/lib/sharedLimit';
import { getAppUrl } from '@/lib/url';
import { logInteraction } from '../core/service';
import { normEmail } from '../core/normalize';
import { minor, showMoney } from './money';
import { canMail, noticesOf, type NoticeChannel, type NoticeEvent } from './noticeSettings';
import { salesSettings } from './settings';
import type { Tx } from './sales';

type RefType = 'sale' | 'invoice' | 'payment' | 'receipt' | 'credit';
export interface CustomerNotice { event: NoticeEvent; body: string; /** Where it opens in the portal. */ href: string; ref: { type: RefType; id: string }; /** What makes it this message and no other. */ key: string; /** Said on a channel only when that other event is not already said there, so one payment never brings two messages. */ unless?: NoticeEvent }

/** Call it inside the transaction, with the sale locked. */
export async function queueNotice(tx: Tx, s: Pick<CrmSale, 'id' | 'orgId' | 'contactId'>, n: CustomerNotice): Promise<void> {
  if (!s.contactId) return;
  const prefs = noticesOf(await salesSettings(s.orgId, tx)), want = (c: NoticeChannel) => prefs[n.event][c] && !(n.unless && prefs[n.unless][c]);
  const base = { orgId: s.orgId, contactId: s.contactId }, body = n.body.slice(0, 500);
  if (want('portal') && (await tx.crmPortalAccess.count({ where: { ...base, status: 'active' } }))) await tx.crmPortalMessage.createMany({ data: [{ ...base, kind: 'notice', fromStaff: true, body, href: n.href, dedupeKey: n.key.slice(0, 120) }], skipDuplicates: true });
  const rows = (['email', 'whatsapp', 'telegram'] as const).filter(want).map((channel) => ({ ...base, saleId: s.id, event: n.event, channel, refType: n.ref.type, refId: n.ref.id, body, dedupeKey: `${n.key}:${channel}`.slice(0, 160) }));
  if (rows.length) await tx.crmCustomerNotice.createMany({ data: rows, skipDuplicates: true });
}

const TRIES = 4, WAIT = [0, 5, 30, 120], STALE = 10 * 60_000, TOO_OLD = 3 * 86_400_000;
type Outcome = { status: 'sent'; to: string } | { status: 'skipped' | 'failed' | 'unsure'; reason: string } | { status: 'retry'; reason: string; /** It was not really tried. */ free?: boolean };

/** Is it still true? A reminder for an invoice that was paid in the meantime is not sent. */
async function stillTrue(n: CrmCustomerNotice): Promise<boolean> {
  if (n.refType === 'invoice') {
    const i = await prisma.crmInvoice.findFirst({ where: { id: n.refId, orgId: n.orgId }, select: { status: true, sale: { select: { outstanding: true } } } });
    return i?.status === 'issued' && (n.event === 'invoice_issued' || minor(i.sale.outstanding, 3) > BigInt(0));
  }
  if (n.event === 'payment_recorded' || n.event === 'payment_confirmed') return !!(await prisma.crmPayment.count({ where: { id: n.refId, orgId: n.orgId, status: n.event === 'payment_recorded' ? 'recorded' : 'confirmed' } }));
  if (n.event === 'receipt_issued') return !!(await prisma.crmReceipt.count({ where: { id: n.refId, orgId: n.orgId, payment: { status: 'confirmed' } } }));
  if (n.refType === 'credit') return !!(await prisma.crmCreditNote.count({ where: { id: n.refId, orgId: n.orgId, status: 'issued' } }));
  return true;
}
/** The document to attach, when there is one. */
async function paperOf(n: CrmCustomerNotice): Promise<{ kind: 'invoice' | 'receipt' | 'credit'; id: string } | null> {
  if (n.refType === 'invoice' || n.refType === 'receipt' || n.refType === 'credit') return { kind: n.refType, id: n.refId };
  const r = n.refType === 'payment' ? await prisma.crmReceipt.findUnique({ where: { paymentId: n.refId }, select: { id: true } }) : null;
  return r ? { kind: 'receipt', id: r.id } : null;
}
/** Whether a failed email certainly did not go. The server answering "no", or never being reached, is certain; a connection lost half way is not. */
export function mailFailure(e: unknown): Outcome {
  const x = (e ?? {}) as { responseCode?: number; code?: string; command?: string };
  if (x.responseCode) return x.responseCode >= 500 ? { status: 'failed', reason: 'The mail service refused this address or message.' } : { status: 'retry', reason: 'The mail service asked to try later.' };
  if (['ECONNECTION', 'ECONNREFUSED', 'EDNS', 'ENOTFOUND', 'EAUTH', 'ETLS'].includes(x.code ?? '') || (x.code && x.command === 'CONN')) return { status: 'retry', reason: 'The mail service could not be reached.' };
  return { status: 'unsure', reason: 'The connection was lost while sending, so it may or may not have gone. It is not sent again by itself.' };
}

async function deliver(n: CrmCustomerNotice): Promise<Outcome> {
  if (Date.now() - n.createdAt.getTime() > TOO_OLD) return { status: 'skipped', reason: 'It waited too long to be useful.' };
  const [c, s, org] = await Promise.all([
    prisma.crmContact.findFirst({ where: { id: n.contactId, orgId: n.orgId, deletedAt: null }, select: { email: true } }), prisma.crmSale.findFirst({ where: { id: n.saleId, orgId: n.orgId }, select: { customerEmail: true } }),
    prisma.organization.findFirst({ where: { id: n.orgId, status: 'active' }, select: { createdById: true } }),
  ]);
  if (!c || !s || !org) return { status: 'skipped', reason: 'The customer is no longer there.' };
  if (!(await stillTrue(n))) return { status: 'skipped', reason: 'It was no longer true when it was about to go.' };
  const portal = (await prisma.crmPortalAccess.count({ where: { orgId: n.orgId, contactId: n.contactId, status: 'active' } })) ? `${getAppUrl()}/portal` : null;
  if (n.channel !== 'email') {
    const { findRoute, sendMessage } = await import('../automation/messages'), ch = n.channel as 'whatsapp' | 'telegram', r = await findRoute(n.orgId, n.contactId, ch);
    if (!r.route) return { status: 'skipped', reason: { no_chat: 'They have never written to you there.', opted_out: 'They asked for no messages there.', blocked: 'They blocked your bot.', team_handling: 'Somebody on your team is talking to them there.', window_closed: 'WhatsApp allows this only within 24 hours of their last message.', not_connected: 'That channel is not connected.' }[r.why] };
    const { businessDetails } = await import('./settings'), name = (await businessDetails(n.orgId)).name;
    const out = await sendMessage(n.orgId, ch, r.route, `${name}: ${n.body}${portal ? `\n${portal}` : ''}`, null);
    return out.ok ? { status: 'sent', to: ch === 'whatsapp' ? r.route.phone ?? 'WhatsApp' : 'Telegram' } : out.unsure ? { status: 'unsure', reason: out.message } : out.retry ? { status: 'retry', reason: out.message } : { status: 'failed', reason: out.message };
  }
  const to = normEmail(c.email || s.customerEmail);
  if (!to) return { status: 'skipped', reason: 'There is no email address for this customer.' };
  if (!canMail()) return { status: 'skipped', reason: 'Email is not set up on this server.' };
  const ok = await checkRecipient(org.createdById ?? '', { email: to, orgId: n.orgId });
  if (!ok.allowed) return ok.status === 503 ? { status: 'retry', reason: 'The do-not-contact list could not be read.' } : { status: 'skipped', reason: 'They asked not to be emailed.' };
  if (!(await sharedRateLimit(`crm-doc:${n.orgId}`, { maxRequests: 200, windowMs: 3_600_000 })).ok) return { status: 'retry', reason: 'Too many messages this hour. It goes out later.', free: true };
  const { noticeMail } = await import('./documents'), paper = await paperOf(n), send = await noticeMail(n.orgId, { to, event: n.event as NoticeEvent, body: n.body, portal, paper });
  try { await send(); } catch (e) { return mailFailure(e); }
  // It has gone. Trouble with the notes about it must not make it go again.
  try {
    const sent = { where: { id: paper?.id, orgId: n.orgId, sentAt: null }, data: { sentAt: new Date(), sentTo: to.slice(0, 190) } };
    if (paper?.kind === 'invoice') await prisma.crmInvoice.updateMany(sent); else if (paper?.kind === 'receipt') await prisma.crmReceipt.updateMany(sent); else if (paper) await prisma.crmCreditNote.updateMany(sent);
    await logInteraction(prisma, { orgId: n.orgId, contactId: n.contactId, kind: 'email', summary: `Emailed automatically: ${n.body.slice(0, 160)}`, refType: 'sale', refId: n.saleId });
  } catch (e) { console.error('[crm-notice] sent, but not noted:', e instanceof Error ? e.message.slice(0, 160) : 'error'); }
  return { status: 'sent', to };
}

/** Sends what is waiting: everything for one sale straight after it is saved, or whatever is due when the periodic job calls. */
export async function sendNotices(o: { saleId?: string; until?: number; limit?: number } = {}): Promise<number> {
  const until = o.until ?? Infinity, stale = new Date(Date.now() - STALE);
  // Claimed but never finished: the server stopped half way, so nobody knows whether it went. Saying so is better than sending it twice.
  if (!o.saleId) await prisma.crmCustomerNotice.updateMany({ where: { status: 'sending', updatedAt: { lt: stale } }, data: { status: 'unsure', reason: 'Sending was interrupted, so it may or may not have gone. It is not sent again by itself.' } });
  const rows = await prisma.crmCustomerNotice.findMany({ where: { status: 'queued', nextAt: { lte: new Date() }, ...(o.saleId ? { saleId: o.saleId } : {}) }, orderBy: { nextAt: 'asc' }, take: o.limit ?? 50 });
  let sent = 0;
  for (const n of rows) {
    if (Date.now() > until) break;
    if ((await prisma.crmCustomerNotice.updateMany({ where: { id: n.id, status: 'queued' }, data: { status: 'sending', attempts: { increment: 1 } } })).count !== 1) continue; // somebody else has it
    const tries = n.attempts + 1;
    let r: Outcome;
    try { r = await deliver(n); } catch (e) { console.error('[crm-notice] could not prepare:', e instanceof Error ? e.message.slice(0, 160) : 'error'); r = { status: 'retry', reason: 'It could not be prepared.' }; } // anything thrown here came before the sending itself
    if (r.status === 'sent') sent++;
    const data: Prisma.CrmCustomerNoticeUpdateInput = r.status === 'sent' ? { status: 'sent', sentAt: new Date(), sentTo: r.to.slice(0, 190), reason: null }
      : r.status === 'retry' ? (r.free ? { status: 'queued', attempts: n.attempts, reason: r.reason, nextAt: new Date(Date.now() + 15 * 60_000) } : tries >= TRIES ? { status: 'failed', reason: r.reason } : { status: 'queued', reason: r.reason, nextAt: new Date(Date.now() + WAIT[tries] * 60_000) })
      : { status: r.status, reason: r.reason.slice(0, 300) };
    await prisma.crmCustomerNotice.update({ where: { id: n.id }, data });
    if (r.status === 'sent') await auditOrg(prisma, { orgId: n.orgId, actorType: 'system', actorLabel: 'RUNVAX', action: 'crm.notice.sent', targetType: `crm_${n.refType}`, targetId: n.refId, meta: { event: n.event, channel: n.channel }, dedupeKey: `notice:${n.id}` }).catch(() => null);
  }
  return sent;
}
/** After the save. The request waits a few seconds for it, because work left running after an answer may be stopped half way. What does not get done goes out with the periodic job. */
export async function sendAfter(saleId: string): Promise<void> {
  let t: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([sendNotices({ saleId, limit: 10 }).catch((e) => { console.error('[crm-notice] sweep failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); }), new Promise((ok) => { t = setTimeout(ok, 8_000); })]);
  clearTimeout(t);
}
export const noticeMoney = (v: Prisma.Decimal, currency: string) => showMoney(v.toFixed(), currency);
