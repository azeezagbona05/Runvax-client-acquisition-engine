import { NextRequest, NextResponse } from 'next/server';
import { studioRoute, readBody } from '@/lib/studio/route';
import { getTracking, saveTracking } from '@/lib/studio/tracking/store';

export const dynamic = 'force-dynamic';
/** The organization's default tracking IDs. */
export const GET = (req: NextRequest) => studioRoute(req, 'viewer', async (a) => NextResponse.json({ tracking: await getTracking(a.orgId, null) }));
/** Changing what loads on public pages needs a manager or above. */
export const PUT = (req: NextRequest) => studioRoute(req, 'manager', async (a) => {
  const r = await saveTracking(a.orgId, null, a.userId, await readBody(req));
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (r.errors) return NextResponse.json({ error: Object.values(r.errors).join(' '), errors: r.errors }, { status: 400 });
  return NextResponse.json({ tracking: r.saved });
});
