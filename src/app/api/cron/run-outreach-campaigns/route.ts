import { recordAuditSafe } from '@/lib/audit/service';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guardCron } from '@/lib/cron';
import { releaseInterrupted, sendBatch } from '@/lib/outreachSender';
import { alertOps } from '@/lib/ops';
import { autoFollowUpsOn } from '@/lib/automation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Daily tick, always inside each campaign's own sending window (hours, weekdays, time zone):
//  - continues campaigns the user has already started (pressed Run) until each reaches its daily limit;
//  - sends follow-ups ONLY for campaigns whose owner switched on automatic follow-ups on the campaign page.
// It never starts a campaign. Follow-ups go first because they are time-sensitive; both share the daily limit.
// Stops before the scheduler gives up (cron-job.org waits about 30 s). Campaigns are taken least recently served first
// and moved to the back once served, so none is starved; anything not reached is first next time.
const BUDGET_MS = 25_000;
const PER_CAMPAIGN = 20;

export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const started = Date.now();
  const campaigns = await prisma.outreachCampaign.findMany({
    // A finished campaign (everyone has had email 1) can still owe follow-ups, so 'completed' is included.
    where: { status: { in: ['running', 'completed'] }, startedAt: { not: null }, user: { isSuspended: false, emailVerified: { not: null }, plan: { in: ['pro', 'agency'] } } },
    orderBy: { updatedAt: 'asc' },
    select: { id: true, userId: true, status: true, automation: true, orgId: true, name: true },
  });
  const interrupted = await releaseInterrupted(started);
  const deadline = started + BUDGET_MS;
  const errors: string[] = [];

  let sent = 0, failed = 0, followUps = 0, ran = 0, outsideWindow = 0;
  // One activity event per campaign, per kind, per hour (not one per email), written as the scheduled job rather than as the campaign's owner.
  const hour = new Date().toISOString().slice(0, 13);
  const note = async (c: { id: string; orgId: string | null; name: string }, kind: 'initial' | 'followup', b: { sent: number; failed: number }) => {
    if (!c.orgId || (!b.sent && !b.failed)) return;
    await recordAuditSafe(prisma, { orgId: c.orgId, actorType: 'automation', actorId: c.id, actorLabel: c.name, action: kind === 'followup' ? 'automation.followup_triggered' : 'automation.email_sent', outcome: b.sent || !b.failed ? 'success' : 'failure', description: kind === 'followup' ? `Follow-ups sent for “${c.name}”` : `Scheduled emails sent for “${c.name}”`, targetType: 'campaign', targetId: c.id, targetName: c.name, meta: { sent: b.sent, failed: b.failed }, run: { initiated: 'automated', approval: 'not_required' }, dedupeKey: `campcron:${c.id}:${kind}:${hour}` });
  };
  for (const c of campaigns) {
    if (Date.now() > deadline) break;
    const auto = autoFollowUpsOn(c.automation);
    if (c.status !== 'running' && !auto) continue;
    try {
      // To the back of the queue first, so one that keeps failing cannot hold the front.
      await prisma.outreachCampaign.update({ where: { id: c.id }, data: { updatedAt: new Date() } });
      if (auto) {
        const f = await sendBatch({ campaignId: c.id, userId: c.userId, kind: 'followup', max: PER_CAMPAIGN, respectWindow: true, deadline });
        if (f.aborted === 'outside_window') { outsideWindow++; continue; }
        followUps += f.sent; failed += f.failed;
        await note(c, 'followup', f);
      }
      if (c.status === 'running') {
        const r = await sendBatch({ campaignId: c.id, userId: c.userId, kind: 'initial', max: PER_CAMPAIGN, respectWindow: true, deadline });
        if (r.aborted === 'outside_window') { outsideWindow++; continue; }
        sent += r.sent; failed += r.failed;
        await note(c, 'initial', r);
      }
      ran++;
    } catch (e) {
      console.error('[cron/run-outreach-campaigns]', c.id, e);
      errors.push(`${c.id}: ${e instanceof Error ? e.message.slice(0, 160) : 'error'}`);
    }
  }
  if (errors.length) await alertOps('campaign-send-errors', 'Scheduled campaign sending failed', errors.slice(0, 10));
  return NextResponse.json({ campaigns: campaigns.length, ran, outsideWindow, sent, followUps, failed, interrupted });
}
