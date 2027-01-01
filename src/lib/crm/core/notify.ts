/**
 * Tells team members about work that is theirs: shown under the bell, and by email to those who ask for it.
 * Telling never breaks the thing it is about, and nobody is told the same thing twice (the key decides).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { createTransporter } from '@/lib/email';
import { escapeHtml } from '@/lib/agents/html';
import { getAppName, getAppUrl } from '@/lib/url';
import type { Actor } from './service';

export const NOTICE_KINDS = {
  assigned: 'Work is assigned to me',
  handover: 'A customer asks for a person',
  appointment: 'A customer asks for or books an appointment',
  task_due: 'A task of mine is due',
  automation: 'An automation is set to tell me',
  sale: 'Something happens to a sale of mine: confirmed, paid or overdue',
  portal: 'A customer writes to us in the portal',
} as const;
export type NoticeKind = keyof typeof NOTICE_KINDS;
const KINDS = Object.keys(NOTICE_KINDS) as NoticeKind[];
const kindsIn = (v: unknown) => KINDS.filter((k) => Array.isArray(v) && v.includes(k));
const unique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export interface Notice { kind: NoticeKind; title: string; body?: string | null; /** Path inside the app. */ href: string; key: string; /** Whoever did it is not told about it. */ actorId?: string | null }

/** Returns how many people were newly told. */
export async function notify(orgId: string, to: (string | null | undefined)[], n: Notice): Promise<number> {
  try {
    const ids = Array.from(new Set(to.filter((x): x is string => !!x && x !== n.actorId)));
    if (!ids.length) return 0;
    const [people, prefs] = await Promise.all([
      prisma.membership.findMany({ where: { orgId, userId: { in: ids }, status: 'active' }, select: { userId: true, user: { select: { email: true } } } }),
      prisma.crmNotificationPref.findMany({ where: { orgId, userId: { in: ids } } }),
    ]);
    const pref = new Map(prefs.map((p) => [p.userId, p]));
    let told = 0;
    for (const p of people) {
      const mine = pref.get(p.userId);
      if (kindsIn(mine?.muted).includes(n.kind)) continue;
      let id: string;
      try { id = (await prisma.crmNotification.create({ data: { orgId, userId: p.userId, kind: n.kind, title: n.title.slice(0, 200), body: n.body?.slice(0, 300) || null, href: n.href.slice(0, 200), dedupeKey: n.key.slice(0, 120) } })).id; }
      catch (e) { if (unique(e)) continue; throw e; }
      told++;
      if (kindsIn(mine?.email).includes(n.kind) && p.user.email && (await mail(p.user.email, n))) await prisma.crmNotification.update({ where: { id }, data: { emailedAt: new Date() } });
    }
    return told;
  } catch (e) { console.error('[crm-notify]', e instanceof Error ? e.message.slice(0, 160) : 'error'); return 0; }
}

async function mail(to: string, n: Notice): Promise<boolean> {
  if (!(process.env.RESEND_API_KEY || process.env.SMTP_HOST)) return false;
  const link = `${getAppUrl()}${n.href}`;
  try {
    await createTransporter().sendMail({
      from: `"${getAppName()}" <${process.env.SMTP_FROM ?? process.env.SMTP_USER ?? 'no-reply@runvax.com'}>`, to, subject: n.title.replace(/[\r\n]+/g, ' '),
      text: `${n.title}\n${n.body ?? ''}\n\nOpen it: ${link}\n\nChoose what you are emailed about: ${getAppUrl()}/crm/notifications`,
      html: `<p><strong>${escapeHtml(n.title)}</strong></p>${n.body ? `<p>${escapeHtml(n.body)}</p>` : ''}<p><a href="${escapeHtml(link)}">Open it</a></p><p style="color:#64748b;font-size:12px"><a href="${getAppUrl()}/crm/notifications">Choose what you are emailed about</a></p>`,
    });
    return true;
  } catch { return false; }
}

export const managersOf = async (orgId: string) => (await prisma.membership.findMany({ where: { orgId, status: 'active', role: { in: ['owner', 'admin', 'manager'] } }, select: { userId: true } })).map((m) => m.userId);

