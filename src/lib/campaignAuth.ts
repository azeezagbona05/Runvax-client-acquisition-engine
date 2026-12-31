import { NextRequest, NextResponse } from 'next/server';
import { requireVerifiedUser } from '@/lib/requireUser';
import { requireFeature } from '@/lib/usage';
import { trialOfferOpen } from '@/lib/promo';
import { getSiteSettings } from '@/lib/siteSettings';
import { ownerScope, type OwnerScope } from '@/lib/org/scope';
import { restrictedWrite } from '@/lib/business/entitlements';
import { businessBillingOn } from '@/lib/business/rules';

/** A signed-in campaign user. `scope()` (resolved once, on first use) says which organization's rows to read and where new rows belong. */
export type CampaignUser = { ok: true; userId: string; scope: () => Promise<OwnerScope> };
const withScope = (req: NextRequest, userId: string): CampaignUser => {
  let memo: Promise<OwnerScope> | null = null;
  return { ok: true, userId, scope: () => (memo ??= ownerScope(req, userId)) };
};

/**
 * Who may use the Client Acquisition app (build campaigns, import leads, find prospects, read activity):
 * any verified account. Everyone gets the new experience; only SENDING is restricted, below.
 */
export async function requireCampaignUser(req: NextRequest): Promise<CampaignUser | { ok: false; response: NextResponse }> {
  const u = await requireVerifiedUser(req);
  return u.ok ? writable(req, withScope(req, u.userId)) : u;
}

/** Changes are refused in an organization that billing has made read-only. */
async function writable(req: NextRequest, user: CampaignUser): Promise<CampaignUser | { ok: false; response: NextResponse }> {
  if (!businessBillingOn() || !['POST', 'PUT', 'PATCH'].includes(req.method)) return user;
  const blocked = await restrictedWrite(req.method, (await user.scope()).orgId);
  return blocked ? { ok: false, response: blocked } : user;
}

/**
 * Who may actually send email (start a campaign, send, send a test, reply from the inbox): verified accounts on a plan
 * with Email Blast. Cold email from free accounts is the easiest way to abuse a sending tool, so this stays behind Pro.
 * The error is a plain sentence the page can show as it is; it uses 403 and its own code so the generic upgrade popup (which talks about daily limits) does not open.
 */
export async function requireCampaignSender(req: NextRequest): Promise<CampaignUser | { ok: false; response: NextResponse }> {
  const user = await requireVerifiedUser(req);
  if (!user.ok) return user;
  const gate = await requireFeature(req, 'emailBlast');
  if (gate.ok) return writable(req, withScope(req, user.userId));
  return { ok: false, response: NextResponse.json({ error: await sendingLockedMessage(), code: 'SENDING_LOCKED' }, { status: 403 }) };
}

/** What someone whose plan does not include sending is told. */
export async function sendingLockedMessage(): Promise<string> {
  const site = await getSiteSettings();
  return `Sending campaigns is part of Professional. Your campaign and leads are saved and ready.${site.trialOpen && trialOfferOpen() ? ` Start your free ${site.trialDays}-day Professional trial to send, or paid plans will be available soon.` : ' Paid plans are available soon.'}`;
}
