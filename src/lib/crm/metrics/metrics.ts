import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { visibleContacts, type Actor, canSeeAll, CrmError } from '../core/service';
import { getSettings } from '../scheduling/service';
import { opportunityScope } from '../core/pipeline';
import { emailRows } from '../core/emails';
import { wallOf } from '../scheduling/time';
import { resolveRange, bucketByDay, dayKeys, localKey, rate, type Range } from './range';
import { termsFor, isBusinessType, BUSINESS_TYPES, type Terms } from './terms';
import { aiLead, aiWins, bookedIn, stageTimes } from './defs';
import { atLeast } from '@/lib/org/roles';

/**
 * Every number here is a count or sum over this organization's own rows, or it is reported as unavailable with the reason. Nothing is estimated, and a missing
 * denominator gives null ("no data"), never 0%.
 */
export interface Metric { id: string; label: string; value: number | null; unit: 'count' | 'percent' | 'hours' | 'minutes'; available: boolean; reason?: string; previous?: number | null; note?: string; href?: string; drill?: string }
export interface Group { id: string; label: string; enabled: boolean; hidden: boolean; setup?: string; metrics: Metric[] }
const CAP = 20000;
const BOOKED = ['pending_confirmation', 'confirmed', 'completed', 'no_show'];
const DAY_MS = 86_400_000;

const m = (id: string, label: string, value: number | null, o: Partial<Metric> = {}): Metric => ({ id, label, value, unit: 'count', available: true, ...o });
const unavailable = (id: string, label: string, reason: string): Metric => ({ id, label, value: null, unit: 'count', available: false, reason });
/** A ratio metric with the numerator and denominator shown, and no value when there is nothing to divide by. */
const pct = (id: string, label: string, num: number, den: number, prev?: number | null, note?: string): Metric => ({ id, label, value: rate(num, den), unit: 'percent', available: true, previous: prev, note: note ?? `${num} of ${den}`, ...(den === 0 ? { reason: 'No data in this period yet.' } : {}) });

const contactVis = visibleContacts;
const convVis = (a: Actor): Prisma.CrmConversationWhereInput => (canSeeAll(a) ? {} : { OR: [{ assigneeId: null }, { assigneeId: a.userId }, { takeoverBy: a.userId }] });
const between = (f: Date, t: Date) => ({ gte: f, lt: t });

async function periodCounts(a: Actor, from: Date, to: Date) {
  const o = a.orgId, cv = contactVis(a), ev = convVis(a);
  const lw = (x: Prisma.CrmLeadWhereInput = {}): Prisma.CrmLeadWhereInput => ({ orgId: o, deletedAt: null, contact: { deletedAt: null, ...cv }, ...x });
  const [leads, converted, contacts, booked, aiBooked, held, noShow, cancelled, convs, handoffs, withContact, aiLeads, sent, runs, repliedStops, unsub, runsDone] = await Promise.all([
    prisma.crmLead.count({ where: lw({ createdAt: between(from, to) }) }),
    prisma.crmLead.count({ where: lw({ createdAt: between(from, to), status: 'converted' }) }),
    prisma.crmContact.count({ where: { orgId: o, deletedAt: null, mergedIntoId: null, createdAt: between(from, to), ...cv } }),
    prisma.crmAppointment.count({ where: bookedIn(o, between(from, to)) }),
    prisma.crmAppointment.count({ where: { ...bookedIn(o, between(from, to)), source: 'ai_receptionist' } }),
    prisma.crmAppointment.count({ where: { orgId: o, startsAt: between(from, to), status: 'completed' } }),
    prisma.crmAppointment.count({ where: { orgId: o, startsAt: between(from, to), status: 'no_show' } }),
    prisma.crmAppointment.count({ where: { orgId: o, startsAt: between(from, to), status: 'cancelled' } }),
    prisma.crmConversation.count({ where: { orgId: o, createdAt: between(from, to), ...ev } }),
    prisma.crmConversation.count({ where: { orgId: o, handoffAt: between(from, to), ...ev } }),
    prisma.crmConversation.count({ where: { orgId: o, createdAt: between(from, to), contactId: { not: null }, ...ev } }),
    prisma.crmLead.count({ where: { ...aiLead(a), createdAt: between(from, to) } }),
    prisma.crmAutomationSend.count({ where: { orgId: o, status: 'sent', toEmail: { not: '' }, sentAt: between(from, to) } }),
    prisma.crmAutomationRun.count({ where: { orgId: o, enrolledAt: between(from, to) } }),
    prisma.crmAutomationRun.count({ where: { orgId: o, stopReason: 'replied', endedAt: between(from, to) } }),
    prisma.crmContact.count({ where: { orgId: o, emailOptOutAt: between(from, to) } }),
    prisma.crmAutomationRun.count({ where: { orgId: o, status: 'completed', endedAt: between(from, to) } }),
  ]);
  return { leads, converted, contacts, booked, aiBooked, held, noShow, cancelled, convs, handoffs, withContact, aiLeads, sent, runs, repliedStops, unsub, runsDone };
}

