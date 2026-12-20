import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listPipelines, savePipeline } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ pipelines: await listPipelines(a) }));
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json({ id: (await savePipeline(a, null, await body(req))).id }, { status: 201 }));
