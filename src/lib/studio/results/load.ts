import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { costPer, rate, since, sourceRows, utmRows, type Range } from './calc';

const n = (v: unknown) => Number(v ?? 0);

/**
 * One campaign's results, from records only: page events, accepted form submissions, and what the CRM shows about the people who enquired.
 * Everything is filtered by the organization. Counts are aggregates; no names or contact details leave this function.
 * Returns null when the campaign is not this organization's.
 */
export async function campaignResults(orgId: string, studioId: string, range: Range, now = new Date()) {
  const studio = await prisma.campaignStudio.findFirst({ where: { id: studioId, orgId }, select: { id: true, name: true, adSpend: true, adSpendCurrency: true, adSpendUpdatedAt: true, page: { select: { slug: true, status: true } } } });
  if (!studio) return null;
  const from = since(range, now);
  const when = from ? Prisma.sql`AND createdAt >= ${from}` : Prisma.empty;
  const mine = Prisma.sql`orgId = ${orgId} AND studioId = ${studioId} ${when}`;

  // A form on the business's own website: its views are counted in the same way as page views, but never blended with them.
  const siteWhere = Prisma.sql`${mine} AND pageId IS NULL`;
  const [siteViewers, siteConverted, sitePagesViewed] = await Promise.all([
    prisma.$queryRaw<Array<{ c: bigint }>>`SELECT COUNT(DISTINCT visitor) c FROM CampaignEvent WHERE ${siteWhere} AND kind = 'form_viewed'`,
    prisma.$queryRaw<Array<{ c: bigint }>>`SELECT COUNT(DISTINCT visitor) c FROM CampaignEvent WHERE ${siteWhere} AND kind = 'form_submitted' AND visitor IN (SELECT visitor FROM CampaignEvent WHERE ${siteWhere} AND kind = 'form_viewed')`,
    prisma.$queryRaw<Array<{ pageUrl: string | null; views: bigint }>>`SELECT pageUrl, COUNT(*) views FROM CampaignEvent WHERE ${siteWhere} AND kind = 'form_viewed' GROUP BY pageUrl ORDER BY views DESC LIMIT 20`,
  ]);
  const [kinds, totals, converted, daily, views, subs] = await Promise.all([
    prisma.$queryRaw<Array<{ kind: string; site: number; c: bigint }>>`SELECT kind, (pageId IS NULL) site, COUNT(*) c FROM CampaignEvent WHERE ${mine} GROUP BY kind, site`,
    // The visitor id already changes every day, so counting distinct ids gives the total of daily unique visitors.
    prisma.$queryRaw<Array<{ visitors: bigint }>>`SELECT COUNT(DISTINCT visitor) visitors FROM CampaignEvent WHERE ${mine} AND kind = 'page_viewed'`,
    prisma.$queryRaw<Array<{ c: bigint }>>`SELECT COUNT(DISTINCT visitor) c FROM CampaignEvent WHERE ${mine} AND kind = 'form_submitted' AND visitor IN (SELECT visitor FROM CampaignEvent WHERE ${mine} AND kind = 'page_viewed')`,
    prisma.$queryRaw<Array<{ day: string; views: bigint }>>`SELECT DATE_FORMAT(createdAt, '%Y-%m-%d') day, COUNT(*) views FROM CampaignEvent WHERE ${mine} AND kind = 'page_viewed' GROUP BY day ORDER BY day`,
    prisma.$queryRaw<Array<{ utmSource: string | null; referrerHost: string | null; views: bigint; visitors: bigint }>>`SELECT utmSource, referrerHost, COUNT(*) views, COUNT(DISTINCT visitor) visitors FROM CampaignEvent WHERE ${mine} AND kind = 'page_viewed' GROUP BY utmSource, referrerHost`,
    prisma.campaignSubmission.findMany({ where: { orgId, studioId, ...(from ? { createdAt: { gte: from } } : {}) }, orderBy: { createdAt: 'asc' }, take: 20_000, select: { contactId: true, leadId: true, createdContact: true, createdLead: true, createdAt: true, utmSource: true, utmMedium: true, utmCampaign: true, utmContent: true, utmTerm: true, referrerHost: true, pageId: true, pageUrl: true } }),
  ]);
  const count = (k: string, site = false) => kinds.filter((x) => x.kind === k && !!n(x.site) === site).reduce((t, x) => t + n(x.c), 0);
  const total = (k: string) => count(k) + count(k, true);

  // Outcomes are only credited to this campaign when they happened AFTER the person first enquired through it.
  const firstAt = new Map<string, Date>();
  for (const s of subs) if (!firstAt.has(s.contactId)) firstAt.set(s.contactId, s.createdAt);
  const contactIds = Array.from(firstAt.keys());
  const leadIds = Array.from(new Set(subs.filter((s) => s.createdLead).map((s) => s.leadId)));
  const after = (contactId: string, at: Date | null) => !!at && at >= firstAt.get(contactId)!;

  const [customers, appts, sends] = await Promise.all([
    contactIds.length ? prisma.crmContact.findMany({ where: { orgId, id: { in: contactIds }, status: 'customer', deletedAt: null }, select: { id: true, convertedAt: true } }) : [],
    contactIds.length ? prisma.crmAppointment.findMany({ where: { orgId, contactId: { in: contactIds } }, select: { contactId: true, status: true, createdAt: true } }) : [],
    leadIds.length ? prisma.crmAutomationSend.findMany({ where: { orgId, toEmail: { not: '' }, run: { leadId: { in: leadIds } } }, select: { status: true } }) : [],
  ]);
  const booked = appts.filter((a) => after(a.contactId, a.createdAt));
  const newCustomers = customers.filter((c) => after(c.id, c.convertedAt)).length;
  const sendCount = (...st: string[]) => sends.filter((s) => st.includes(s.status)).length;

  const visitors = n(totals[0]?.visitors);
  const people = contactIds.length;
  const spend = studio.adSpend === null ? null : Number(studio.adSpend);
  const perDay = new Map<string, { day: string; views: number; enquiries: number }>();
  const day = (d: string) => perDay.get(d) ?? perDay.set(d, { day: d, views: 0, enquiries: 0 }).get(d)!;
  for (const d of daily) day(d.day).views = n(d.views);
  for (const s of subs) day(s.createdAt.toISOString().slice(0, 10)).enquiries += 1;

  return {
    name: studio.name, range, page: studio.page,
    traffic: { views: count('page_viewed'), dailyVisitors: visitors, formViews: count('form_viewed'), ctaClicks: count('cta_clicked'), whatsappClicks: count('whatsapp_clicked'), phoneClicks: count('phone_clicked'), emailClicks: count('email_clicked') },
    enquiries: { submissions: subs.length, people, newContacts: new Set(subs.filter((s) => s.createdContact).map((s) => s.contactId)).size, newLeads: leadIds.length, conversionRate: rate(n(converted[0]?.c), visitors) },
    outcomes: { appointmentRequests: total('appointment_requested'), appointmentsBooked: booked.length, appointmentsConfirmed: booked.filter((a) => a.status === 'confirmed' || a.status === 'completed').length, customers: newCustomers },
    // `formViews` is null when enquiries arrived but no view was counted (visitors who ask not to be tracked): "not measured", never zero.
    website: (() => {
      const own = subs.filter((s) => !s.pageId); const formViews = count('form_viewed', true); const viewers = n(siteViewers[0]?.c);
      const byUrl = new Map<string, { url: string; views: number; enquiries: number }>(); const row = (u: string) => byUrl.get(u) ?? byUrl.set(u, { url: u, views: 0, enquiries: 0 }).get(u)!;
      for (const v of sitePagesViewed) row(v.pageUrl ?? 'Not reported').views = n(v.views);
      for (const s of own) row(s.pageUrl ?? 'Not reported').enquiries += 1;
      return { submissions: own.length, people: new Set(own.map((s) => s.contactId)).size, formViews: formViews === 0 && own.length > 0 ? null : formViews, formViewers: viewers === 0 && own.length > 0 ? null : viewers, conversionRate: rate(n(siteConverted[0]?.c), viewers), pages: Array.from(byUrl.values()).sort((a, b) => b.enquiries - a.enquiries || b.views - a.views).slice(0, 20) };
    })(),
    email: { sent: sendCount('sent'), awaitingApproval: sendCount('pending_approval'), scheduled: sendCount('scheduled', 'sending'), skippedOrFailed: sendCount('skipped', 'failed') },
    daily: Array.from(perDay.values()).sort((a, b) => a.day.localeCompare(b.day)).slice(-90),
    sources: sourceRows(views.map((v) => ({ ...v, views: n(v.views), visitors: n(v.visitors) })), subs),
    utm: utmRows(subs),
    // Spend is one running total the user typed, so cost figures only make sense against all-time results.
    spend: { amount: spend, currency: studio.adSpendCurrency, updatedAt: studio.adSpendUpdatedAt, costPerEnquirer: range === 'all' ? costPer(spend, people) : null, costPerCustomer: range === 'all' ? costPer(spend, newCustomers) : null },
  };
}
export type CampaignResults = NonNullable<Awaited<ReturnType<typeof campaignResults>>>;
