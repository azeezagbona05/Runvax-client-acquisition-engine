// What each campaign tag brought in: visitors from first-party counts, accounts and payments from attribution.
import { prisma } from '@/lib/prisma';
import { costPer } from './campaignShared';

export async function campaignResults() {
  const rows = await prisma.growthCampaign.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  const tags = rows.map((r) => r.utmCampaign);
  if (!tags.length) return [];
  const [visits, people] = await Promise.all([
    prisma.growthVisit.findMany({ where: { utmCampaign: { in: tags } }, select: { utmCampaign: true, day: true, visitor: true } }),
    prisma.growthAttribution.findMany({ where: { OR: [{ firstCampaign: { in: tags } }, { lastCampaign: { in: tags } }] }, select: { userId: true, firstCampaign: true, lastCampaign: true } }),
  ]);
  const paid = people.length
    ? new Set((await prisma.payment.findMany({ where: { userId: { in: people.map((p) => p.userId) }, status: 'success', amount: { gt: 0 } }, select: { userId: true } })).map((p) => p.userId))
    : new Set<string>();
  return rows.map((c) => {
    const visitors = new Set(visits.filter((v) => v.utmCampaign === c.utmCampaign).map((v) => `${v.day}:${v.visitor}`)).size;
    // Credit goes to the first tagged visit; the last one is shown separately so it is not double counted.
    const first = people.filter((p) => p.firstCampaign === c.utmCampaign);
    const paying = first.filter((p) => paid.has(p.userId)).length;
    return { ...c, visitors, signups: first.length, assisted: people.filter((p) => p.lastCampaign === c.utmCampaign && p.firstCampaign !== c.utmCampaign).length, paying, costPerSignup: costPer(c.spendCents, first.length), costPerCustomer: costPer(c.spendCents, paying) };
  });
}
