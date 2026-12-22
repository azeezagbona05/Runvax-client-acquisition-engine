import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { rate, since, type Range } from './results/calc';

const n = (v: unknown) => Number(v ?? 0);
const MAX_LINKS = 10;
/** The utm_source RUNVAX puts on the campaign link inside a visibility agent's articles. It is how a visit or enquiry is credited to an article. */
export const ARTICLE_SOURCE = 'runvax-visibility';
export interface FunnelLinks { agentIds: string[]; automationIds: string[]; visibilityAgentIds: string[] }

const ids = (v: unknown): string[] => (Array.isArray(v) ? Array.from(new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 40))).slice(0, MAX_LINKS) : []);
export function readLinks(raw: unknown): FunnelLinks {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { agentIds: ids(r.agentIds), automationIds: ids(r.automationIds), visibilityAgentIds: ids(r.visibilityAgentIds) };
}

/** Everything that can be attached to a campaign in this organization, plus what is attached now. */
export async function funnelSetup(orgId: string, studioId: string) {
  const studio = await prisma.campaignStudio.findFirst({ where: { id: studioId, orgId }, select: { funnel: true, page: { select: { slug: true, status: true } }, forms: { select: { id: true, name: true, kind: true, status: true } } } });
  if (!studio) return null;
  const [agents, automations, visibility] = await Promise.all([
    prisma.customAgent.findMany({ where: { orgId, kind: 'assistant' }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, name: true, status: true } }),
    prisma.crmAutomation.findMany({ where: { orgId, status: { not: 'archived' } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, name: true, kind: true, status: true } }),
    prisma.customAgent.findMany({ where: { orgId, kind: 'visibility' }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, name: true, status: true } }),
  ]);
  return { links: readLinks(studio.funnel), page: studio.page, forms: studio.forms, agents, automations, visibility };
}

/** Attach receptionists and sequences. Anything that is not this organization's is rejected, never silently dropped. */
export async function saveLinks(orgId: string, studioId: string, raw: unknown): Promise<{ ok: true; links: FunnelLinks } | { ok: false; error: string }> {
  const links = readLinks(raw);
  const [a, s, st, v] = await Promise.all([
    links.agentIds.length ? prisma.customAgent.count({ where: { orgId, kind: 'assistant', id: { in: links.agentIds } } }) : 0,
    links.automationIds.length ? prisma.crmAutomation.count({ where: { orgId, id: { in: links.automationIds } } }) : 0,
    prisma.campaignStudio.count({ where: { id: studioId, orgId } }),
    links.visibilityAgentIds.length ? prisma.customAgent.count({ where: { orgId, kind: 'visibility', id: { in: links.visibilityAgentIds } } }) : 0,
  ]);
  if (!st) return { ok: false, error: 'Campaign not found.' };
  if (a !== links.agentIds.length) return { ok: false, error: 'One of those receptionists is not in this workspace.' };
  if (s !== links.automationIds.length) return { ok: false, error: 'One of those follow-up sequences is not in this workspace.' };
  if (v !== links.visibilityAgentIds.length) return { ok: false, error: 'One of those visibility agents is not in this workspace.' };
  await prisma.campaignStudio.updateMany({ where: { id: studioId, orgId }, data: { funnel: links.agentIds.length || links.automationIds.length || links.visibilityAgentIds.length ? (links as unknown as Prisma.InputJsonValue) : Prisma.DbNull } });
  return { ok: true, links };
}

export interface FunnelStep { key: string; label: string; count: number | null; /** Why a step has no number. */ note?: string }

/**
 * The journey for the people who enquired through this campaign in the period: visitors, enquiries, receptionist chats, follow-up emails sent,
 * appointments, and paying customers. A later step is only credited when it happened AFTER the person's first enquiry here. Counts are of people,
 * from records only; nothing is estimated. A step that cannot be measured says so instead of showing zero.
 */
