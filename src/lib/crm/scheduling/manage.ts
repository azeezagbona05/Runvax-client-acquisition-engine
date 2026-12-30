import crypto from 'node:crypto';
import { getAppUrl } from '@/lib/url';

/** The private link a customer uses to move or cancel ONE appointment. Signed, so it cannot be guessed or changed to point at another. */
function secret(): string {
  const s = process.env.NEXTAUTH_SECRET || process.env.CRON_SECRET;
  if (!s) throw new Error('NEXTAUTH_SECRET is required to sign appointment links');
  return s;
}
const sign = (id: string) => crypto.createHmac('sha256', secret()).update(`crm-appointment:${id}`).digest('hex').slice(0, 40);
export const manageToken = (id: string) => `${id}.${sign(id)}`;

/** The appointment a link is for, or null when it was not made here. */
export function openToken(token: unknown): string | null {
  const m = typeof token === 'string' && token.length <= 90 ? token.match(/^([a-z0-9]{10,40})\.([a-f0-9]{40})$/i) : null;
  if (!m) return null;
  const a = Buffer.from(sign(m[1])), b = Buffer.from(m[2].toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? m[1] : null;
}
export const manageUrl = (a: { id: string }) => `${getAppUrl()}/book/manage/${manageToken(a.id)}`;
