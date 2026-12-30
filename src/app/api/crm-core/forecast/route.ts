import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { forecast } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
/** ?pipelineId=&assignee=&source=&q=: open opportunities by expected month, weighted by each stage's own chance of winning. */
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams, g = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await forecast(a, { pipelineId: g('pipelineId'), assignee: g('assignee'), source: g('source'), q: g('q') }));
});
