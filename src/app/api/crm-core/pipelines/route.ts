import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listPipelines, savePipeline } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ pipelines: await listPipelines(a) }));
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => { const p = await savePipeline(a, null, await body(req)); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.pipeline.changed', targetType: 'crm_pipeline', targetId: p.id, description: `Added the pipeline "${p.name}"` }); return NextResponse.json({ id: p.id }, { status: 201 }); });
