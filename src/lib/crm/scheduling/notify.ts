import { prisma } from '@/lib/prisma';
import { createTransporter } from '@/lib/email';
import { escapeHtml } from '@/lib/agents/html';
import { getAppName } from '@/lib/url';
import { getSettings } from './service';
import { manageUrl } from './manage';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { loadOrgMailbox } from '@/lib/org/integrations';

/** Whether RUNVAX can send appointment email at all. */
export const canSend = () => !!(process.env.RESEND_API_KEY || process.env.SMTP_HOST);
const from = () => `"${getAppName()}" <${process.env.SMTP_FROM ?? process.env.SMTP_USER ?? 'no-reply@runvax.com'}>`;

export const when = (d: Date, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);

async function ctx(id: string) {
  const a = await prisma.crmAppointment.findUnique({ where: { id } });
  if (!a || !a.startsAt) return null;
  const [org, contact, staff, settings] = await Promise.all([
    prisma.organization.findUnique({ where: { id: a.orgId }, select: { name: true, createdById: true } }),
    prisma.crmContact.findUnique({ where: { id: a.contactId }, select: { name: true, email: true } }),
    a.staffId ? prisma.crmStaff.findUnique({ where: { id: a.staffId }, select: { name: true, email: true, userId: true } }) : null,
    getSettings(a.orgId),
  ]);
  const staffEmail = staff?.email ?? (staff?.userId ? (await prisma.user.findUnique({ where: { id: staff.userId }, select: { email: true } }))?.email : null) ?? null;
  // The guard needs an account to check against: the creator, else an owner of the organization.
  const ownerId = org?.createdById ?? (await prisma.membership.findFirst({ where: { orgId: a.orgId, role: 'owner', status: 'active' }, select: { userId: true } }))?.userId ?? null;
  // Appointment mail leaves from RUNVAX's own address, so a customer's reply must be pointed at the business.
  const mb = await loadOrgMailbox(a.orgId).catch(() => null);
  return { replyTo: mb ? mb.replyTo ?? mb.fromAddress : undefined, a, org: org ? { ...org, createdById: ownerId } : org, contact, staff, staffEmail, tz: settings.timezone, startsAt: a.startsAt };
}

/** Mail to the customer goes through the same recipient guard as every other outbound route: suppressed or engine-owned addresses are never mailed. */
const sendCustomer = async (ownerId: string | null | undefined, to: string | null | undefined, subject: string, html: string, replyTo?: string) => {
  if (!to || !ownerId) return false;
  const v = await checkRecipient(ownerId, { email: to });
  if (!v.allowed) return false;
  return send(to, subject, html, replyTo);
};
const send = async (to: string | null | undefined, subject: string, html: string, replyTo?: string) => {
  if (!to || !canSend()) return false;
  try { await createTransporter().sendMail({ from: from(), to, subject, html, ...(replyTo ? { replyTo } : {}) }); return true; } catch { return false; }
};
const wrap = (title: string, lines: string[], link?: string) => `<div style="font-family:system-ui,sans-serif;max-width:520px"><h2 style="margin:0 0 10px">${escapeHtml(title)}</h2>${lines.map((l) => `<p style="margin:6px 0">${escapeHtml(l)}</p>`).join('')}${link ? `<p style="margin:14px 0 6px"><a href="${escapeHtml(link)}">Change or cancel this appointment</a></p>` : ''}</div>`;