/** Average minutes from "asked for a person" to "a person took over", over conversations where both happened in order. */
async function takeoverMinutes(a: Actor, from: Date, to: Date): Promise<{ avg: number | null; n: number }> {
  const rows = await prisma.crmConversation.findMany({ where: { orgId: a.orgId, handoffAt: between(from, to), takeoverAt: { not: null }, ...convVis(a) }, select: { handoffAt: true, takeoverAt: true }, take: CAP });
  const d = rows.map((r) => (r.takeoverAt!.getTime() - r.handoffAt!.getTime()) / 60_000).filter((x) => x >= 0);
  return { avg: d.length ? Math.round((d.reduce((s, x) => s + x, 0) / d.length) * 10) / 10 : null, n: d.length };
}

export async function getProfile(orgId: string) {
  const p = await prisma.crmProfile.findUnique({ where: { orgId } });
  const hidden = (((p?.metricGroups ?? {}) as { hidden?: unknown }).hidden);
  return { businessType: p?.businessType ?? 'general', terms: termsFor(p?.businessType, p?.terminology), hidden: Array.isArray(hidden) ? hidden.map(String) : [] };
}
export const GROUP_IDS = ['customers', 'pipeline', 'scheduling', 'receptionist', 'followups', 'email', 'activity'] as const;

/** Won and lost in the period, and what is open now. Money is never added across currencies. */
async function pipelineFigures(a: Actor, from: Date, to: Date) {
  const scope = opportunityScope(a);
  const [created, closed, open] = await Promise.all([
    prisma.crmOpportunity.count({ where: { AND: [scope, { createdAt: between(from, to) }] } }),
    prisma.crmOpportunity.findMany({ where: { AND: [scope, { status: { in: ['won', 'lost'] }, closedAt: between(from, to) }] }, select: { status: true, value: true, source: true, pipeline: { select: { currency: true } } }, take: CAP }),
    prisma.crmOpportunity.findMany({ where: { AND: [scope, { status: 'open' }] }, select: { value: true, stage: { select: { name: true } }, pipeline: { select: { currency: true } } }, take: CAP }),
  ]);
  const won = closed.filter((x) => x.status === 'won');
  const money = (rows: { value: unknown; pipeline: { currency: string } }[]) => { const m = new Map<string, number>(); for (const x of rows) m.set(x.pipeline.currency, (m.get(x.pipeline.currency) ?? 0) + Number(x.value ?? 0)); return m; };
  return { created, won: won.length, lost: closed.length - won.length, open: open.length, wonValue: money(won), openValue: money(open), byStage: tally(open.map((x) => x.stage.name)), wonBySource: tally(won.map((x) => x.source)) };
}
const tally = (keys: string[]) => { const m = new Map<string, number>(); for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1); return Array.from(m, ([key, count]) => ({ key, count })).sort((x, y) => y.count - x.count); };

