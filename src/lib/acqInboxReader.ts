import { getConnection } from '@/lib/integrations/store';
import { openSecret } from '@/lib/integrations/crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { prisma } from '@/lib/prisma';
import { isAdminEmail } from '@/lib/adminSessionShared';
import { ingestReply, logAgent, type IngestDeps } from '@/lib/acqReplies';
import { crmMailTargets, crmSeenReplies, crmReply, crmBounce, messageRef, type CrmMailTarget } from '@/lib/crm/automation/inbox';
import { looksLikeBounce, parseBounce } from '@/lib/bounces';

const LOOKBACK_DAYS = 14;
const MAX_MESSAGES = 100;

/** Mail servers usually name the reader smtp.x → imap.x. Settings has no separate IMAP host yet. */
export const imapHostFor = (smtpHost: string): string => (/^smtp\./i.test(smtpHost) ? smtpHost.replace(/^smtp\./i, 'imap.') : smtpHost);

export interface InboxCheck { ok: true; scanned: number; replies: number; duplicates: number; bounces?: number }

/**
 * Reads the user's mailbox (same login as their outgoing mail) and files replies from their campaign
 * contacts. Only messages whose sender is a contact in one of the user's campaigns are downloaded.
 */
export async function checkInbox(userId: string, deps: IngestDeps = {}): Promise<InboxCheck | { ok: false; error: string }> {
  const s = await prisma.userSettings.findUnique({ where: { userId }, select: { smtpHost: true, smtpUser: true, smtpPass: true } });
  let imapOpts: { host: string; auth: { user: string; pass: string } | { user: string; accessToken: string } } | null = null;
  const g = await getConnection(userId, 'gmail').catch(() => null);
  if (g && g.status === 'connected') {
    const { gmailAccessToken } = await import('@/lib/integrations/providers');
    const a = await gmailAccessToken(userId);
    if (!('token' in a)) return { ok: false, error: a.message };
    imapOpts = { host: 'imap.gmail.com', auth: { user: a.email, accessToken: a.token } };
  } else if (s?.smtpHost && s.smtpUser && s.smtpPass) {
    imapOpts = { host: imapHostFor(s.smtpHost), auth: { user: s.smtpUser, pass: openSecret(s.smtpPass) ?? '' } };
  } else if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    // An administrator with no mailbox of their own reads the platform mailbox they send from (the same fallback the sender uses).
    const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (isAdminEmail(me?.email)) imapOpts = { host: imapHostFor(process.env.SMTP_HOST), auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } };
  }
  if (!imapOpts) return { ok: false, error: 'Connect your mailbox in Integrations first. Replies are read with the same login.' };
  return scanMailbox(imapOpts, { leadsWhere: { userId, campaign: { senderKind: 'personal' } }, bounceWhere: { userId }, logUserId: userId, logLabel: 'Checked your inbox' }, deps);
}

type ImapOpts = { host: string; auth: { user: string; pass: string } | { user: string; accessToken: string } };

/**
 * The shared mailbox of an organization: reads it and files replies on the contacts of campaigns that send FROM it. A reply is recorded against the
 * campaign creator (as always) and is visible to the organization through organization scope. Only that mailbox's own campaigns are matched, so one
 * organization can never claim another's replies. Answers to the CRM's automated emails, which leave from the same mailbox, are filed on the contact.
 */
export async function checkOrgInbox(orgId: string, deps: IngestDeps = {}): Promise<InboxCheck | { ok: false; error: string }> {
  const { orgMailboxLogin } = await import('@/lib/org/integrations');
  const login = await orgMailboxLogin(orgId);
  if (!login) return { ok: false, error: 'The organization mailbox is not connected.' };
  return scanMailbox({ host: imapHostFor(login.host), auth: { user: login.user, pass: login.pass } }, { leadsWhere: { campaign: { orgId, senderKind: 'org' } }, bounceWhere: { campaign: { orgId, senderKind: 'org' } }, logUserId: null, logLabel: '', crmOrgId: orgId }, deps);
}

