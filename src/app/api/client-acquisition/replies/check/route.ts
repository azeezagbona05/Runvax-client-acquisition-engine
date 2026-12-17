import { NextRequest, NextResponse } from 'next/server';
import { guardInstalled } from '@/lib/v2Setup';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { checkInbox, checkOrgInbox } from '@/lib/acqInboxReader';
import { can, type Role } from '@/lib/org/roles';
import { notifyOwnerOfReply } from '@/lib/acqNotify';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** POST — reads the user's mailbox and files replies from their campaign contacts. */
async function handlePost(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  if (!rateLimit(`acq-inbox:${user.userId}`, { maxRequests: 6, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });
  const r = await checkInbox(user.userId, { notifyOwner: notifyOwnerOfReply });
  // Organization reads on: also read the shared mailbox (for members who may use it). Idempotent, so any member can trigger it.
  const scope = await user.scope();
  const sharedOk = scope.role && scope.orgId && can(scope.role as Role, 'integration.use');
  const shared = sharedOk ? await checkOrgInbox(scope.orgId!, { notifyOwner: notifyOwnerOfReply }).catch(() => null) : null;
  if (!r.ok && !(shared && shared.ok)) return NextResponse.json({ error: r.ok ? 'Could not read the mailbox.' : r.error }, { status: 422 });
  const mine = r.ok ? r : { ok: true as const, scanned: 0, replies: 0, duplicates: 0, bounces: 0 };
  return NextResponse.json(shared && shared.ok ? { ...mine, scanned: mine.scanned + shared.scanned, replies: mine.replies + shared.replies, duplicates: mine.duplicates + shared.duplicates, bounces: (mine.bounces ?? 0) + (shared.bounces ?? 0) } : mine);
}

export const POST = (req: NextRequest) => guardInstalled(() => handlePost(req));