async function activityFigures(a: Actor, from: Date, to: Date) {
  const contact = { deletedAt: null, ...contactVis(a) };
  const [kinds, tasksDone, tasksCreated, customers] = await Promise.all([
    prisma.crmInteraction.groupBy({ by: ['kind'], where: { orgId: a.orgId, contact, occurredAt: between(from, to) }, _count: { _all: true } }),
    prisma.crmContactTask.count({ where: { orgId: a.orgId, contact, doneAt: between(from, to) } }),
    prisma.crmContactTask.count({ where: { orgId: a.orgId, contact, createdAt: between(from, to) } }),
    prisma.crmContact.findMany({ where: { orgId: a.orgId, mergedIntoId: null, ...contact, convertedAt: between(from, to) }, select: { convertedAt: true }, take: CAP }),
  ]);
  const byKind = kinds.map((k) => ({ key: k.kind, count: k._count._all })).sort((x, y) => y.count - x.count);
  return { byKind, total: byKind.reduce((s, k) => s + k.count, 0), tasksDone, tasksCreated, customerTimes: customers.map((c) => c.convertedAt!) };
}

export async function saveMetricSettings(a: Actor, p: { businessType?: unknown; hiddenGroups?: unknown }) {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can change the dashboard.');
  if (p.businessType !== undefined && !isBusinessType(p.businessType)) throw new CrmError(400, 'Unknown business type.');
  const cur = await prisma.crmProfile.findUnique({ where: { orgId: a.orgId } });
  const hidden = p.hiddenGroups === undefined ? undefined : (Array.isArray(p.hiddenGroups) ? p.hiddenGroups.map(String).filter((g) => (GROUP_IDS as readonly string[]).includes(g)) : []);
  const metricGroups = hidden === undefined ? undefined : { ...((cur?.metricGroups ?? {}) as object), hidden };
  await prisma.crmProfile.upsert({ where: { orgId: a.orgId }, create: { orgId: a.orgId, businessType: (p.businessType as string) ?? 'general', ...(metricGroups ? { metricGroups } : {}) }, update: { ...(p.businessType !== undefined ? { businessType: p.businessType as string } : {}), ...(metricGroups ? { metricGroups } : {}) } });
  return getProfile(a.orgId);
}

