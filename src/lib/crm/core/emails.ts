/**
 * One view of the email this organization has sent: campaign recipients and automated CRM messages. Read only.
 *
 * Only what was recorded is reported. There are no delivery receipts, so nothing is ever called "delivered". Opens and clicks
 * are tracked for campaigns only. A campaign row is one person in one campaign; its follow-ups are counted within it.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { buildScope } from '@/lib/org/scope';
import { getSettings } from '../scheduling/service';
import { resolveRange } from '../metrics/range';
import { visibleContacts, type Actor, canSeeAll } from './service';
import { normEmail } from './normalize';

export const EMAIL_STATUSES = ['waiting', 'queued', 'sent', 'failed', 'bounced', 'skipped', 'opened', 'clicked', 'replied'] as const;
export type EmailStatus = 'waiting' | 'queued' | 'sent' | 'failed' | 'bounced' | 'skipped';
export interface EmailRow {
  id: string; kind: 'campaign' | 'automation'; at: Date; sentAt: Date | null; to: string; name: string | null; subject: string; from: string; href: string;
  status: EmailStatus; opened: boolean | null; clicked: boolean | null; replied: boolean | null; followUps: number; detail: string | null; contactId: string | null;
}
const CAP = 5000;

async function campaignRows(a: Actor, from: Date, to: Date): Promise<EmailRow[]> {
  const org = await prisma.organization.findUnique({ where: { id: a.orgId }, select: { kind: true, legacyOwnerUserId: true } });
  if (!org) return [];
  // The same visibility the campaign screens use, then pinned to this organization (older personal rows have no organization yet).
  const scope = buildScope(a.userId, { orgId: a.orgId, orgKind: org.kind, role: a.role });
  const mine: Prisma.OutreachLeadWhereInput[] = [{ orgId: a.orgId }, ...(org.kind === 'personal' && org.legacyOwnerUserId === a.userId ? [{ orgId: null, userId: a.userId }] : [])];
  const rows = await prisma.outreachLead.findMany({
    where: { AND: [scope.leadWhere as Prisma.OutreachLeadWhereInput, { OR: mine }, { OR: [{ sentAt: { gte: from, lt: to } }, { sentAt: null, createdAt: { gte: from, lt: to } }] }] },
    orderBy: { createdAt: 'desc' }, take: CAP,
    select: { id: true, campaignId: true, email: true, name: true, status: true, error: true, customSubject: true, sentAt: true, createdAt: true, openedAt: true, clickedAt: true, repliedAt: true, followUpsSent: true, unsubscribedAt: true, campaign: { select: { name: true, subject: true } } },
  });
  return rows.map((l) => {
    const bounced = !!l.error?.startsWith('Bounced') && l.status === 'failed';
    const status: EmailStatus = bounced ? 'bounced' : l.status === 'failed' ? 'failed' : l.sentAt ? 'sent' : l.status === 'queued' || l.status === 'sending' ? 'queued' : 'skipped';
    return {
      id: l.id, kind: 'campaign', at: l.sentAt ?? l.createdAt, sentAt: l.sentAt, to: l.email, name: l.name, subject: l.customSubject ?? l.campaign.subject,
      from: l.campaign.name, href: `/client-acquisition/campaigns/${l.campaignId}`, status, opened: !!l.openedAt, clicked: !!l.clickedAt, replied: !!l.repliedAt,
      followUps: l.followUpsSent, detail: l.error ?? (l.unsubscribedAt ? 'Unsubscribed' : null), contactId: null,
    };
  });
}

async function automationRows(a: Actor, from: Date, to: Date): Promise<EmailRow[]> {
  const visible = canSeeAll(a) ? null : (await prisma.crmContact.findMany({ where: { orgId: a.orgId, ...visibleContacts(a) }, select: { id: true } })).map((c) => c.id);
  const rows = await prisma.crmAutomationSend.findMany({
    where: { orgId: a.orgId, toEmail: { not: '' }, ...(visible ? { contactId: { in: visible } } : {}), OR: [{ sentAt: { gte: from, lt: to } }, { sentAt: null, createdAt: { gte: from, lt: to } }] },
    orderBy: { createdAt: 'desc' }, take: CAP, include: { run: { select: { automation: { select: { name: true } } } } },
  });
  return rows.map((s) => ({
    id: s.id, kind: 'automation', at: s.sentAt ?? s.createdAt, sentAt: s.status === 'sent' ? s.sentAt : null, to: s.toEmail, name: null, subject: s.subject, from: s.run.automation.name,
    href: '/crm/follow-ups', status: s.status === 'pending_approval' ? 'waiting' : s.status === 'failed' && s.error?.startsWith('Bounced') ? 'bounced' : s.status === 'sent' || s.status === 'failed' || s.status === 'skipped' ? s.status : 'queued',
    opened: null, clicked: null, replied: null, followUps: 0, detail: s.error ?? s.skipReason, contactId: s.contactId,
  }));
}

const has = (r: EmailRow, status: string) => (status === 'sent' ? !!r.sentAt : status === 'opened' ? !!r.sentAt && !!r.opened : status === 'clicked' ? !!r.clicked : status === 'replied' ? !!r.replied : r.status === status);

export function emailStats(rows: EmailRow[]) {
  const n = (s: string, list = rows) => list.filter((r) => has(r, s)).length;
  const campaign = rows.filter((r) => r.kind === 'campaign');
  return { waiting: n('waiting'), queued: n('queued'), sent: n('sent'), failed: n('failed'), bounced: n('bounced'), skipped: n('skipped'), campaignSent: n('sent', campaign), opened: n('opened'), clicked: n('clicked'), replied: n('replied') };
}

export interface EmailFilter { preset?: unknown; from?: unknown; to?: unknown; status?: string; kind?: string; q?: string }

/** Every matching row for the period, newest first, with totals that ignore the status filter so each total stays visible. */
export async function emailRows(a: Actor, f: EmailFilter) {
  const range = resolveRange(f, (await getSettings(a.orgId)).timezone);
  const [c, m] = await Promise.all([f.kind === 'automation' ? [] : campaignRows(a, range.from, range.to), f.kind === 'campaign' ? [] : automationRows(a, range.from, range.to)]);
  const q = f.q?.trim().toLowerCase();
  const all = [...c, ...m].filter((r) => !q || [r.to, r.name, r.subject, r.from].some((v) => v?.toLowerCase().includes(q))).sort((x, y) => y.at.getTime() - x.at.getTime());
  const status = EMAIL_STATUSES.find((s) => s === f.status);
  return { range, stats: emailStats(all), rows: status ? all.filter((r) => has(r, status)) : all, truncated: c.length >= CAP || m.length >= CAP };
}

export async function emailActivity(a: Actor, f: EmailFilter & { page?: number }) {
  const { range, stats, rows, truncated } = await emailRows(a, f);
  const size = 50, page = Math.max(1, Math.floor(f.page ?? 1) || 1);
  const shown = rows.slice((page - 1) * size, page * size);
  // Campaign recipients are linked to their CRM record when there is one.
  const emails = Array.from(new Set(shown.filter((r) => !r.contactId).map((r) => normEmail(r.to)).filter((x): x is string => !!x)));
  const known = emails.length ? await prisma.crmContact.findMany({ where: { orgId: a.orgId, emailNorm: { in: emails }, deletedAt: null, ...visibleContacts(a) }, select: { id: true, emailNorm: true } }) : [];
  const ids = new Map(known.map((c) => [c.emailNorm, c.id]));
  return { range: { preset: range.preset, from: range.fromKey, to: range.toKey }, stats, total: rows.length, page, pageSize: size, truncated, rows: shown.map((r) => ({ ...r, contactId: r.contactId ?? ids.get(normEmail(r.to)) ?? null })) };
}