async function scanMailbox(imapOpts: ImapOpts, scan: { leadsWhere: Record<string, unknown>; bounceWhere: Record<string, unknown>; logUserId: string | null; logLabel: string; crmOrgId?: string }, deps: IngestDeps): Promise<InboxCheck | { ok: false; error: string }> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000);
  const leads = await prisma.outreachLead.findMany({
    where: { ...scan.leadsWhere, status: { in: ['sent', 'unsubscribed'] }, sentAt: { not: null } },
    select: { id: true, email: true, sentAt: true, userId: true }, orderBy: { sentAt: 'desc' }, take: 5000,
  });
  const byEmail = new Map<string, { id: string; userId: string }>();
  for (const l of leads) if (!byEmail.has(l.email.toLowerCase())) byEmail.set(l.email.toLowerCase(), { id: l.id, userId: l.userId });
  const crmOrg = scan.crmOrgId;
  const crm: Map<string, CrmMailTarget> = crmOrg ? await crmMailTargets(crmOrg) : new Map();
  const seen = crmOrg && crm.size ? await crmSeenReplies(crmOrg, since) : new Set<string>();
  if (!byEmail.size && !crm.size) return { ok: true, scanned: 0, replies: 0, duplicates: 0, bounces: 0 };

  const client = new ImapFlow({ host: imapOpts.host, port: 993, secure: true, auth: imapOpts.auth, logger: false });
  let scanned = 0, replies = 0, duplicates = 0, bounces = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const matches: number[] = [];
      const bounceUids: number[] = [];
      for await (const m of client.fetch({ since }, { envelope: true, uid: true })) {
        scanned++;
        const from = m.envelope?.from?.[0]?.address?.toLowerCase();
        const crmNew = !!from && crm.has(from) && !(m.envelope?.messageId && seen.has(messageRef(m.envelope.messageId)));
        if (from && (byEmail.has(from) || crmNew) && matches.length < MAX_MESSAGES) matches.push(m.uid);
        else if (looksLikeBounce(from, m.envelope?.subject) && bounceUids.length < MAX_MESSAGES) bounceUids.push(m.uid);
      }
      // Delivery-failure messages: an address that does not exist is dead everywhere, so every unsent or follow-up email to it stops.
      const known = new Set([...Array.from(byEmail.keys()), ...Array.from(crm.keys())]);
      for (const uid of bounceUids) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const p = await simpleParser(msg.source);
        const dsnPart = p.attachments?.find((a) => /delivery-status/i.test(a.contentType));
        const failed = p.headers?.get('x-failed-recipients');
        const b = parseBounce({
          from: p.from?.value?.[0]?.address ?? '', subject: p.subject ?? '', text: p.text ?? '',
          dsn: dsnPart ? dsnPart.content.toString('utf8') : undefined, failedHeader: typeof failed === 'string' ? failed : undefined,
        }, known);
        if (!b?.hard) continue;
        const stopped = await prisma.outreachLead.updateMany({ where: { ...scan.bounceWhere, email: { in: b.recipients }, status: 'sent' }, data: { status: 'failed', error: `Bounced: ${b.reason}` } });
        await prisma.outreachLead.updateMany({ where: { ...scan.bounceWhere, email: { in: b.recipients }, status: 'queued' }, data: { status: 'skipped', error: `Bounced earlier: ${b.reason}` } });
        const crmStopped = crmOrg && crm.size ? await crmBounce(crmOrg, b.recipients, b.reason) : 0;
        bounces += stopped.count + crmStopped;
      }
      for (const uid of matches) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const p = await simpleParser(msg.source);
        const from = p.from?.value?.[0]?.address?.toLowerCase();
        const hit = from ? byEmail.get(from) : undefined;
        const target = from ? crm.get(from) : undefined;
        const messageId = p.messageId ?? `uid-${uid}`;
        const auto = p.headers?.get('auto-submitted');
        const mail = { messageId, subject: p.subject ?? '', text: p.text ?? '', at: p.date ?? new Date(), automatic: typeof auto === 'string' && !/^no\b/i.test(auto) };
        if (!hit) {
          if (!crmOrg || !target) continue;
          const r = await crmReply(crmOrg, target, mail);
          if (r === 'filed') replies++; else if (r === 'duplicate') duplicates++;
          continue;
        }
        // The reply belongs to whoever created the campaign (so it appears in the same places as ever); the organization's members see it through organization scope.
        const r = await ingestReply({ userId: hit.userId, leadId: hit.id, text: p.text ?? '', subject: p.subject ?? '', source: 'inbox', messageId, receivedAt: p.date ?? new Date() }, deps);
        if (r.ok) { if (r.duplicate) duplicates++; else replies++; }
        // The campaign inbox has it on the timeline already; CRM follow-ups to the same person still have to end.
        if (r.ok && !mail.automatic && crmOrg && target) await crmReply(crmOrg, target, { ...mail, filed: true });
      }
    } finally { lock.release(); }
    await client.logout();
  } catch (e) {
    try { await client.logout(); } catch { /* already closed */ }
    return { ok: false, error: `Could not read your mailbox: ${e instanceof Error ? e.message.slice(0, 160) : 'connection failed'}` };
  }
  if (scan.logUserId) await logAgent(scan.logUserId, 'reply', scan.logLabel, `${scanned} message${scanned === 1 ? '' : 's'} looked at, ${replies} new repl${replies === 1 ? 'y' : 'ies'}${bounces ? `, ${bounces} bounced address${bounces === 1 ? '' : 'es'} found and stopped` : ''}.`);
  return { ok: true, scanned, replies, duplicates, bounces };
}
