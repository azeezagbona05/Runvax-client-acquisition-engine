/** The business's side of the customer portal: inviting a customer, taking access away, and answering them. */
import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { createTransporter } from '@/lib/email';
import { escapeHtml } from '@/lib/agents/html';
import { getAppName, getAppUrl } from '@/lib/url';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { sharedRateLimit } from '@/lib/sharedLimit';
import { CrmError, logInteraction, maySeeContact, type Actor } from '../core/service';
import { cleanText } from '../core/normalize';
import { may, need } from '../sales/route';
import { audit } from '../sales/sales';
import { businessDetails } from '../sales/settings';

export const INVITE_DAYS = 7;
export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
export type PortalState = 'not_invited' | 'invited' | 'accepted' | 'expired' | 'revoked';
export const canMail = () => !!(process.env.RESEND_API_KEY || process.env.SMTP_HOST);

async function contactOf(a: Actor, id: string) {
  const c = await prisma.crmContact.findFirst({ where: { id, orgId: a.orgId, deletedAt: null }, select: { id: true, name: true, email: true, emailNorm: true } });
  if (!c || !(await maySeeContact(a, id))) throw new CrmError(404, 'Contact not found');
  return c;
}

export async function portalStatus(a: Actor, contactId: string) {
  const c = await contactOf(a, contactId);
  const [access, last, unread] = await Promise.all([
    prisma.crmPortalAccess.findMany({ where: { orgId: a.orgId, contactId }, orderBy: { createdAt: 'desc' } }), prisma.crmPortalInvite.findFirst({ where: { orgId: a.orgId, contactId }, orderBy: { createdAt: 'desc' } }),
    prisma.crmPortalMessage.count({ where: { orgId: a.orgId, contactId, kind: 'message', fromStaff: false, readAt: null } }),
  ]);
  const live = access.find((x) => x.status === 'active'), now = new Date();
  const state: PortalState = live ? 'accepted' : last?.status === 'pending' ? (last.expiresAt > now ? 'invited' : 'expired') : last || access.length ? 'revoked' : 'not_invited';
  return { state, email: c.email, invitedTo: last?.email ?? null, invitedAt: last?.createdAt ?? null, expiresAt: state === 'invited' ? last!.expiresAt : null, lastSeenAt: live?.lastSeenAt ?? null, since: live?.createdAt ?? null, unread, canManage: may(a, 'portal.manage') };
}

/**
 * Sends (or sends again) the invitation. The link goes ONLY to the customer's mailbox: opening it proves they own that address, so it is never shown to the
 * team, not even when sending fails. An earlier link stops working. A customer can only be invited at the address on their record.
 */
