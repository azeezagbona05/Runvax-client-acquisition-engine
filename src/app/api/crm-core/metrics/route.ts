import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { dashboard } from '@/lib/crm/metrics/metrics';

export const dynamic = 'force-dynamic';
/** ?preset=today|yesterday|7d|30d|90d|month|last_month  or  ?from=YYYY-MM-DD&to=YYYY-MM-DD. Counts only; managers also get the people tables. */
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams;
  return NextResponse.json(await dashboard(a, { preset: sp.get('preset') ?? undefined, from: sp.get('from') ?? undefined, to: sp.get('to') ?? undefined }));
});
