import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { classifyReplyRules, freshText } from '@/lib/replyIntel';
import { logInteraction } from '../core/service';
import { stopReason, endRun } from './engine';
import { setEmailOptOut } from './optout';

/** How long after an automated email a message from that address still counts as an answer to it. */
const ANSWER_DAYS = 90;
const REF = 'email_reply';

/** Message-IDs can be longer than the column, so the timeline entry keeps a fingerprint. It is what makes reading the same message twice harmless. */
export const messageRef = (messageId: string) => crypto.createHash('sha1').update(messageId).digest('hex');

export interface CrmMailTarget { contactId: string; firstSentAt: Date }

/** Everyone this organization's automations have emailed lately, by address. */
export async function crmMailTargets(orgId: string): Promise<Map<string, CrmMailTarget>> {
  const rows = await prisma.crmAutomationSend.findMany({
    where: { orgId, status: 'sent', sentAt: { gt: new Date(Date.now() - ANSWER_DAYS * 86_400_000) } },
    select: { toEmail: true, contactId: true, sentAt: true }, orderBy: { sentAt: 'desc' }, take: 5000,
  });
  const out = new Map<string, CrmMailTarget>();
  for (const r of rows) {
    const k = r.toEmail.toLowerCase(), had = out.get(k);
    if (!had) out.set(k, { contactId: r.contactId, firstSentAt: r.sentAt! });
    else if (r.sentAt! < had.firstSentAt) had.firstSentAt = r.sentAt!;
  }
  return out;
}

/** The replies already on this organization's timelines, so they are not downloaded again. */
export async function crmSeenReplies(orgId: string, since: Date): Promise<Set<string>> {
  const rows = await prisma.crmInteraction.findMany({ where: { orgId, refType: REF, createdAt: { gte: since } }, select: { refId: true } });
  return new Set(rows.map((r) => r.refId).filter((x): x is string => !!x));
}

const endAnswered = async (orgId: string, contactId: string) => {
  const runs = await prisma.crmAutomationRun.findMany({ where: { orgId, contactId, status: { in: ['active', 'paused'] } }, include: { automation: { select: { stopOn: true, trigger: true, steps: { select: { mode: true } } } } } });
  for (const { automation, ...run } of runs) { const why = await stopReason(run, automation); if (why) await endRun(run, 'stopped', why); }
};

/**
 * A customer answered an automated email: put it on their timeline and end the follow-ups at once. `filed` means the campaign inbox has already recorded the
 * message, so only the follow-ups are left to end. An automatic out-of-office answer is noted but stops nothing.
 */
export async function crmReply(orgId: string, target: CrmMailTarget, m: { messageId: string; subject: string; text: string; at: Date; automatic?: boolean; filed?: boolean }): Promise<'filed' | 'duplicate' | 'ignored'> {
  if (m.at < target.firstSentAt) return 'ignored'; // written before we ever emailed them
  let contact = await prisma.crmContact.findFirst({ where: { id: target.contactId, orgId }, select: { id: true, mergedIntoId: true, deletedAt: true } });
  if (contact?.mergedIntoId) contact = await prisma.crmContact.findFirst({ where: { id: contact.mergedIntoId, orgId }, select: { id: true, mergedIntoId: true, deletedAt: true } });
  if (!contact || contact.deletedAt) return 'ignored';
  if (m.filed) { await endAnswered(orgId, contact.id); return 'duplicate'; }

  const refId = messageRef(m.messageId);
  if (await prisma.crmInteraction.findFirst({ where: { orgId, contactId: contact.id, refType: REF, refId }, select: { id: true } })) return 'duplicate';
  // Only a real auto-reply is let through: a person writing "I'm away until Tuesday, call me then" has answered.
  const automatic = !!m.automatic || /\b(out of (the )?office|auto-?reply|automatic reply)\b/i.test(m.subject);
  const text = freshText(m.text).trim().slice(0, 4000);
  const lead = await prisma.crmLead.findFirst({ where: { orgId, contactId: contact.id, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  await logInteraction(prisma, {
    orgId, contactId: contact.id, leadId: lead?.id, kind: automatic ? 'system' : 'reply', at: m.at > new Date() ? new Date() : m.at, refType: REF, refId, body: text || null,
    summary: automatic ? 'Automatic out-of-office answer received. Follow-ups carry on.' : `Replied by email${m.subject ? `: ${m.subject}` : ''}`,
  });
  if (automatic) return 'filed';
  // Nothing but our own quoted email, whose footer says "unsubscribe", is not somebody asking to unsubscribe.
  if (!text.includes('/api/unsubscribe') && classifyReplyRules(text).replyClass === 'unsubscribe') await setEmailOptOut(orgId, contact.id, true, null, 'reply');
  await endAnswered(orgId, contact.id);
  return 'filed';
}

/** An address does not exist: the message did not arrive, and nothing more is sent to it. Returns how many messages were marked. */
export async function crmBounce(orgId: string, recipients: string[], reason: string): Promise<number> {
  const sends = await prisma.crmAutomationSend.findMany({ where: { orgId, status: 'sent', toEmail: { in: recipients } }, orderBy: { sentAt: 'desc' }, include: { run: true } });
  const told = new Set<string>();
  for (const s of sends) {
    await prisma.crmAutomationSend.updateMany({ where: { id: s.id, status: 'sent' }, data: { status: 'failed', error: `Bounced: ${reason}`.slice(0, 300) } });
    if (['active', 'paused'].includes(s.run.status)) await endRun(s.run, 'stopped', 'bounced');
    if (told.has(s.contactId)) continue;
    told.add(s.contactId);
    if (await prisma.crmContact.findFirst({ where: { id: s.contactId, orgId }, select: { id: true } })) await logInteraction(prisma, { orgId, contactId: s.contactId, leadId: s.run.leadId, kind: 'system', summary: `An email to ${s.toEmail} could not be delivered. Check the address: automated email to it has stopped.` });
  }
  return sends.length;
}