export async function invitePortal(a: Actor, contactId: string) {
  need(a, 'portal.manage');
  const c = await contactOf(a, contactId);
  if (!c.emailNorm) throw new CrmError(409, 'Add an email address for this customer first.');
  if (!canMail()) throw new CrmError(503, 'Email is not set up on this server, so invitations cannot be sent.');
  const same = await prisma.crmPortalAccess.findFirst({ where: { orgId: a.orgId, contactId, status: 'active' }, select: { userId: true } });
  if (same) throw new CrmError(409, 'This customer already uses the portal.');
  const org = await prisma.organization.findUnique({ where: { id: a.orgId }, select: { createdById: true } }), ok = await checkRecipient(org?.createdById ?? a.userId, { email: c.emailNorm, orgId: a.orgId });
  if (!ok.allowed) throw new CrmError(ok.status === 503 ? 503 : 409, ok.status === 503 ? 'Could not check this address just now. Please try again.' : 'This person asked not to be emailed, so they cannot be invited.');
  for (const [k, n] of [[`portal-invite:${a.orgId}`, 200], [`portal-invite:${a.orgId}:${c.emailNorm}`, 5]] as const) if (!(await sharedRateLimit(k, { maxRequests: n, windowMs: 86_400_000 })).ok) throw new CrmError(429, 'Too many invitations today. Try again tomorrow.');
  const token = crypto.randomBytes(32).toString('base64url'), biz = await businessDetails(a.orgId), liveKey = `${a.orgId}:${contactId}`.slice(0, 120);
  const inv = await prisma.$transaction(async (tx) => {
    await tx.crmPortalInvite.updateMany({ where: { orgId: a.orgId, contactId, status: 'pending' }, data: { status: 'revoked', liveKey: null } });
    const row = await tx.crmPortalInvite.create({ data: { orgId: a.orgId, contactId, email: c.emailNorm!, tokenHash: hashToken(token), liveKey, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000), invitedById: a.userId } });
    await audit(tx, a, 'crm.portal.invited', { type: 'crm_contact', id: contactId, name: c.name ?? 'Customer' });
    return row;
  });
  const url = `${getAppUrl()}/portal/join?token=${token}`, name = biz.name.replace(/["\r\n<>]/g, ' ').trim();
  try {
    await createTransporter().sendMail({
      from: `"${name} via ${getAppName()}" <${/<([^<>\s]+)>/.exec(process.env.SMTP_FROM ?? '')?.[1] ?? process.env.SMTP_FROM ?? process.env.SMTP_USER ?? 'no-reply@runvax.com'}>`, to: c.emailNorm, ...(biz.email ? { replyTo: biz.email } : {}), subject: `Your account with ${name}`,
      html: `<div style="font-family:system-ui,sans-serif;max-width:520px;color:#1e1b4b"><h2 style="margin:0 0 10px">Your account with ${escapeHtml(biz.name)}</h2><p>${c.name ? `Hello ${escapeHtml(c.name)}, ` : ''}${escapeHtml(biz.name)} has opened an online account for you. You can see your purchases, invoices, receipts and appointments there, and write to them.</p><p style="margin:16px 0"><a href="${escapeHtml(url)}" style="background:#6d28d9;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none">Open my account</a></p><p style="color:#64748b;font-size:12px">This link is only for you. It works once, for ${INVITE_DAYS} days. If you do not know ${escapeHtml(biz.name)}, you can ignore this email.</p></div>`,
    });
  } catch {
    await prisma.crmPortalInvite.update({ where: { id: inv.id }, data: { status: 'revoked', liveKey: null } });
    throw new CrmError(502, 'The invitation could not be sent. Please try again.');
  }
  await logInteraction(prisma, { orgId: a.orgId, contactId, kind: 'system', summary: 'Invited to the customer portal', actorId: a.userId });
  return portalStatus(a, contactId);
}

/** Takes effect on their next click: every portal request checks the access row. Their own sign-in, and other businesses', are not touched. */
export async function revokePortal(a: Actor, contactId: string) {
  need(a, 'portal.manage');
  const c = await contactOf(a, contactId), now = new Date();
  await prisma.$transaction(async (tx) => {
    const x = await tx.crmPortalAccess.updateMany({ where: { orgId: a.orgId, contactId, status: 'active' }, data: { status: 'revoked', revokedAt: now, revokedById: a.userId } });
    const i = await tx.crmPortalInvite.updateMany({ where: { orgId: a.orgId, contactId, status: 'pending' }, data: { status: 'revoked', liveKey: null } });
    if (!x.count && !i.count) throw new CrmError(409, 'There is no portal access to remove.');
    await audit(tx, a, 'crm.portal.revoked', { type: 'crm_contact', id: contactId, name: c.name ?? 'Customer' });
  });
  return portalStatus(a, contactId);
}

export async function staffMessages(a: Actor, contactId: string) {
  await contactOf(a, contactId);
  const rows = await prisma.crmPortalMessage.findMany({ where: { orgId: a.orgId, contactId, kind: 'message' }, orderBy: { createdAt: 'desc' }, take: 100 });
  const { names } = await import('../sales/sales');
  if (may(a, 'portal.manage')) await prisma.crmPortalMessage.updateMany({ where: { orgId: a.orgId, contactId, kind: 'message', fromStaff: false, readAt: null }, data: { readAt: new Date() } });
  return { canWrite: may(a, 'portal.manage'), people: await names(a.orgId, rows.filter((r) => r.fromStaff).map((r) => r.fromUserId)), messages: rows.reverse().map((r) => ({ id: r.id, fromStaff: r.fromStaff, by: r.fromStaff ? r.fromUserId : null, body: r.body, at: r.createdAt, read: !!r.readAt })) };
}
export async function staffWrite(a: Actor, contactId: string, textIn: unknown) {
  need(a, 'portal.manage');
  const c = await contactOf(a, contactId), text = cleanText(textIn, 4000); if (!text) throw new CrmError(400, 'Write a message first.');
  if (!(await prisma.crmPortalAccess.count({ where: { orgId: a.orgId, contactId, status: 'active' } }))) throw new CrmError(409, 'This customer does not use the portal yet. Invite them first.');
  const waiting = await prisma.crmPortalMessage.count({ where: { orgId: a.orgId, contactId, kind: 'message', fromStaff: true, readAt: null, createdAt: { gt: new Date(Date.now() - 3_600_000) } } });
  const m = await prisma.crmPortalMessage.create({ data: { orgId: a.orgId, contactId, fromStaff: true, fromUserId: a.userId, body: text } });
  await logInteraction(prisma, { orgId: a.orgId, contactId, kind: 'message', summary: `Portal message sent: ${text.slice(0, 160)}`, actorId: a.userId });
  if (!waiting && c.emailNorm && canMail()) void tell(a, c.emailNorm).catch(() => null); // one email for a run of messages, not one each
  return { id: m.id };
}
async function tell(a: Actor, to: string) {
  const org = await prisma.organization.findUnique({ where: { id: a.orgId }, select: { createdById: true } });
  if (!(await checkRecipient(org?.createdById ?? a.userId, { email: to, orgId: a.orgId })).allowed) return;
  const biz = (await businessDetails(a.orgId)).name.replace(/["\r\n<>]/g, ' ').trim(), url = `${getAppUrl()}/portal`;
  await createTransporter().sendMail({ from: `"${biz} via ${getAppName()}" <${/<([^<>\s]+)>/.exec(process.env.SMTP_FROM ?? '')?.[1] ?? process.env.SMTP_FROM ?? process.env.SMTP_USER ?? 'no-reply@runvax.com'}>`, to, subject: `New message from ${biz}`, html: `<div style="font-family:system-ui,sans-serif;max-width:520px"><p>${escapeHtml(biz)} sent you a message in your account.</p><p><a href="${escapeHtml(url)}">Read and answer it</a></p></div>` });
}