/** The first of these people who is still on the team and can work with customers; when there is nobody, everyone who runs the team. */
export async function whoFor(orgId: string, ...inOrder: (string | null | undefined)[]): Promise<string[]> {
  const ids = inOrder.filter((x): x is string => !!x);
  if (ids.length) {
    const here = new Set((await prisma.membership.findMany({ where: { orgId, userId: { in: ids }, status: 'active', role: { not: 'viewer' } }, select: { userId: true } })).map((m) => m.userId));
    const first = ids.find((id) => here.has(id));
    if (first) return [first];
  }
  return managersOf(orgId);
}

/** Someone was given something. The key carries the moment, so being given it again later is news again. */
export const notifyAssigned = (orgId: string, to: string | null | undefined, actorId: string | null, what: { id: string; label: string; href: string; at?: Date }) =>
  notify(orgId, [to], { kind: 'assigned', title: `Assigned to you: ${what.label}`, href: what.href, key: `assigned:${what.id}:${(what.at ?? new Date()).getTime()}`, actorId });

// ── The person's own list ────────────────────────────────────────────────────────────────────────────────────────────

const own = (a: Actor) => ({ orgId: a.orgId, userId: a.userId });

export async function myNotifications(a: Actor, limit = 50) {
  const [items, unread, pref] = await Promise.all([
    prisma.crmNotification.findMany({ where: own(a), orderBy: { createdAt: 'desc' }, take: Math.min(100, Math.max(1, limit)), select: { id: true, kind: true, title: true, body: true, href: true, readAt: true, createdAt: true } }),
    prisma.crmNotification.count({ where: { ...own(a), readAt: null } }),
    prisma.crmNotificationPref.findUnique({ where: { orgId_userId: own(a) } }),
  ]);
  const muted = kindsIn(pref?.muted), email = kindsIn(pref?.email);
  return { items, unread, settings: KINDS.map((kind) => ({ kind, label: NOTICE_KINDS[kind], on: !muted.includes(kind), email: email.includes(kind) })) };
}

/** Marks these as read, or everything when no ids are given. */
export async function markRead(a: Actor, ids?: string[]) {
  await prisma.crmNotification.updateMany({ where: { ...own(a), readAt: null, ...(ids ? { id: { in: ids.slice(0, 200) } } : {}) }, data: { readAt: new Date() } });
}

export async function saveNoticeSettings(a: Actor, p: { muted?: unknown; email?: unknown }) {
  const data = { ...(p.muted !== undefined ? { muted: kindsIn(p.muted) } : {}), ...(p.email !== undefined ? { email: kindsIn(p.email) } : {}) };
  await prisma.crmNotificationPref.upsert({ where: { orgId_userId: own(a) }, create: { ...own(a), ...data }, update: data });
  return (await myNotifications(a, 1)).settings;
}

// ── The periodic pass ────────────────────────────────────────────────────────────────────────────────────────────────

/** Tasks that have come due since the last few passes, told to whoever they are assigned to (or who made them). Also clears old read notices. */
export async function notifyDueTasks(now = new Date(), until = Infinity): Promise<number> {
  const tasks = await prisma.crmContactTask.findMany({
    where: { doneAt: null, dueAt: { lte: now, gt: new Date(now.getTime() - 2 * 86_400_000) }, contact: { deletedAt: null } },
    orderBy: { dueAt: 'desc' }, take: 1000, select: { id: true, orgId: true, title: true, dueAt: true, assigneeId: true, createdById: true, contactId: true, contact: { select: { name: true, email: true, phone: true } } },
  });
  const keyOf = (t: { id: string; dueAt: Date | null }) => `task:${t.id}:${t.dueAt!.getTime()}`;
  const had = new Set(tasks.length ? (await prisma.crmNotification.findMany({ where: { dedupeKey: { in: tasks.map(keyOf) }, orgId: { in: Array.from(new Set(tasks.map((t) => t.orgId))) } }, select: { dedupeKey: true } })).map((x) => x.dedupeKey) : []);
  let told = 0;
  for (const t of tasks) {
    if (had.has(keyOf(t))) continue;
    if (Date.now() > until) break;
    told += await notify(t.orgId, [t.assigneeId ?? t.createdById], { kind: 'task_due', title: `Task due: ${t.title}`, body: t.contact.name || t.contact.email || t.contact.phone, href: `/crm/contacts/${t.contactId}`, key: keyOf(t) });
  }
  await prisma.crmNotification.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 90 * 86_400_000) }, readAt: { not: null } } });
  return told;
}
