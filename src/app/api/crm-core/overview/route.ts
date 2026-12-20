import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { overview } from '@/lib/crm/core/overview';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams; const g = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await overview(a, { preset: g('preset'), from: g('from'), to: g('to') }));
});