/** Customer confirmation or "we received your request", plus a heads-up to the staff member. Best effort: a mail failure never affects the booking. */
export async function notifyBooked(id: string) {
  const c = await ctx(id); if (!c) return;
  const biz = c.org?.name ?? 'the team', t = when(c.startsAt, c.tz), svc = c.a.serviceName ?? 'appointment';
  const confirmed = c.a.status === 'confirmed';
  await sendCustomer(c.org?.createdById, c.contact?.email, confirmed ? `Your appointment is confirmed: ${t}` : `We received your appointment request: ${t}`, wrap(confirmed ? 'Your appointment is confirmed' : 'We received your request', [`${svc}${c.staff ? ` with ${c.staff.name}` : ''}`, t, confirmed ? `See you then. ${c.replyTo ? `If you need to change it, just reply to this email or contact ${biz}.` : `If you need to change it, contact ${biz}.`}` : `${biz} will confirm shortly. You will get another email once it is confirmed.`], manageUrl(c.a)), c.replyTo);
  await send(c.staffEmail, `${confirmed ? 'New appointment' : 'Appointment to confirm'}: ${c.contact?.name ?? 'a customer'}, ${t}`, wrap(confirmed ? 'New appointment booked' : 'Please confirm this appointment', [`${c.contact?.name ?? 'A customer'} · ${svc}`, t, c.a.source === 'ai_receptionist' ? 'Booked by the AI Receptionist.' : '']));
}
export async function notifyConfirmed(id: string) {
  const c = await ctx(id); if (!c) return;
  await sendCustomer(c.org?.createdById, c.contact?.email, `Your appointment is confirmed: ${when(c.startsAt, c.tz)}`, wrap('Your appointment is confirmed', [`${c.a.serviceName ?? 'Appointment'}${c.staff ? ` with ${c.staff.name}` : ''}`, when(c.startsAt, c.tz)], manageUrl(c.a)), c.replyTo);
}
export async function notifyCancelled(id: string) {
  const c = await ctx(id); if (!c) return;
  const t = when(c.startsAt, c.tz);
  await sendCustomer(c.org?.createdById, c.contact?.email, `Your appointment on ${t} was cancelled`, wrap('Appointment cancelled', [`${c.a.serviceName ?? 'Appointment'} on ${t} has been cancelled.`, 'Contact us any time to book another time.']), c.replyTo);
  await send(c.staffEmail, `Cancelled: ${c.contact?.name ?? 'customer'}, ${t}`, wrap('Appointment cancelled', [`${c.contact?.name ?? 'A customer'} · ${c.a.serviceName ?? ''}`, t, c.a.cancelReason ?? '']));
}
export async function notifyRescheduled(id: string) {
  const c = await ctx(id); if (!c) return;
  const t = when(c.startsAt, c.tz);
  const sure = c.a.status === 'confirmed';
  await sendCustomer(c.org?.createdById, c.contact?.email, sure ? `Your appointment moved to ${t}` : `We received your new time: ${t}`, wrap(sure ? 'Appointment rescheduled' : 'We received your new time', [`${c.a.serviceName ?? 'Appointment'}${c.staff ? ` with ${c.staff.name}` : ''}`, `New time: ${t}`, sure ? '' : `${c.org?.name ?? 'The team'} will confirm it shortly.`].filter(Boolean), manageUrl(c.a)), c.replyTo);
  await send(c.staffEmail, `Rescheduled: ${c.contact?.name ?? 'customer'}, now ${t}`, wrap(sure ? 'Appointment rescheduled' : 'Please confirm this new time', [`${c.contact?.name ?? 'A customer'} · ${c.a.serviceName ?? ''}`, `New time: ${t}`]));
}

/** Reminders for confirmed appointments that start within each organization's reminder window and have not been reminded. Marks each as sent only when an email went out. */
/** `until` (ms) stops it starting another email; the rest go in the next pass, soonest appointment first. */
export async function sendDueReminders(now = new Date(), cap = 200, until = Infinity): Promise<{ sent: number; skipped: number }> {
  const horizon = new Date(now.getTime() + 72 * 3_600_000);
  const due = await prisma.crmAppointment.findMany({ where: { status: 'confirmed', reminderSentAt: null, startsAt: { gt: now, lt: horizon } }, orderBy: { startsAt: 'asc' }, take: cap });
  let sent = 0, skipped = 0;
  const cache = new Map<string, number>();
  for (const a of due) {
    if (Date.now() > until) break;
    if (!cache.has(a.orgId)) cache.set(a.orgId, (await getSettings(a.orgId)).reminderHoursBefore);
    if (a.startsAt!.getTime() - now.getTime() > cache.get(a.orgId)! * 3_600_000) { skipped++; continue; }
    const c = await ctx(a.id);
    const ok = await sendCustomer(c?.org?.createdById, c?.contact?.email, `Reminder: your appointment on ${c ? when(c.startsAt, c.tz) : ''}`, wrap('Appointment reminder', [`${a.serviceName ?? 'Appointment'}${c?.staff ? ` with ${c.staff.name}` : ''}`, c ? when(c.startsAt, c.tz) : '', c?.replyTo ? 'Reply to this email if you need to change it.' : `Contact ${c?.org?.name ?? 'us'} if you need to change it.`], manageUrl(a)), c?.replyTo);
    if (ok) { await prisma.crmAppointment.update({ where: { id: a.id }, data: { reminderSentAt: new Date() } }); sent++; } else skipped++;
  }
  return { sent, skipped };
}
