import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { drillDown } from '@/lib/crm/metrics/drill';

export const dynamic = 'force-dynamic';
/** ?metric=leads|leadSource:manual|dealsWon|...&preset= | from=&to= */
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams, s = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await drillDown(a, sp.get('metric') ?? '', { preset: s('preset'), from: s('from'), to: s('to') }));
});
