import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { type Actor, CrmError } from '../core/service';
import { toCsv } from '../core/normalize';
import { getSettings } from '../scheduling/service';
import { resolveRange } from './range';
import { emailRows } from '../core/emails';

export const REPORTS = ['leads', 'appointments', 'conversations', 'emails', 'email_activity'] as const;
const CAP = 20000;

/** CSV exports for the period. Managers and above only (they contain customer details). Cells that start like a formula are neutralised by toCsv. */
export async function exportReport(a: Actor, report: string, q: { preset?: unknown; from?: unknown; to?: unknown }): Promise<{ csv: string; filename: string }> {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can export reports.');
  if (!(REPORTS as readonly string[]).includes(report)) throw new CrmError(400, 'Unknown report.');
  const tz = (await getSettings(a.orgId)).timezone; const r = resolveRange(q, tz); const win = { gte: r.from, lt: r.to };
  const stamp = `${r.fromKey}_to_${r.toKey}`; const o = a.orgId;
  const local = (d: Date | null | undefined) => (d ? new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(d) : '');
  if (report === 'email_activity') {
    const { rows } = await emailRows(a, q);
    const yn = (v: boolean | null) => (v === null ? 'not tracked' : v ? 'yes' : 'no');
    return { filename: `crm-email-activity-${stamp}.csv`, csv: toCsv(['date', 'type', 'from', 'to', 'subject', 'status', 'opened', 'clicked', 'replied', 'follow_ups', 'detail'], rows.map((e) => [local(e.at), e.kind, e.from, e.to, e.subject, e.status, yn(e.opened), yn(e.clicked), yn(e.replied), e.followUps, e.detail])) };
  }
  if (report === 'leads') {
    const rows = await prisma.crmLead.findMany({ where: { orgId: o, deletedAt: null, createdAt: win }, orderBy: { createdAt: 'asc' }, take: CAP, include: { contact: { select: { name: true, email: true, phone: true } } } });
    return { filename: `crm-leads-${stamp}.csv`, csv: toCsv(['created', 'name', 'email', 'phone', 'service', 'source', 'status', 'qualification', 'priority', 'converted_at'], rows.map((l) => [local(l.createdAt), l.contact.name, l.contact.email, l.contact.phone, l.service, l.source, l.status, l.qualification, l.priority, local(l.convertedAt)])) };
  }
  if (report === 'appointments') {
    const rows = await prisma.crmAppointment.findMany({ where: { orgId: o, startsAt: win }, orderBy: { startsAt: 'asc' }, take: CAP });
    const cs = await prisma.crmContact.findMany({ where: { orgId: o, id: { in: Array.from(new Set(rows.map((x) => x.contactId))) } }, select: { id: true, name: true, email: true, phone: true } });
    const st = await prisma.crmStaff.findMany({ where: { orgId: o }, select: { id: true, name: true } });
    const cm = new Map(cs.map((c) => [c.id, c])), sm = new Map(st.map((s) => [s.id, s.name]));
    return { filename: `crm-appointments-${stamp}.csv`, csv: toCsv(['starts', 'ends', 'status', 'service', 'staff', 'customer', 'email', 'phone', 'source', 'booked_on', 'notes'], rows.map((x) => [local(x.startsAt), local(x.endsAt), x.status, x.serviceName, x.staffId ? sm.get(x.staffId) : '', cm.get(x.contactId)?.name, cm.get(x.contactId)?.email, cm.get(x.contactId)?.phone, x.source, local(x.createdAt), x.notes])) };
  }
  if (report === 'conversations') {
    const rows = await prisma.crmConversation.findMany({ where: { orgId: o, createdAt: win }, orderBy: { createdAt: 'asc' }, take: CAP });
    return { filename: `crm-conversations-${stamp}.csv`, csv: toCsv(['started', 'channel', 'assistant', 'visitor', 'status', 'asked_for_person', 'person_took_over', 'assistant_replies', 'staff_replies'], rows.map((c) => [local(c.createdAt), c.channel, c.agentName, c.visitorLabel, c.status, local(c.handoffAt), local(c.takeoverAt), c.aiTurns, c.staffTurns])) };
  }
  const rows = await prisma.crmAutomationSend.findMany({ where: { orgId: o, toEmail: { not: '' }, createdAt: win }, orderBy: { createdAt: 'asc' }, take: CAP, include: { run: { select: { automation: { select: { name: true } } } } } });
  return { filename: `crm-emails-${stamp}.csv`, csv: toCsv(['drafted', 'sent', 'automation', 'to', 'subject', 'status', 'reason_skipped', 'ai_drafted'], rows.map((s) => [local(s.createdAt), local(s.sentAt), s.run.automation.name, s.toEmail, s.subject, s.status, s.skipReason, s.aiDrafted ? 'yes' : 'no'])) };
}
