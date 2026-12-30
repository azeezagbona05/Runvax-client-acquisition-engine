/** One definition for each figure that more than one screen shows. Overview, Reports, the receptionist page and the record lists all count with these. */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { type Actor, visibleContacts } from '../core/service';
import { opportunityScope } from '../core/pipeline';

type Window = { gte: Date; lt: Date };

/** Appointments booked in a period: given a time in it, whatever happened to them afterwards. A request with no time yet is not a booking. */
export const bookedIn = (orgId: string, createdAt: Window): Prisma.CrmAppointmentWhereInput => ({ orgId, createdAt, status: { not: 'requested' }, startsAt: { not: null } });

/** Enquiries the assistant captured by itself, on the website, WhatsApp or Telegram. One typed in by a person is not the assistant's, whatever source they chose. */
export const aiLead = (a: Actor): Prisma.CrmLeadWhereInput => ({
  orgId: a.orgId, deletedAt: null, contact: { deletedAt: null, ...visibleContacts(a) }, source: { in: ['ai_receptionist', 'whatsapp', 'telegram'] }, sourceRef: { not: null }, createdById: null,
});

/** Sales won in the period whose opportunity is linked to an enquiry the assistant captured. A sale with no enquiry linked is not credited to it. */
export async function aiWonWhere(a: Actor, closedAt: Window): Promise<Prisma.CrmOpportunityWhereInput> {
  const base: Prisma.CrmOpportunityWhereInput = { AND: [opportunityScope(a), { status: 'won', closedAt, leadId: { not: null } }] };
  const ids = (await prisma.crmOpportunity.findMany({ where: base, select: { leadId: true }, take: 20000 })).map((o) => o.leadId!);
  // The enquiry decides the credit, so it counts even if that enquiry itself belongs to a colleague.
  const mine = ids.length ? await prisma.crmLead.findMany({ where: { id: { in: ids }, orgId: a.orgId, source: { in: ['ai_receptionist', 'whatsapp', 'telegram'] }, sourceRef: { not: null }, createdById: null }, select: { id: true } }) : [];
  return { AND: [base, { leadId: { in: mine.map((l) => l.id) } }] };
}
/** How many, and their value per currency. Currencies are never added together. */
export async function aiWins(a: Actor, closedAt: Window) {
  const rows = await prisma.crmOpportunity.findMany({ where: await aiWonWhere(a, closedAt), select: { value: true, pipeline: { select: { currency: true } } }, take: 20000 });
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.pipeline.currency, (by.get(r.pipeline.currency) ?? 0) + Number(r.value ?? 0));
  return { count: rows.length, values: Array.from(by, ([currency, value]) => ({ currency, value })) };
}

export interface StageDays { stage: string; days: number; moves: number }
/**
 * Average days an opportunity spent in each stage, over the stays that ended in the period; and why opportunities were lost. Moves are recorded from the day this was
 * introduced, so a stay whose start is not known is left out rather than guessed.
 */
export async function stageTimes(a: Actor, at: Window): Promise<{ stageDays: StageDays[]; lostReasons: { key: string; count: number }[] }> {
  const scope = opportunityScope(a);
  const [ended, lost] = await Promise.all([
    prisma.crmStageChange.findMany({ where: { orgId: a.orgId, at, fromStageId: { not: null }, opportunity: scope }, select: { opportunityId: true, fromStageId: true, fromName: true, at: true }, take: 20000 }),
    prisma.crmOpportunity.findMany({ where: { AND: [scope, { status: 'lost', closedAt: at }] }, select: { lostReason: true }, take: 20000 }),
  ]);
  const starts = ended.length ? await prisma.crmStageChange.findMany({ where: { orgId: a.orgId, opportunityId: { in: Array.from(new Set(ended.map((e) => e.opportunityId))) }, toKind: 'open' }, orderBy: { at: 'asc' }, select: { opportunityId: true, toStageId: true, at: true } }) : [];
  const by = new Map<string, { stage: string; ms: number; moves: number }>();
  for (const e of ended) {
    const start = starts.filter((s) => s.opportunityId === e.opportunityId && s.toStageId === e.fromStageId && s.at < e.at).pop();
    if (!start) continue;
    const g = by.get(e.fromStageId!) ?? { stage: e.fromName ?? 'Stage', ms: 0, moves: 0 };
    g.ms += e.at.getTime() - start.at.getTime(); g.moves++; by.set(e.fromStageId!, g);
  }
  const reasons = new Map<string, { key: string; count: number }>();
  for (const l of lost) { const key = l.lostReason?.trim() || 'No reason recorded', k = key.toLowerCase(), g = reasons.get(k) ?? { key, count: 0 }; g.count++; reasons.set(k, g); }
  return { stageDays: Array.from(by.values(), (g) => ({ stage: g.stage, days: Math.round((g.ms / g.moves / 86_400_000) * 10) / 10, moves: g.moves })).sort((x, y) => y.days - x.days), lostReasons: Array.from(reasons.values()).sort((x, y) => y.count - x.count).slice(0, 10) };
}