export async function dashboard(a: Actor, q: { preset?: unknown; from?: unknown; to?: unknown }) {
  const settings = await getSettings(a.orgId); const tz = settings.timezone;
  const r = resolveRange(q, tz);
  const now = new Date();
  const todayR = resolveRange({ preset: 'today' }, tz, now);
  const manager = atLeast(a.role, 'manager');
  const o = a.orgId, cv = contactVis(a), ev = convVis(a);
  const profile = await getProfile(o); const T = profile.terms;
  const lw = (x: Prisma.CrmLeadWhereInput = {}): Prisma.CrmLeadWhereInput => ({ orgId: o, deletedAt: null, contact: { deletedAt: null, ...cv }, ...x });

  const [cur, prev, today, caps, takeover, leadTimes, apptRows, convTimes, sendTimes, srcGroups, statusGroups, totals] = await Promise.all([
    periodCounts(a, r.from, r.to), periodCounts(a, r.prevFrom, r.prevTo),
    (async () => {
      const f = todayR.from, t = todayR.to;
      const [newLeads, newContacts, convs, handoffs, appts, pending, cancelled, noShow, emails, approvals] = await Promise.all([
        prisma.crmLead.count({ where: lw({ createdAt: between(f, t) }) }),
        prisma.crmContact.count({ where: { orgId: o, deletedAt: null, mergedIntoId: null, createdAt: between(f, t), ...cv } }),
        prisma.crmConversation.count({ where: { orgId: o, createdAt: between(f, t), ...ev } }),
        prisma.crmConversation.count({ where: { orgId: o, handoffAt: between(f, t), ...ev } }),
        prisma.crmAppointment.count({ where: { orgId: o, startsAt: between(f, t), status: { in: BOOKED } } }),
        prisma.crmAppointment.count({ where: { orgId: o, status: 'pending_confirmation', startsAt: { gte: now } } }),
        prisma.crmAppointment.count({ where: { orgId: o, status: 'cancelled', updatedAt: between(f, t) } }),
        prisma.crmAppointment.count({ where: { orgId: o, status: 'no_show', startsAt: between(f, t) } }),
        prisma.crmAutomationSend.count({ where: { orgId: o, status: 'sent', toEmail: { not: '' }, sentAt: between(f, t) } }),
        prisma.crmAutomationSend.count({ where: { orgId: o, status: 'pending_approval' } }),
      ]);
      return { newLeads, newContacts, convs, handoffs, appts, pending, cancelled, noShow, emails, approvals };
    })(),
    Promise.all([prisma.crmService.count({ where: { orgId: o } }), prisma.crmAppointment.count({ where: { orgId: o } }), prisma.crmConversation.count({ where: { orgId: o } }), prisma.crmAutomation.count({ where: { orgId: o } }), prisma.crmContact.count({ where: { orgId: o, status: 'customer', deletedAt: null, ...cv } }), prisma.crmContact.count({ where: { orgId: o, deletedAt: null, mergedIntoId: null, ...cv } })]),
    takeoverMinutes(a, r.from, r.to),
    prisma.crmLead.findMany({ where: lw({ createdAt: between(r.from, r.to) }), select: { createdAt: true }, take: CAP }),
    prisma.crmAppointment.findMany({ where: { orgId: o, startsAt: between(r.from, r.to), status: { not: 'requested' } }, select: { startsAt: true, endsAt: true, status: true, staffId: true, serviceName: true, source: true }, take: CAP }),
    prisma.crmConversation.findMany({ where: { orgId: o, createdAt: between(r.from, r.to), ...ev }, select: { createdAt: true }, take: CAP }),
    prisma.crmAutomationSend.findMany({ where: { orgId: o, status: 'sent', toEmail: { not: '' }, sentAt: between(r.from, r.to) }, select: { sentAt: true }, take: CAP }),
    prisma.crmLead.groupBy({ by: ['source'], where: lw({ createdAt: between(r.from, r.to) }), _count: { _all: true } }),
    prisma.crmLead.groupBy({ by: ['status'], where: lw({ createdAt: between(r.from, r.to) }), _count: { _all: true } }),
    prisma.crmLead.count({ where: lw() }),
  ]);
  const [services, appts, convsEver, autos, customers, contactsAll] = caps;
  const qualGroups = await prisma.crmLead.groupBy({ by: ['qualification'], where: lw({ createdAt: between(r.from, r.to) }), _count: { _all: true } });
  const noShowRate = (c: typeof cur) => rate(c.noShow, c.noShow + c.held);
  const window = (from: string, to: string) => ({ from, to });
  const prevWindow = window(localKey(r.prevFrom, tz), localKey(new Date(r.prevTo.getTime() - 1), tz));
  const [pipe, prevPipe, act, prevAct, mail, prevMail, everDeals, everMail, wins, prevWins, stages] = await Promise.all([
    pipelineFigures(a, r.from, r.to), pipelineFigures(a, r.prevFrom, r.prevTo), activityFigures(a, r.from, r.to), activityFigures(a, r.prevFrom, r.prevTo),
    emailRows(a, window(r.fromKey, r.toKey)), emailRows(a, prevWindow),
    prisma.crmOpportunity.count({ where: { orgId: o, deletedAt: null } }), prisma.outreachLead.count({ where: { orgId: o } }),
    aiWins(a, between(r.from, r.to)), aiWins(a, between(r.prevFrom, r.prevTo)), stageTimes(a, between(r.from, r.to)),
  ]);
  const es = mail.stats, ep = prevMail.stats;
  const mailLink = (status: string) => `/crm/email?from=${r.fromKey}&to=${r.toKey}&status=${status}`;
  const prevOf = (k: keyof typeof cur) => prev[k];

  // ── groups ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const apptNoun = T.appointments.toLowerCase(), custNoun = T.customers.toLowerCase();
  const groups: Group[] = [
    { id: 'customers', label: `${T.customers} and leads`, enabled: true, hidden: false, metrics: [
      m('leads', 'New leads', cur.leads, { previous: prev.leads, drill: 'leads' }), m('contacts', `New ${custNoun} and contacts`, cur.contacts, { previous: prev.contacts, drill: 'contacts' }),
      m('newCustomers', `New ${custNoun}`, act.customerTimes.length, { previous: prevAct.customerTimes.length, drill: 'newCustomers' }),
      pct('conversion', 'Leads converted', cur.converted, cur.leads, rate(prev.converted, prev.leads), `${cur.converted} of ${cur.leads} leads created in this period have become ${custNoun} so far`),
      m('converted', 'Of those, converted', cur.converted, { previous: prev.converted, drill: 'converted' }),
      m('customersTotal', `Total ${custNoun}`, customers, { href: '/crm/contacts?status=customer' }), m('contactsTotal', 'All contacts', contactsAll, { href: '/crm/contacts' }),
      unavailable('revenue', 'Revenue', 'The CRM records what a sale is expected to be worth, not payments received, so revenue is not shown rather than guessed.'),
    ] },
    { id: 'pipeline', label: 'Sales pipeline', enabled: everDeals > 0, hidden: false, setup: 'Add an opportunity under Sales Pipeline to see these figures.', metrics: [
      m('dealsCreated', 'Opportunities added', pipe.created, { previous: prevPipe.created, drill: 'dealsCreated' }),
      m('dealsWon', 'Won', pipe.won, { previous: prevPipe.won, drill: 'dealsWon', note: 'closed in this period' }),
      m('dealsLost', 'Lost', pipe.lost, { previous: prevPipe.lost, drill: 'dealsLost', note: 'closed in this period' }),
      pct('winRate', 'Win rate', pipe.won, pipe.won + pipe.lost, rate(prevPipe.won, prevPipe.won + prevPipe.lost)),
      m('dealsOpen', 'Open now', pipe.open, { drill: 'dealsOpen' }),
      ...Array.from(pipe.wonValue, ([c, v]) => m(`wonValue_${c}`, `Won value (${c})`, v, { previous: prevPipe.wonValue.get(c) ?? 0 })),
      ...Array.from(pipe.openValue, ([c, v]) => m(`openValue_${c}`, `Open value (${c})`, v, { note: 'what is open now' })),
    ] },
    { id: 'scheduling', label: T.appointments, enabled: services > 0 || appts > 0, hidden: false, setup: `Add a service and a team member under Services and Availability & Staff to see ${apptNoun} figures.`, metrics: [
      m('apptBooked', `${T.appointments} booked`, cur.booked, { previous: prev.booked, drill: 'apptBooked', note: 'created in this period' }),
      m('apptHeld', `${T.appointments} completed`, cur.held, { previous: prev.held, drill: 'apptHeld', note: 'took place in this period' }),
      pct('showRate', 'Show rate', cur.held, cur.held + cur.noShow, rate(prev.held, prev.held + prev.noShow)),
      { ...m('noShowRate', 'No-show rate', noShowRate(cur), { unit: 'percent', previous: noShowRate(prev), drill: 'noShow', note: `${cur.noShow} of ${cur.noShow + cur.held}` }), ...(cur.noShow + cur.held === 0 ? { reason: 'No data in this period yet.' } : {}) },
      m('apptCancelled', 'Cancelled', cur.cancelled, { previous: prev.cancelled, drill: 'apptCancelled', note: 'scheduled in this period, then cancelled' }),
      pct('aiShare', `${T.appointments} booked by the AI Receptionist`, cur.aiBooked, cur.booked),
    ] },
    { id: 'receptionist', label: 'AI Receptionist', enabled: convsEver > 0, hidden: false, setup: 'Conversations appear here once your website or Telegram assistant has talked to someone.', metrics: [
      m('convs', 'Conversations', cur.convs, { previous: prev.convs, href: '/crm/conversations' }),
      pct('handoffRate', 'Asked for a person', cur.handoffs, cur.convs, rate(prev.handoffs, prev.convs)),
      pct('capture', 'Conversations that gave contact details', cur.withContact, cur.convs, rate(prev.withContact, prev.convs)),
      m('aiLeads', 'Leads captured by the AI Receptionist', cur.aiLeads, { previous: prev.aiLeads, drill: 'aiLeads' }),
      m('aiBooked', `${T.appointments} it booked`, cur.aiBooked, { previous: prev.aiBooked, drill: 'aiBooked', note: 'created in this period' }),
      m('aiWon', 'Sales won from its leads', wins.count, { previous: prevWins.count, drill: 'aiWon', note: 'opportunities linked to a lead it captured' }),
      ...wins.values.map((v) => m(`aiValue_${v.currency}`, `Value of those sales (${v.currency})`, v.value, { drill: 'aiWon', previous: prevWins.values.find((x) => x.currency === v.currency)?.value ?? 0 })),
      takeover.avg === null ? { ...unavailable('takeover', 'Time for a person to take over', 'No handoff was picked up by a person in this period.') } : m('takeover', 'Time for a person to take over', takeover.avg, { unit: 'minutes', note: `average over ${takeover.n} handoff${takeover.n === 1 ? '' : 's'}` }),
    ] },
    { id: 'followups', label: 'Follow-ups', enabled: autos > 0, hidden: false, setup: 'Create a follow-up or an email automation to see these figures.', metrics: [
      m('emailsSent', 'Automated emails sent', cur.sent, { previous: prev.sent, href: '/crm/automations' }), m('runsStarted', 'People entered', cur.runs, { previous: prev.runs }),
      pct('replyStops', 'Sequences ended because the customer replied', cur.repliedStops, cur.runs, rate(prev.repliedStops, prev.runs)),
      m('runsDone', 'Sequences finished', cur.runsDone, { previous: prev.runsDone }), m('unsub', 'Unsubscribed from automated email', cur.unsub, { previous: prev.unsub }),
    ] },
    { id: 'email', label: 'Email results', enabled: everMail + mail.rows.length > 0 || autos > 0, hidden: false, setup: 'Send a campaign or an automated email to see these figures.', metrics: [
      m('mailSent', 'Sent', es.sent, { previous: ep.sent, href: mailLink('sent'), note: 'campaign people and automated messages' }),
      unavailable('mailDelivered', 'Delivered', 'No delivery receipts are recorded.'),
      pct('openRate', 'Opened (campaigns)', es.opened, es.campaignSent, rate(ep.opened, ep.campaignSent)),
      m('mailClicked', 'Clicked (campaigns)', es.clicked, { previous: ep.clicked, href: mailLink('clicked') }),
      m('mailReplied', 'Replied (campaigns)', es.replied, { previous: ep.replied, href: mailLink('replied') }),
      m('mailBounced', 'Bounced', es.bounced, { previous: ep.bounced, href: mailLink('bounced') }),
      m('mailFailed', 'Failed', es.failed, { previous: ep.failed, href: mailLink('failed') }),
    ] },
    { id: 'activity', label: 'Customer activity', enabled: contactsAll > 0, hidden: false, setup: 'Activity appears once you have customers on record.', metrics: [
      m('activities', 'Entries on customer records', act.total, { previous: prevAct.total, drill: 'activities' }),
      m('tasksCreated', 'Tasks added', act.tasksCreated, { previous: prevAct.tasksCreated, drill: 'tasksCreated' }),
      m('tasksDone', 'Tasks completed', act.tasksDone, { previous: prevAct.tasksDone, drill: 'tasksDone' }),
    ] },
  ];
  for (const g of groups) g.hidden = profile.hidden.includes(g.id);

  const todayMetrics: Metric[] = [
    m('tLeads', 'New leads today', today.newLeads, { href: '/crm/leads' }), m('tContacts', 'New contacts today', today.newContacts), m('tConvs', 'Conversations today', today.convs, { href: '/crm/conversations' }),
    m('tHandoffs', 'Asked for a person today', today.handoffs), m('tAppts', `${T.appointments} today`, today.appts, { href: '/crm/calendar' }), m('tPending', 'Awaiting confirmation', today.pending, { href: '/crm/appointments', note: 'from now on, any day' }),
    m('tCancelled', 'Cancelled today', today.cancelled), m('tNoShow', 'No-shows today', today.noShow), m('tEmails', 'Automated emails sent today', today.emails), m('tApprovals', 'Messages waiting for approval', today.approvals, { href: '/crm/follow-ups' }),
    unavailable('visitorsOnline', 'Visitors online now', 'Website visitor tracking is not switched on for the chat widget, so this is not shown.'), unavailable('visitorsToday', 'Visitors today', 'Website visitor tracking is not switched on for the chat widget, so this is not shown.'),
  ];

  // ── charts and breakdowns ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const live = apptRows.filter((x) => x.status !== 'cancelled' && x.startsAt);
  const weekday = [0, 0, 0, 0, 0, 0, 0]; for (const x of live) weekday[wallOf(x.startsAt!, tz).weekday]++;
  const byService = new Map<string, number>(); for (const x of live) { const k = x.serviceName ?? 'Other'; byService.set(k, (byService.get(k) ?? 0) + 1); }
  const byStatus = new Map<string, number>(); for (const x of apptRows) byStatus.set(x.status, (byStatus.get(x.status) ?? 0) + 1);
  const series = {
    leads: bucketByDay(leadTimes.map((x) => x.createdAt), r), appointments: bucketByDay(live.map((x) => x.startsAt!), r),
    conversations: bucketByDay(convTimes.map((x) => x.createdAt), r), emails: bucketByDay(sendTimes.map((x) => x.sentAt!), r),
    customers: bucketByDay(act.customerTimes, r),
  };
  const breakdowns = {
    leadSources: srcGroups.map((g) => ({ key: g.source, count: g._count._all })).sort((x, y) => y.count - x.count),
    leadStatus: statusGroups.map((g) => ({ key: g.status, count: g._count._all })).sort((x, y) => y.count - x.count),
    appointmentsByService: Array.from(byService, ([key, count]) => ({ key, count })).sort((x, y) => y.count - x.count),
    appointmentsByStatus: Array.from(byStatus, ([key, count]) => ({ key, count })).sort((x, y) => y.count - x.count),
    appointmentsByWeekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((key, i) => ({ key, count: weekday[i] })),
    leadQualification: qualGroups.map((g) => ({ key: g.qualification, count: g._count._all })).sort((x, y) => y.count - x.count),
    openByStage: pipe.byStage, wonBySource: pipe.wonBySource, activityByKind: act.byKind, lostReasons: stages.lostReasons,
  };

  // ── people (managers and above) ───────────────────────────────────────────────────────────────────────────────────────────────
  let staff: StaffRow[] | null = null, team: TeamRow[] | null = null;
  if (manager) { staff = await staffPerformance(o, r, apptRows, now); team = await teamLeads(o, r); }

  return {
    range: { preset: r.preset, from: r.fromKey, to: r.toKey, days: r.days }, timezone: tz, businessType: profile.businessType, terms: T, scope: manager ? 'all' : 'mine',
    truncated: [leadTimes.length, apptRows.length, convTimes.length, sendTimes.length].some((n) => n >= CAP),
    today: todayMetrics, groups, series, breakdowns, stageDays: stages.stageDays, staff, team, totals: { leads: totals },
    businessTypes: Object.entries(BUSINESS_TYPES).map(([id, v]) => ({ id, label: v.label })),
  };
}

