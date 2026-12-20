import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, num } from '@/lib/crm/core/route';
import { emailActivity } from '@/lib/crm/core/emails';

export const dynamic = 'force-dynamic';
/** ?preset= | from=&to=, &status=, &kind=campaign|automation, &q=, &page= */
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams, s = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await emailActivity(a, { preset: s('preset'), from: s('from'), to: s('to'), status: s('status'), kind: s('kind'), q: s('q'), page: num(sp.get('page'), 1) }));
});
