/** Which messages a customer gets about their purchases, and how. Each organization decides; until it does, they only appear in the customer portal. */
import type { CrmSalesSettings } from '@prisma/client';

export const NOTICE_EVENTS = {
  invoice_issued: 'An invoice is issued', invoice_due_soon: 'An invoice is nearly due', invoice_overdue: 'An invoice is overdue',
  payment_recorded: 'A payment is noted and being checked', payment_confirmed: 'A payment is confirmed', receipt_issued: 'A receipt is ready',
  payment_returned: 'A payment is refunded or corrected', credit_issued: 'A credit note is issued', sale_changed: 'A confirmed sale is changed or cancelled',
} as const;
export type NoticeEvent = keyof typeof NOTICE_EVENTS;
export const NOTICE_CHANNELS = ['portal', 'email', 'whatsapp', 'telegram'] as const;
export type NoticeChannel = (typeof NOTICE_CHANNELS)[number];
export type NoticePrefs = Record<NoticeEvent, Record<NoticeChannel, boolean>>;
const EVENTS = Object.keys(NOTICE_EVENTS) as NoticeEvent[];

export function cleanNotices(v: unknown): NoticePrefs {
  const given = (v && typeof v === 'object' ? v : {}) as Record<string, Record<string, unknown> | undefined>;
  // Anything not said keeps the cautious answer: shown in the portal, sent nowhere.
  return Object.fromEntries(EVENTS.map((e) => [e, Object.fromEntries(NOTICE_CHANNELS.map((c) => { const x = given[e]?.[c]; return [c, typeof x === 'boolean' ? x : c === 'portal']; }))])) as NoticePrefs;
}
export const noticesOf = (s: Pick<CrmSalesSettings, 'customerNotices'>) => cleanNotices(s.customerNotices);
export const canMail = () => !!(process.env.RESEND_API_KEY || process.env.SMTP_HOST);
