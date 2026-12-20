import { NextRequest, NextResponse } from 'next/server';
import { studioRoute, readBody } from '@/lib/studio/route';
import { getStudio } from '@/lib/studio/store';
import { effectiveTracking, getTracking, saveTracking } from '@/lib/studio/tracking/store';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: 'Campaign not found.' }, { status: 404 });

/** This campaign's overrides, the organization defaults they sit on, and what the page will actually load. */
export const GET = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'viewer', async (a) => {
  const id = (await params).id; if (!(await getStudio(a.orgId, id))) return gone();
  const [tracking, defaults, effective] = await Promise.all([getTracking(a.orgId, id), getTracking(a.orgId, null), effectiveTracking(a.orgId, id)]);
  return NextResponse.json({ tracking, defaults, effective });
});
export const PUT = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'manager', async (a) => {
  const r = await saveTracking(a.orgId, (await params).id, a.userId, await readBody(req));
  if (!r) return gone();
  if (r.errors) return NextResponse.json({ error: Object.values(r.errors).join(' '), errors: r.errors }, { status: 400 });
  return NextResponse.json({ tracking: r.saved });
});