export interface StaffRow { staffId: string; name: string; active: boolean; booked: number; completed: number; noShow: number; cancelled: number; showRate: number | null; bookedHours: number; scheduledHours: number; utilisation: number | null }
export interface TeamRow { userId: string | null; name: string; leads: number; converted: number; conversion: number | null; tasksDone: number; dealsWon: number }

/** Scheduled hours = weekly working hours minus breaks, counted for each local day of the period up to today. Time off is not subtracted, so utilisation is "of the hours the person is rostered". */
async function staffPerformance(orgId: string, r: Range, rows: { startsAt: Date | null; endsAt: Date | null; status: string; staffId: string | null }[], now: Date): Promise<StaffRow[]> {
  const staff = await prisma.crmStaff.findMany({ where: { orgId }, include: { rules: true }, orderBy: { name: 'asc' } });
  const upto = localKey(now, r.tz);
  const days = dayKeys(r).filter((k) => k <= upto);
  const wdCount = [0, 0, 0, 0, 0, 0, 0];
  for (const k of days) { const [y, mo, d] = k.split('-').map(Number); wdCount[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]++; }
  return staff.map((s) => {
    const mine = rows.filter((x) => x.staffId === s.id);
    const completed = mine.filter((x) => x.status === 'completed').length, noShow = mine.filter((x) => x.status === 'no_show').length, cancelled = mine.filter((x) => x.status === 'cancelled').length;
    const counted = mine.filter((x) => ['confirmed', 'completed', 'no_show'].includes(x.status) && x.startsAt && x.endsAt && x.startsAt <= now);
    const bookedMin = counted.reduce((t, x) => t + (x.endsAt!.getTime() - x.startsAt!.getTime()) / 60_000, 0);
    let sched = 0; for (let wd = 0; wd < 7; wd++) sched += wdCount[wd] * s.rules.filter((x) => x.weekday === wd).reduce((t, x) => t + (x.kind === 'break' ? -1 : 1) * (x.endMin - x.startMin), 0);
    return { staffId: s.id, name: s.name, active: s.active, booked: mine.filter((x) => BOOKED.includes(x.status)).length, completed, noShow, cancelled, showRate: rate(completed, completed + noShow), bookedHours: Math.round(bookedMin / 6) / 10, scheduledHours: Math.round(Math.max(0, sched) / 6) / 10, utilisation: sched > 0 ? rate(bookedMin, sched) : null };
  }).filter((s) => s.active || s.booked > 0 || s.cancelled > 0);
}

