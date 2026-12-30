import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { getOpportunity, updateOpportunity, deleteOpportunity } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await getOpportunity(a, params.id)));
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  const o = await updateOpportunity(a, params.id, b);
  await auditOrgUser(req, a.orgId, a.userId, { action: b.stageId !== undefined ? 'crm.deal.moved' : 'crm.deal.updated', targetType: 'crm_opportunity', targetId: params.id, after: { stageId: b.stageId, value: b.value, assigneeId: b.assigneeId, lostReason: b.lostReason }, meta: { fields: Object.keys(b).slice(0, 20) } });
  return NextResponse.json(o);
});
export const DELETE = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'manager', async (a) => { await deleteOpportunity(a, params.id); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.deal.removed', targetType: 'crm_opportunity', targetId: params.id }); return NextResponse.json({ ok: true }); });
