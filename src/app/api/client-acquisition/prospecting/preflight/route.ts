import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { previewLeads } from '@/lib/outreachLeads';
import { mailboxForCampaign } from '@/lib/org/sender';
import { buildEligibility } from '@/lib/prospecting/eligibility';

export const dynamic = 'force-dynamic';

const count = (v: unknown) => Math.max(0, Math.min(100_000, Math.floor(Number(v)) || 0));

/**
 * POST { campaignId, leads: [{ email, ... }], selected, withoutEmail, heldUnverified } — a dry run of adding prospects to a campaign:
 * who can be added, who is left out and why (duplicates, unsubscribed, bounced, invalid, over the limit), and which mailbox the campaign
 * will send from. Writes nothing and sends nothing. Only the caller's own organization's campaigns can be checked.
 */
export async function POST(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const campaignId = typeof b.campaignId === 'string' ? b.campaignId : '';
  const campaign = campaignId ? await prisma.outreachCampaign.findFirst({ where: { id: campaignId, ...(await user.scope()).where }, select: { id: true, userId: true, orgId: true, senderKind: true } }) : null;
  if (!campaign) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const preview = await previewLeads(campaign.id, user.userId, b.leads);
  let address: string | null = null;
  try { address = (await mailboxForCampaign(campaign, user.userId))?.fromAddress ?? null; } catch { address = null; }
  const kind = campaign.senderKind === 'org' ? 'org' : 'personal';
  return NextResponse.json(buildEligibility({
    selected: count(b.selected), withoutEmail: count(b.withoutEmail), heldUnverified: count(b.heldUnverified),
    checked: Array.isArray(b.leads) ? b.leads.length : 0,
    preview: { duplicates: preview.duplicates, optedOut: preview.optedOut, bounced: preview.bounced ?? 0, invalid: preview.invalid, overLimit: preview.overLimit, wouldAdd: preview.wouldAdd },
    sender: { kind, address, ready: !!address },
  }));
}