async function teamLeads(orgId: string, r: Range): Promise<TeamRow[]> {
  const where = { orgId, deletedAt: null, createdAt: between(r.from, r.to) };
  const [all, conv, tasks, deals] = await Promise.all([
    prisma.crmLead.groupBy({ by: ['assigneeId'], where, _count: { _all: true } }), prisma.crmLead.groupBy({ by: ['assigneeId'], where: { ...where, status: 'converted' }, _count: { _all: true } }),
    prisma.crmContactTask.groupBy({ by: ['doneById'], where: { orgId, doneAt: between(r.from, r.to) }, _count: { _all: true } }),
    prisma.crmOpportunity.groupBy({ by: ['assigneeId'], where: { orgId, deletedAt: null, status: 'won', closedAt: between(r.from, r.to) }, _count: { _all: true } }),
  ]);
  const count = <T extends { _count: { _all: number } }>(rows: T[], key: (x: T) => string | null) => new Map(rows.map((x) => [key(x), x._count._all]));
  const lm = count(all, (g) => g.assigneeId), cm = count(conv, (g) => g.assigneeId), tm = count(tasks, (g) => g.doneById), dm = count(deals, (g) => g.assigneeId);
  const keys = Array.from(new Set([...Array.from(lm.keys()), ...Array.from(tm.keys()), ...Array.from(dm.keys())]));
  const ids = keys.filter((x): x is string => !!x);
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [];
  const nm = new Map(users.map((u) => [u.id, u.name || u.email || 'Team member']));
  return keys.map((id) => ({ userId: id, name: id ? nm.get(id) ?? 'Former team member' : 'Unassigned', leads: lm.get(id) ?? 0, converted: cm.get(id) ?? 0, conversion: rate(cm.get(id) ?? 0, lm.get(id) ?? 0), tasksDone: tm.get(id) ?? 0, dealsWon: dm.get(id) ?? 0 })).sort((x, y) => y.leads - x.leads);
}
