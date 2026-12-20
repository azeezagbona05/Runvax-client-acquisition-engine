import { NextRequest, NextResponse } from 'next/server';
import { studioRoute } from '@/lib/studio/route';
import { parseRange } from '@/lib/studio/results/calc';
import { campaignResults } from '@/lib/studio/results/load';

export const dynamic = 'force-dynamic';
/** Aggregate results for one campaign (?days=7|30|90|all). No personal data, so any member of the organization may read it. */
export const GET = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => studioRoute(req, 'viewer', async (a) => {
  const r = await campaignResults(a.orgId, (await params).id, parseRange(req.nextUrl.searchParams.get('days')));
  return r ? NextResponse.json(r) : NextResponse.json({ error: 'Campaign not found.' }, { status: 404 });
});
