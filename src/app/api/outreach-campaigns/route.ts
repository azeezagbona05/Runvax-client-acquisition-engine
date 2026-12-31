import { auditUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { guardInstalled } from '@/lib/v2Setup';
import { prisma } from '@/lib/prisma';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { createEmailCampaign } from '@/lib/campaigns/email';
import { addLeads } from '@/lib/outreachLeads';
import { loadMailbox } from '@/lib/outreachSender';
import { statsOf } from '@/lib/outreachCampaign';

export const dynamic = 'force-dynamic';

/** GET — the user's campaigns with their dashboard numbers. */
async function handleGet(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;

  const scope = await user.scope();
  const [campaigns, leads, mailbox] = await Promise.all([
    prisma.outreachCampaign.findMany({ where: scope.where, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.outreachLead.findMany({
      where: scope.leadWhere,
      select: { campaignId: true, status: true, sentAt: true, lastSentAt: true, openedAt: true, clickedAt: true, repliedAt: true, outcome: true, unsubscribedAt: true, followUpsSent: true },
    }),
    loadMailbox(user.userId),
  ]);
  const byCampaign = new Map<string, typeof leads>();
  for (const l of leads) byCampaign.set(l.campaignId, [...(byCampaign.get(l.campaignId) ?? []), l]);

  return NextResponse.json({
    mailboxReady: !!mailbox,
    campaigns: campaigns.map((c) => ({
      id: c.id, name: c.name, status: c.status, dailyCap: c.dailyCap, createdAt: c.createdAt, startedAt: c.startedAt,
      stats: statsOf(byCampaign.get(c.id) ?? [], c),
    })),
  });
}

/** POST — create a campaign (as a draft), optionally with its first leads. */
export async function POST(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const made = await createEmailCampaign(await user.scope(), body);
  if (!made.ok) return NextResponse.json({ error: made.error }, { status: made.status });
  const { campaign } = made;
  const added = body.leads !== undefined ? await addLeads(campaign.id, user.userId, body.leads) : null;
  await auditUser(req, user, { action: 'campaign.created', targetType: 'campaign', targetId: campaign.id, targetName: campaign.name, meta: { leads: typeof added === 'object' && added ? 1 : 0, senderKind: made.senderKind } });
  return NextResponse.json({ id: campaign.id, added }, { status: 201 });
}

export const GET = (req: NextRequest) => guardInstalled(() => handleGet(req));
