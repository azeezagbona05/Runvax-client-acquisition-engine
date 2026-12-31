import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { getAppUrl } from '@/lib/url';
import { logInteraction } from '../core/service';
import { contactByIdentity } from '../core/identities';
import { stopChannelRuns } from './messages';
import { letBackIn } from '../core/doNotContact';

function secret(): string {
  const s = process.env.NEXTAUTH_SECRET || process.env.CRON_SECRET;
  if (!s) throw new Error('NEXTAUTH_SECRET is required to sign unsubscribe links');
  return s;
}
/** Signed per contact AND organization, so a link can only unsubscribe the one person from the one business that sent it. */
export const unsubToken = (orgId: string, contactId: string) => crypto.createHmac('sha256', secret()).update(`crm-unsub:${orgId}:${contactId}`).digest('hex').slice(0, 40);
export function verifyUnsub(orgId: string, contactId: string, token: string): boolean {
  try { const a = Buffer.from(unsubToken(orgId, contactId)), b = Buffer.from(token); return a.length === b.length && crypto.timingSafeEqual(a, b); } catch { return false; }
}
export const unsubUrl = (orgId: string, contactId: string) => `${getAppUrl()}/api/unsubscribe/crm?o=${encodeURIComponent(orgId)}&c=${encodeURIComponent(contactId)}&t=${unsubToken(orgId, contactId)}`;

/** An address unsubscribed somewhere else: mark the matching CRM contact in that organization (or the sender's own workspace). */
export async function optOutContacts(sender: { userId: string; orgId: string | null }, email: string): Promise<void> {
  const orgId = sender.orgId ?? (await prisma.organization.findUnique({ where: { legacyOwnerUserId: sender.userId }, select: { id: true } }))?.id;
  if (!orgId) return;
  const c = await contactByIdentity(orgId, 'email', email.trim().toLowerCase());
  if (c) await setEmailOptOut(orgId, c.id, true, null, 'link');
}

/**
 * Opt a contact out of (or back into) automated email. Opting out ends every open automation that emails them and skips every email not yet sent, immediately.
 * A customer who unsubscribes themselves is left alone on every channel; when staff record it, only email is changed.
 */
export async function setEmailOptOut(orgId: string, contactId: string, optedOut: boolean, actorId: string | null, via: 'link' | 'staff' | 'reply'): Promise<boolean> {
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId }, select: { id: true, emailOptOutAt: true, emailNorm: true } });
  if (!c) return false;
  if (optedOut) {
    if (!c.emailOptOutAt) await prisma.crmContact.update({ where: { id: c.id }, data: { emailOptOutAt: new Date() } });
    await stopChannelRuns(orgId, contactId, 'email');
    if (via !== 'staff') {
      const now = new Date();
      for (const channel of ['whatsapp', 'telegram'] as const) {
        const col = `${channel}OptOutAt` as const;
        await prisma.crmContact.updateMany({ where: { id: contactId, orgId, [col]: null }, data: { [col]: now } });
        await stopChannelRuns(orgId, contactId, channel);
      }
    }
    if (!c.emailOptOutAt) await logInteraction(prisma, { orgId, contactId, kind: 'optout', summary: via === 'link' ? 'Unsubscribed from automated email using the link in an email.' : via === 'reply' ? 'Asked in a reply not to be emailed again. Automated email has stopped.' : 'Marked as unsubscribed from automated email by your team.', actorId });
  } else {
    // "Switch back on" must also lift the campaign unsubscribe in this organization, or nothing could be sent. Those leads are not resumed.
    await letBackIn(orgId, contactId, 'email');
    const lifted = c.emailNorm
      ? (await prisma.outreachLead.updateMany({ where: { orgId, email: c.emailNorm, OR: [{ status: 'unsubscribed' }, { unsubscribedAt: { not: null } }] }, data: { status: 'skipped', unsubscribedAt: null, error: 'Opted back in by your team' } })).count
      : 0;
    if (!c.emailOptOutAt && !lifted) return true;
    await prisma.crmContact.update({ where: { id: c.id }, data: { emailOptOutAt: null } });
    await logInteraction(prisma, { orgId, contactId, kind: 'optout', summary: 'Automated email was switched back on by your team (the customer asked to be contacted again).', actorId });
  }
  return true;
}
