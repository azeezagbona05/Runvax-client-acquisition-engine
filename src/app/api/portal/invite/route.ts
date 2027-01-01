import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { acceptNew, acceptSignedIn, peekInvite, portalPublic, portalUser } from '@/lib/crm/portal/customer';
import { getIp } from '@/lib/rateLimiter';
import { sharedRateLimit } from '@/lib/sharedLimit';

export const dynamic = 'force-dynamic';
const limit = async (req: NextRequest) => { if (!(await sharedRateLimit(`portal-invite-open:${getIp(req)}`, { maxRequests: 40, windowMs: 3_600_000 })).ok) throw new CrmError(429, 'Too many attempts. Please try again later.'); };
/** { token, action: 'look' | 'accept' | 'create' }. The token travels in the body, so it is not kept in server logs. */
export async function POST(req: NextRequest) {
  const b = await body(req);
  if (b.action === 'accept') return portalUser(req, async (userId) => { await limit(req); return NextResponse.json(await acceptSignedIn(userId, b.token)); });
  return portalPublic(async () => {
    await limit(req);
    if (b.action === 'look') return NextResponse.json(await peekInvite(b.token));
    if (b.action === 'create') return NextResponse.json(await acceptNew(b, getIp(req) || null), { status: 201 });
    throw new CrmError(400, 'Unknown action');
  });
}
