import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignSender } from '@/lib/campaignAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { auditUser } from '@/lib/audit/route';
import { sendBatch } from '@/lib/outreachSender';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST { kind: 'initial' | 'followup' } — sends the next batch. The page calls this in a loop
 * until nothing is left or the daily limit is reached; the daily cron picks up the rest.
 * Follow-ups are only ever sent when the user asks for them here.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const user = await requireCampaignSender(req);
  if (!user.ok) return user.response;
  if (!rateLimit(`oc-send:${user.userId}`, { maxRequests: 30, windowMs: 60_000 }).ok) {
    return NextResponse.json({ error: 'Slow down: too many send requests. Try again in a minute.' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({})) as { kind?: string };
  const kind = body.kind === 'followup' ? 'followup' : 'initial';
  const sc = await user.scope();
  const result = await sendBatch({ campaignId: params.id, userId: user.userId, kind, actor: { where: sc.where, role: sc.role } });

  if (kind === 'initial' && !result.aborted) await auditUser(req, user, { action: 'campaign.launched', targetType: 'campaign', targetId: params.id, description: 'Started sending a campaign', dedupeKey: `launch:${params.id}` });
  const status = result.aborted === 'not_found' ? 404
    : result.aborted === 'forbidden' ? 403
    : result.aborted === 'no_mailbox' || result.aborted === 'not_started' ? 400
    : result.aborted ? 502 : 200;
  return NextResponse.json(result, { status });
}
