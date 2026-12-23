import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { updateLead } from '@/lib/crm/core/service';

export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  const l = await updateLead(a, params.id, b);
  await auditOrgUser(req, a.orgId, a.userId, { action: b.assigneeId !== undefined ? 'crm.lead.assigned' : 'crm.lead.updated', targetType: 'crm_lead', targetId: l.id, after: { status: l.status, assigneeId: b.assigneeId }, meta: { fields: Object.keys(b).slice(0, 20) } });
  return NextResponse.json({ id: l.id, status: l.status });
});
