import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listOpportunities, createOpportunity } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams; const g = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await listOpportunities(a, { pipelineId: g('pipelineId'), q: g('q'), assignee: g('assignee'), status: g('status'), source: g('source'), contactId: g('contactId') }));
});
export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => NextResponse.json({ id: (await createOpportunity(a, await body(req))).id }, { status: 201 }));
