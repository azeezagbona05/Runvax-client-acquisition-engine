import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { leadFromCompany } from '@/lib/crm/core/queries';

/** { name?, email?, phone?, role?, service? }: start working on a saved company. Someone already being worked on is returned, not added twice. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const r = await leadFromCompany(a, params.id, await body(req));
  if (!r.existed) await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.lead.created', targetType: 'crm_lead', targetId: r.leadId, meta: { source: 'prospecting', companyId: params.id } });
  return NextResponse.json(r, { status: r.existed ? 200 : 201 });
});
