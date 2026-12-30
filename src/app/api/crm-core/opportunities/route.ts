import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listOpportunities, createOpportunity, opportunityFromLead } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams; const g = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await listOpportunities(a, { pipelineId: g('pipelineId'), q: g('q'), assignee: g('assignee'), status: g('status'), source: g('source'), contactId: g('contactId') }));
});
/** The opportunity's fields, or { fromLead: id } to make one from an enquiry (an enquiry has one: asking again returns it). */
export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => {
  const { fromLead, once: _, ...b } = await body(req);
  const o = fromLead ? await opportunityFromLead(a, String(fromLead)) : await createOpportunity(a, b);
  if (!o.existed) await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.deal.created', targetType: 'crm_opportunity', targetId: o.id, meta: { fromLead: fromLead ? String(fromLead) : undefined } });
  return NextResponse.json({ id: o.id, existed: !!o.existed }, { status: o.existed ? 200 : 201 });
});