export async function campaignFunnel(orgId: string, studioId: string, range: Range, now = new Date()) {
  const studio = await prisma.campaignStudio.findFirst({ where: { id: studioId, orgId }, select: { name: true, funnel: true, adSpend: true, adSpendCurrency: true } });
  if (!studio) return null;
  const links = readLinks(studio.funnel);
  const from = since(range, now);
  const mine = Prisma.sql`orgId = ${orgId} AND studioId = ${studioId} ${from ? Prisma.sql`AND createdAt >= ${from}` : Prisma.empty}`;

  const [seen, subs, articleSeen] = await Promise.all([
    prisma.$queryRaw<Array<{ c: bigint }>>`SELECT COUNT(DISTINCT visitor) c FROM CampaignEvent WHERE ${mine} AND kind IN ('page_viewed', 'form_viewed')`,
    prisma.campaignSubmission.findMany({ where: { orgId, studioId, ...(from ? { createdAt: { gte: from } } : {}) }, orderBy: { createdAt: 'asc' }, take: 20_000, select: { contactId: true, leadId: true, createdLead: true, createdAt: true, utmSource: true } }),
    prisma.$queryRaw<Array<{ c: bigint }>>`SELECT COUNT(DISTINCT visitor) c FROM CampaignEvent WHERE ${mine} AND kind = 'page_viewed' AND utmSource = ${ARTICLE_SOURCE}`,
  ]);
  const firstAt = new Map<string, Date>();
  for (const s of subs) if (!firstAt.has(s.contactId)) firstAt.set(s.contactId, s.createdAt);
  const contactIds = Array.from(firstAt.keys());
  const after = (contactId: string, at: Date | null | undefined) => !!at && at >= firstAt.get(contactId)!;
  const has = contactIds.length > 0;

  const [chats, runs, appts, customers, won] = await Promise.all([
    has && links.agentIds.length ? prisma.crmConversation.findMany({ where: { orgId, agentId: { in: links.agentIds }, contactId: { in: contactIds } }, select: { contactId: true, createdAt: true } }) : [],
    has ? prisma.crmAutomationSend.findMany({ where: { orgId, status: 'sent', contactId: { in: contactIds }, ...(links.automationIds.length ? { run: { automationId: { in: links.automationIds } } } : {}) }, select: { contactId: true, sentAt: true } }) : [],
    has ? prisma.crmAppointment.findMany({ where: { orgId, contactId: { in: contactIds } }, select: { contactId: true, createdAt: true, status: true } }) : [],
    has ? prisma.crmContact.findMany({ where: { orgId, id: { in: contactIds }, status: 'customer', deletedAt: null }, select: { id: true, convertedAt: true } }) : [],
    has ? prisma.crmOpportunity.findMany({ where: { orgId, contactId: { in: contactIds }, status: 'won', deletedAt: null }, select: { contactId: true, value: true, closedAt: true, pipeline: { select: { currency: true } } } }) : [],
  ]);
  const people = (rows: Array<{ contactId: string | null }>, at: (r: never) => Date | null | undefined) => new Set(rows.filter((r) => r.contactId && after(r.contactId, at(r as never))).map((r) => r.contactId as string)).size;
  const wonAfter = won.filter((o) => after(o.contactId, o.closedAt));
  // Each pipeline has one currency. Amounts in different currencies are never added together.
  const byCurrency = new Map<string, { currency: string; amount: number; deals: number }>();
  for (const o of wonAfter) { if (o.value === null) continue; const c = o.pipeline.currency; const r = byCurrency.get(c) ?? byCurrency.set(c, { currency: c, amount: 0, deals: 0 }).get(c)!; r.amount += n(o.value); r.deals += 1; }
  const customerIds = new Set([...customers.filter((c) => after(c.id, c.convertedAt)).map((c) => c.id), ...wonAfter.map((o) => o.contactId)]);

  const visitors = n(seen[0]?.c);
  const steps: FunnelStep[] = [
    { key: 'visitors', label: 'Visitors', count: visitors, note: visitors === 0 && subs.length > 0 ? 'Not measured: visitors asked not to be tracked, or the form is on a site RUNVAX cannot see.' : 'Daily unique visitors who saw the page or form.' },
    { key: 'enquiries', label: 'Enquired', count: contactIds.length },
    { key: 'chats', label: 'Talked to the receptionist', count: links.agentIds.length ? people(chats, (r: { createdAt: Date }) => r.createdAt) : null, note: links.agentIds.length ? undefined : 'No receptionist attached to this campaign.' },
    { key: 'followups', label: 'Received a follow-up email', count: people(runs, (r: { sentAt: Date | null }) => r.sentAt), note: links.automationIds.length ? undefined : 'No sequence attached, so this counts any email the CRM sent them.' },
    { key: 'booked', label: 'Booked an appointment', count: people(appts, (r: { createdAt: Date }) => r.createdAt) },
    { key: 'customers', label: 'Became a paying customer', count: customerIds.size },
  ];
  const first = steps[0].count || null;
  const enquiries = contactIds.length;
  const cur = studio.adSpendCurrency;
  // People whose FIRST enquiry came through a link inside a visibility agent's article. Only clicks on that link can be credited; reading alone cannot be seen.
  const fromArticle = new Set(subs.filter((x) => x.utmSource === ARTICLE_SOURCE && firstAt.get(x.contactId)!.getTime() === x.createdAt.getTime()).map((x) => x.contactId));
  const articles = { linked: links.visibilityAgentIds.length > 0, visitors: n(articleSeen[0]?.c), enquiries: fromArticle.size, customers: Array.from(fromArticle).filter((c) => customerIds.has(c)).length };
  return {
    name: studio.name, range, links, steps, articles,
    // Share of visitors who reach the last step, and of enquirers who become customers. Null when it cannot be worked out honestly.
    visitorToCustomer: rate(customerIds.size, first ?? 0), enquiryToCustomer: rate(customerIds.size, enquiries),
    revenue: { won: wonAfter.length, byCurrency: Array.from(byCurrency.values()).map((r) => ({ ...r, amount: Math.round(r.amount * 100) / 100 })).sort((a, b) => b.amount - a.amount), note: 'Opportunities marked Won in the CRM for these people, in each pipeline\'s own currency. Customers marked without a priced opportunity add no amount.' },
    spendCurrency: cur,
    costPerCustomer: range === 'all' && studio.adSpend !== null && customerIds.size ? Math.round((Number(studio.adSpend) / customerIds.size) * 100) / 100 : null,
  };
}
export type CampaignFunnel = NonNullable<Awaited<ReturnType<typeof campaignFunnel>>>;
