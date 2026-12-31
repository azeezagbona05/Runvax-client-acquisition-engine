/**
 * Who has asked not to be emailed. EVERY sender of marketing or follow-up email asks here, so an
 * unsubscribe recorded by one part of the app (campaigns, CRM automation, a reply) stops all of them.
 *
 * It reads the existing records at send time, so opt-outs made before this existed count too.
 *
 *  - A campaign unsubscribe counts for the sender's own campaigns and for their whole organization.
 *  - A CRM unsubscribe counts for that organization.
 *  - So does having been erased from that organization's CRM.
 */
import { prisma } from '@/lib/prisma';
import { keptOut } from '@/lib/crm/core/doNotContact';

export interface OptOutScope {
  /** The account whose mailbox or campaign is sending. */
  userId?: string | null;
  /** The organization the send belongs to. Falls back to the user's own workspace. */
  orgId?: string | null;
}

/** The addresses (lower-cased) from `emails` that must not be emailed. Throws if it cannot tell, so callers refuse rather than send. */
export async function optedOutEmails(scope: OptOutScope, emails: string[]): Promise<Set<string>> {
  const wanted = Array.from(new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean)));
  if (!wanted.length || (!scope.userId && !scope.orgId)) return new Set();
  const orgId = scope.orgId
    ?? (scope.userId ? (await prisma.organization.findUnique({ where: { legacyOwnerUserId: scope.userId }, select: { id: true } }))?.id ?? null : null);

  const [leads, contacts, further, erased] = await Promise.all([
    prisma.outreachLead.findMany({
      where: {
        email: { in: wanted },
        AND: [
          { OR: [{ status: 'unsubscribed' }, { unsubscribedAt: { not: null } }] },
          { OR: [...(scope.userId ? [{ userId: scope.userId }] : []), ...(orgId ? [{ orgId }, { campaign: { orgId } }] : [])] },
        ],
      },
      select: { email: true },
    }),
    orgId ? prisma.crmContact.findMany({ where: { orgId, emailNorm: { in: wanted }, emailOptOutAt: { not: null } }, select: { emailNorm: true } }) : [],
    // A person who unsubscribed has done so for every address we know them by.
    orgId ? prisma.crmContactIdentity.findMany({ where: { orgId, kind: 'email', norm: { in: wanted }, contact: { emailOptOutAt: { not: null } } }, select: { norm: true } }) : [],
    orgId ? keptOut(orgId, wanted.map((norm) => ({ kind: 'email' as const, norm }))) : [],
  ]);
  return new Set([...leads.map((l) => l.email.toLowerCase()), ...contacts.map((c) => c.emailNorm!.toLowerCase()), ...further.map((c) => c.norm), ...erased.map((d) => d.norm)]);
}

export async function isOptedOut(scope: OptOutScope, email: string): Promise<boolean> {
  return (await optedOutEmails(scope, [email])).size > 0;
}
