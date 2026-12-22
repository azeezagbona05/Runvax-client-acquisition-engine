import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { listContext, listOr404, readOnlyResponse } from '@/lib/prospecting/listAuth';
import { campaignContacts, type ListItemInput } from '@/lib/prospecting/leadLists';
import { addLeads } from '@/lib/outreachLeads';

export const dynamic = 'force-dynamic';

/**
 * POST { campaignId, includeUnverified? } — adds the list's contactable prospects to one of this organization's campaigns.
 * Goes through the same `addLeads` as every other way in, so duplicates, unsubscribed and bounced addresses are skipped. Verified emails
 * only, unless the sender includes the unverified ones; invalid ones never. Starts nothing: the campaign still has to be run.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  if (!ctx.write) return readOnlyResponse();
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  const b = await req.json().catch(() => ({})) as { campaignId?: unknown; includeUnverified?: unknown };
  const campaign = typeof b.campaignId === 'string' ? await prisma.outreachCampaign.findFirst({ where: { id: b.campaignId, ...ctx.scope.where }, select: { id: true, status: true } }) : null;
  if (!campaign) return NextResponse.json({ error: 'Campaign not found.' }, { status: 404 });

  const items = await prisma.leadListItem.findMany({ where: { listId: found.list.id, orgId: ctx.orgId }, take: 20_000 });
  const withEmail = (items as unknown as ListItemInput[]).filter((i) => i.email);
  const { contacts, skipped } = campaignContacts(withEmail, b.includeUnverified === true);
  const result = await addLeads(campaign.id, ctx.userId, contacts);
  if (result.added > 0 && campaign.status === 'completed') await prisma.outreachCampaign.update({ where: { id: campaign.id }, data: { status: 'paused' } });
  return NextResponse.json({ ...result, withoutEmail: items.length - withEmail.length, heldBack: skipped });
}
